import {connect} from './bridge.mjs';
import {lstatSync} from 'node:fs';
import guide from './guide.cjs';

export async function residents(initial,notify,backup){
  const journal=process.env.MUSE_JOURNAL?(await import('./task-journal.mjs')).openJournal(process.env.MUSE_JOURNAL):null;
  const start=Array.isArray(initial)?initial:[initial];
  const entries=new Map();
  let closed=false;
  async function add(p){
    if(closed||!/^p[a-f0-9]{12}$/.test(p.key)||entries.has(p.key)||
       !['smart','read','all','ask'].includes(p.mode)||!p.folders.length||
       !p.folders.every(root=>lstatSync(root).isDirectory()))throw Error('Invalid project');
    const entry={...p,connectorIds:p.connectorIds||[],tasks:new Set(),custom:{items:p.customSkills}};
    entry.service=await connect(true,event=>{
      if(entries.get(p.key)!==entry)return;
      if(event.id){
        entry.tasks.add(event.id);
        if(entry.tasks.size>4096)entry.tasks.delete(entry.tasks.values().next().value);
      }
      notify({...event,projectKey:p.key,projectName:entry.name});
    },p.servers,{recordTask:r=>journal?.record(p.key,r),folders:p.folders,enabled:p.enabled,mode:p.mode,backup},entry.custom);
    if(closed){await entry.service.close();throw Error('Disconnected')}
    entries.set(p.key,entry);

  }
  async function remove(key){
    const entry=entries.get(key);
    entries.delete(key);
    await entry?.service.close();
    journal?.interrupt(key);
  }
  async function catalog(){
    const projects=[],tools=[],skills=[],followUp={};
    for(const [key,p] of entries){

      const [,data]=await p.service.route('GET','/v1/catalog');

      const prefix=key+'__';
      projects.push({logicalKey:p.logicalKey,name:p.name,prefix,mode:p.mode,folders:data.folders,key,connectorIds:p.connectorIds,connectorRoutes:p.connectorRoutes||[],blocked:!!p.blocked});
      for(const t of data.tools){
        const schema=structuredClone(t.inputSchema);
        if(p.connectorIds.length){
          const extend=node=>{
            if(node.type==='object'||node.properties){
              node.properties={...node.properties,connector_id:{type:'string',enum:p.connectorIds}};
              node.required=[...new Set([...(node.required||[]),'connector_id'])];
            }
            for(const branch of [...(node.anyOf||[]),...(node.oneOf||[])])extend(branch);
          };
          extend(schema);
        }
        tools.push({...t,inputSchema:schema,name:prefix+t.name,description:'['+p.name+'] '+t.description});
        followUp[prefix+t.name]=prefix+'task_status';
      }
      for(const s of data.skills)skills.push({...s,name:prefix+s.name,url:'/v1/skills/'+prefix+s.name});
    }
    return [200,{projects,tools,skills,followUp,protocol:'workspace-v2',linked:true,mode:'multi',guide:'/v1/guide',
      call:'POST /v1/call JSON {"name":"tool name","arguments":{...}}',
      instructions:'Use the exact project prefix for every call. For projects with connectorIds include the matching connector_id. Never infer a target from project order or titles.'}];
  }
  function resolve(name){
    const prefix=/^(p[a-f0-9]{12})__/.exec(name);
    return [entries.get(prefix?.[1]),prefix?name.slice(prefix[0].length):name];
  }
  const failures=[];
  for(const p of start){
    try{await add(p)}catch(e){failures.push(p.key)}
  }
  return {
    add,remove,failures,keys:()=>[...entries.keys()],
    bindings(rows){

      const routes=new Map(rows.map(p=>[p.key,p]));
      for(const [key,entry] of entries){
        const row=routes.get(key);
        if(row?.name)entry.name=row.name;
        entry.logicalKey=row?.logicalKey;
        entry.blocked=!row||!!row.blocked;
        entry.connectorIds=routes.get(key)?.connectorIds||[];
        entry.connectorRoutes=routes.get(key)?.connectorRoutes||[];
      }
    },
    async refresh(p){
      const entry=entries.get(p.key);
      if(!entry)return;
      entry.name=p.name;
      entry.custom.items=p.customSkills;
      await entry.service.refreshSkills(p.enabled);
    },
    async close(){if(closed)return;closed=true;await Promise.allSettled([...entries.keys()].map(remove));journal?.close()},
    decide(d){return entries.get(d.projectKey)?.service.decide(d)},
    async transfer(req,res){
      for(const p of entries.values())if(await p.service.transfer(req,res))return true;
      return false;
    },
    async route(method,url,req){
      if(method==='GET'&&url==='/v1/catalog')return catalog();
      if(method==='GET'&&url==='/v1/guide')return [200,{instructions:guide.manual}];
      if(method==='GET'&&url.startsWith('/v1/skills/')){
        const [p,name]=resolve(url.slice('/v1/skills/'.length));
        if(!p||p.blocked)return [403,{}];
        req.projectKey=p.key;
        return p.service.route(method,'/v1/skills/'+name,req);
      }
      if(method!=='POST'||url!=='/v1/call')return [403,{}];
      req.setEncoding?.('utf8');
      let raw='',input;
      for await(const chunk of req){raw+=chunk;if(raw.length>100000)return [413,{}]}
      try{input=JSON.parse(raw)}catch{return [400,{}]}
      if(typeof input?.name!=='string')return [400,{}];
      let [p,name]=resolve(input.name);
      // Older wait/cancel and segmented transfer helpers know only the UUID.
      // Never redirect a request that already supplied a project prefix.
      if(input.name==='task_status'&&input.arguments?.id){
        const owners=[...entries.values()].filter(e=>e.tasks.has(input.arguments.id));
        if(owners.length>1)return [409,{error:'ambiguous_task'}];
        if(owners.length===1)p=owners[0];
      }
      if(!p)return [403,{error:'project_offline'}];
      const args=input.arguments;
      const status=name==='task_status'&&p.tasks.has(args?.id);
      if(!status&&(p.blocked||((p.connectorIds.length||args?.connector_id!==undefined)&&!p.connectorIds.includes(args?.connector_id))))
        return [403,{error:'connector_project_mismatch'}];
      if(args&&typeof args==='object')delete args.connector_id;
      req.projectKey=p.key;
      const [code,data]=await p.service.route(method,url,[JSON.stringify({...input,name})]);
      if(journal&&code===200&&name==='task_status'&&typeof args?.id==='string'&&
         data.content?.[0]?.text&&JSON.parse(data.content[0].text)?.state==='unknown'){
        const saved=journal.read(p.key,args.id);
        if(saved)data.content[0].text=JSON.stringify({...saved,recovered:true,outputAvailable:false});
      }
      return [code,data.tool?{...data,tool:input.name}:data];
    }
  };
}
