import fs from 'node:fs';
import path from 'node:path';

export async function workspace(folders,open,notify){
  if(!Array.isArray(folders)||folders.length<2||folders.length>10||
    folders.some(root=>!path.isAbsolute(root)||fs.realpathSync(root)!==root||!fs.lstatSync(root).isDirectory()))throw Error('目录不可用');
  const services=new Map(),owners=new Map();
  let closed=false;
  function get(i){
    if(!services.has(i)){
      const ready=open(folders[i],i,event=>{
        if(event.id)owners.set(event.id,i);
        notify({...event,folder:i+1,root:folders[i]});
      }).catch(error=>{services.delete(i);throw error});
      services.set(i,ready);
    }
    return services.get(i);
  }
  const main=await get(0);
  return {
    async transfer(req,res){
      for(const service of services.values()){
        if(!closed&&await (await service).transfer(req,res))return true;
      }
      return false;
    },
    async refreshSkills(names){
      await Promise.all([...services.values()].map(async p=>(await p).refreshSkills(names)));
    },
    async close(){closed=true;await Promise.allSettled([...services.values()].map(async p=>(await p).close()))},
    async decide(d){
      if(closed)return;
      if(d.revokePython||d.revokeDiagnosis)return Promise.allSettled([...services.values()].map(async p=>(await p).decide(d)));
      const i=owners.get(d.id||d.cancel||d.undo)??(d.folder??1)-1;
      if(folders[i])return (await get(i)).decide(d);
    },
    async route(method,url,req){
      if(closed)return [403,{}];
      if(method==='GET'&&url==='/v1/catalog'){
        const [code,data]=await main.route(method,url);
        const tools=data.tools.map(t=>{
          if(t.name.startsWith('mcp_'))return t;
          const schema=structuredClone(t.inputSchema);
          function extend(node){
            if(node.properties)node.properties.folder={type:'integer',minimum:1,maximum:folders.length,description:'工作文件夹编号，默认 1'};
            for(const branch of node.anyOf||[])extend(branch);
          }
          extend(schema);
          return {...t,inputSchema:schema};
        });
        return [code,{...data,tools,folders:folders.map((root,i)=>({folder:i+1,name:path.basename(root)})),
          instructions:data.instructions+' 多目录项目，调用时在 arguments 中传 folder 数字（从 1 开始，默认 1），同一文件、任务和会话沿用目录编号。外部 MCP 仅主目录。'}];
      }
      if(method!=='POST'||url!=='/v1/call')return main.route(method,url,req);
      req.setEncoding?.('utf8');
      let raw='',input;
      for await(const part of req){raw+=part;if(raw.length>100000)return [413,{}]}
      try{input=JSON.parse(raw)}catch{return [400,{}]}
      const args=input?.arguments;
      if(!args||typeof args!=='object'||Array.isArray(args))return [400,{}];
      if(input.name==='task_status'&&!Object.keys(args).length){
        const tasks=[];
        for(const [i,promise] of services){
          const [,result]=await (await promise).route(method,url,[raw]);
          for(const item of JSON.parse(result.content[0].text))tasks.push({...item,folder:i+1});
        }
        return [200,{tool:'task_status',content:[{type:'text',text:JSON.stringify(tasks)}]}];
      }
      const num=Object.hasOwn(args,'folder')?args.folder:1;
      if(!Number.isInteger(num)||num<1||num>folders.length)return [403,{error:'请选择项目已授权目录编号'}];
      const i=input.name==='task_status'&&owners.has(args.id)?owners.get(args.id):num-1;
      delete args.folder;
      if(!fs.lstatSync(folders[i],{throwIfNoEntry:false})?.isDirectory()||fs.realpathSync(folders[i])!==folders[i])return [409,{error:'目录已变更'}];
      const service=await get(i);
      if(closed)return [403,{}];
      return service.route(method,url,[JSON.stringify(input)]);
    }
  };
}
