import {transfers,transferTools} from './transfer.mjs';
import {policy,compact} from './policy.mjs';
import {AjvJsonSchemaValidator} from '@modelcontextprotocol/sdk/validation/ajv';
import {extras} from './extras.mjs';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import guide from './guide.cjs';
import library from './library.cjs';
import {fileURLToPath} from 'node:url';
export async function connect(inbox=false,notify=null,servers=[],context={mode:process.env.MUSE_MODE,backup:process.env.MUSE_BACKUP},custom={items:[]}){
  const {mode}=context;
  if(mode&&!context.root&&(context.folders||process.env.MUSE_FOLDERS)){
    const folders=context.folders||JSON.parse(process.env.MUSE_FOLDERS);
    if(!context.folders&&folders[0]!==process.env.MUSE_PROJECT)throw Error('Invalid primary directory');
    if(folders.length>1){
      const {workspace}=await import('./workspace.mjs');
      return workspace(folders,(root,i,report)=>connect(inbox,report,i?[]:servers,{...context,root},custom),notify);
    }
  }
  const scan=()=>new Map([...custom.items,...library.scan()].map(({name,description,body,root})=>{
    const url='/v1/skills/'+name;
    return [url,{meta:{name,description,url},body,root}];
  }));
  let skills=scan();
  const project=context.root||context.folders?.[0]||process.env.MUSE_PROJECT;
  const enabled=new Set(project ? context.enabled??JSON.parse(process.env.MUSE_ENABLED || '[]') :
    (inbox?['sales-check','workspace-review','order_stats','inbox_list','inbox_read']:['sales-check','order_stats']));
  if(mode){
    if(!project||!notify)throw Error('Desktop only');
    for(const key of Object.keys(library.tools))if(key!=='order_stats')enabled.add(key);
    enabled.delete('order_stats');
  }
  let catalog=Array.from(skills.values(),s=>s.meta).filter(s=>enabled.has(s.name));
  const formats=['pdf','pptx','docx','xlsx'].filter(ext=>enabled.has(ext+'_read'));
  const client=new Client({name:'muse-local',version:'0.1.0'});
  await client.connect(new StdioClientTransport({command:process.execPath,args:[fileURLToPath(new URL('./orders.mjs',import.meta.url))],env:{MUSE_TREE:enabled.has('project_find')?'1':'0',MUSE_FORMATS:JSON.stringify(formats),...(project?{MUSE_PROJECT:project}:{})}}));
  const {tools}=await client.listTools();
  const allowed=tools.filter(t=>enabled.has(t.name) && Object.hasOwn(library.tools,t.name));
  let ext;
  const skillRoots=new Map(catalog.map(s=>[s.name,skills.get(s.url).root]));
  try{ext=await extras(project,enabled,formats,notify,servers,{...context,skillRoots})}catch(e){await client.close();throw e}
  allowed.push(...ext.tools);
  const gate=mode?policy(project,mode,allowed):null;
  const visible=mode?compact(allowed,mode):allowed;
  const files=mode&&mode!=='read'?transfers(project,mode,ext.docs):null;
  if(files)visible.push(...transferTools);
  let lastNotice=-Infinity;
  if(mode&&process.platform==='win32')visible.push({
    name:'notify_complete',description:'仅在整轮会话任务成功结束、所有审批和执行结果已确认后调用一次，发送 Windows 完成提醒。不要用于子步骤。请用 summary 简述完成的任务，勿包含敏感信息。',
    inputSchema:{type:'object',properties:{summary:{type:'string',maxLength:120}},additionalProperties:false}
  });
  const checks=new Map();
  let closed=false;
  const wrap=(tool,data)=>[200,{tool,content:[{type:'text',text:JSON.stringify(data)}]}];
  async function dispatch(name,args,plan){
    if(closed)return [403,{error:'disconnected'}];
    const selected=allowed.find(t=>t.name===name);
    if(selected&&ext.tools.includes(selected))return ext.call(name,args,plan);
    if(!selected||!args||typeof args!=='object'||Array.isArray(args))return [400,{error:'invalid arguments'}];
    if(!checks.has(name))checks.set(name,new AjvJsonSchemaValidator().getValidator(selected.inputSchema));
    if(!checks.get(name)(args).valid||Object.keys(args).some(k=>!Object.hasOwn(selected.inputSchema.properties,k)))return [400,{error:'invalid arguments'}];
    const result=await client.callTool({name,arguments:args},undefined,{timeout:8000});
    return [result.isError?422:200,{tool:name,content:result.content}];
  }
  return {transfer:(req,res)=>files?.serve(req,res),refreshSkills(names){
    skills=scan();
    catalog=Array.from(skills.values(),s=>s.meta).filter(s=>names.includes(s.name));
    skillRoots.clear();
    for(const item of catalog)skillRoots.set(item.name,skills.get(item.url).root);
  },decide:d=>!closed&&ext.decide(d),close:()=>{closed=true;return Promise.all([client.close(),ext.close(),files?.close()])},async route(method,path,req){
    if(method==='GET' && path==='/v1/guide')return [200,{instructions:guide.manual}];
    if(method==='GET' && path==='/v1/catalog') return [200,{...guide.workflow(visible,mode),skills:catalog,tools:visible,call:'POST /v1/call JSON {"name":"tool name","arguments":{...}}'}];
    if(method==='GET' && skills.has(path) && catalog.some(s=>s.url===path)) return [200,{instructions:skills.get(path).body}];
    if(method!=='POST'||path!=='/v1/call')return [403,{error:'blocked'}];
    req.setEncoding?.('utf8');let raw='';
    for await(const chunk of req){raw+=chunk;if(raw.length>100000)return [413,{}]}
    let input;
    try{input=JSON.parse(raw)}catch{return [400,{}]}
    if(!gate)return dispatch(input?.name,input?.arguments);
    if(closed)return [403,{error:'disconnected'}];
    if(process.platform==='win32'&&input?.name==='notify_complete'){
      const args=input.arguments;
      if(!args||typeof args!=='object'||Array.isArray(args)||Object.keys(args).some(k=>k!=='summary')||('summary' in args&&(typeof args.summary!=='string'||args.summary.length>120)))return [400,{error:'optional summary up to 120 characters'}];
      if(ext.docs.tasks().length)return [409,{error:'unfinished tasks'}];
      if(performance.now()-lastNotice<15000)return [429,{error:'notification cooldown'}];
      lastNotice=performance.now();
      notify({state:'completeNotice',...(args.summary?{summary:args.summary}:{})});
      return wrap(input.name,{queued:true});
    }
    if(files&&transferTools.some(tool=>tool.name===input?.name)){
      try{return wrap(input.name,files.prepare(input.name,input.arguments))}
      catch{return [409,{error:'传输申请失败，请核对参数、清单及审批队列'}]}
    }
    let plan;
    try{plan=gate.plan(input?.name,input?.arguments)}catch(e){
      return [403,{error:e.message==='Refresh'?'文件已变化，请刷新清单':'当前模式不允许该操作，或参数、资源无效'}];
    }
    if(plan.tasks)return wrap('task_status',ext.docs.tasks());
    if(plan.cancel)ext.decide({cancel:plan.status});
    if(plan.status)return wrap('task_status',ext.docs.query(plan.status));
    const {name,args,read,auto,targets}=plan;
    if(read&&!auto){
      try{
        const task=ext.docs.external({
          name:input.name,body:JSON.stringify({files:targets,arguments:args},null,2),target:project,
          execute:async()=>{
            plan.check();
            const [code,result]=await dispatch(name,args,plan);
            return code===200?{state:'completed',output:result.content[0].text}:{state:'error'};
          }
        },plan,'read');
        return wrap(input.name,task);
      }catch{return [409,{error:'请先处理待审任务或重新连接'}]}
    }
    const [code,result]=await dispatch(name,args,plan);
    if(result.tool)result.tool=input.name;
    if(read&&auto)result.audit={decision:'automatic',reason:plan.reason};
    return [code,result];
  }};
}

