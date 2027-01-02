import PQueue from 'p-queue';
import {pythonFiles,savePythonFiles} from './python-files.mjs';
import {runCheck,scriptFor} from './powershell.mjs';
import {sourceData,report} from './report.mjs';
import {compute} from './compute.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {Document,Paragraph,Packer,HeadingLevel} from 'docx';
const hash=x=>createHash('sha256').update(x).digest('hex');
import {recovery,editRisk} from './recovery.mjs';
import {prepare,preview} from './edit.mjs';
export function delivery(root,notify,tree=false,context={}){
  const backups=recovery(root,tree,context.backup);
  let closed=false;
  const records=new Map();
  // The token is returned only to the requesting call, never in shared task lists.
  const grants=new Map();
  const mcpGrants=new Map();
  function covers(token,scopes){
    const grant=grants.get(token);
    return grant&&Date.now()<grant.expires&&scopes.every(scope=>grant.scopes.includes(scope));
  }
  const shellQueue=new PQueue({concurrency:3});
  // Keep package changes, persistent kernels and Python setup ordered.
  const pythonQueue=new PQueue({concurrency:1});
  function schedule(r){
    r.controller=new AbortController();
    const {signal}=r.controller;
    const queue=r.terminal?.python?pythonQueue:shellQueue;
    r.state='queued';
    context.recordTask?.(r);
    const live={stdout:'',stderr:''};
    let timer;
    function progress(stream,text){
      if(closed||signal.aborted||!['stdout','stderr'].includes(stream))return;
      live[stream]=(live[stream]+text).slice(-8192);
      r.output=live;
      timer??=setTimeout(()=>{
        timer=null;
        if(!closed&&r.state==='running')notify({state:'progress',id:r.id,output:live});
      },150);
    }
    const job=queue.add(async()=>{
      if(signal.aborted||closed)return {state:'cancelled'};
      check();
      if(r.authorizedBy&&!covers(r.authorizedBy,r.terminal.scopes))return {state:'cancelled'};
      r.state='running';
      context.recordTask?.(r);
      if(r.announced)notify(reply(r));
      return r.execute(signal,progress);
    });
    signal.addEventListener('abort',()=>{
      if(r.state==='queued')finish(r,'cancelled');
    },{once:true});
    return job.finally(()=>clearTimeout(timer));
  }
  let trustedTerminalConnection=false,pythonGranted=false,revoking=false;
  const occupied=()=>{
    const tasks=[...records.values()];
    return tasks.some(r=>r.state==='preparing'||r.state==='running'&&r.kind!=='terminal')||tasks.filter(r=>r.state==='pending').length>=8;
  };
  const original=fs.realpathSync(root);
  const reply=({id,name,state,sha256,kind,language,approvalReason,automatic,recoverable,artifacts,undo})=>({id,name,state,sha256,kind,language,approvalReason,automatic:kind==='terminal'?!!automatic:automatic,recoverable,artifacts,restores:undo?.id});
  function check(){
    if(closed||!fs.lstatSync(root).isDirectory()||fs.realpathSync(root)!==original)throw Error('Project changed');
  }
  function finish(r,state){
    clearTimeout(r.timer);r.state=state;delete r.buffer;
    context.recordTask?.(r);
    if(r.analysis)delete r.analysis.table;
    delete r.workspace;delete r.items;delete r.execute;delete r.file;delete r.code;
    if(closed)return reply(r);
    advance(r);
    return reply(r);
  }
  function advance(r){
    const next=[...records.values()].find(t=>t.state==='pending');
    const resume=next?.terminal?.python&&['run','close'].includes(next.terminal.action)&&
      context.mode==='smart'&&pythonGranted&&!revoking;
    notify(resume?{...reply(r),autoNext:next.id}:reply(r));
    if(resume){
      next.automatic=true;
      next.approvalReason='本次连接已授权项目 Python。';
      void api.decide({...reply(next),approve:true});
    }
  }
  function dispatch(r,view,auto){
    check();
    if(auto&&r.kind!=='terminal'&&[...records.values()].some(other=>other!==r&&other.state==='pending')){
      records.delete(r.id);
      throw Error('Pending');
    }
    context.recordTask?.(r);
    if(auto){
      r.automatic=true;
      if(r.kind==='terminal'){
        void api.decide({...reply(r),approve:true});

        return reply(r);
      }
      return Promise.resolve(api.decide({...reply(r),approve:true})).then(()=>api.query(r.id));
    }
    r.timer=setTimeout(()=>finish(r,'expired'),600000);
    r.timer.unref();
    notify({...reply(r),root,...view});return reply(r);
  }
  function edit(args,undo,plan={}){
    check();
    const key=hash(JSON.stringify(undo?['undo',undo.id]:['edit',args]));
    const old=Array.from(records.values()).find(r=>r.key===key);
    if(old&&!undo)return reply(old);
    if(!undo&&records.size>=99)throw Error('Limit');
    if(records.size>=100||occupied())throw Error('Pending');
    const items=undo?undo.reverse:(args.files||[args]).map(a=>prepare(root,tree,a));
    if(new Set(items.map(x=>x.file.name)).size!==items.length)throw Error('Overlap');
    const multi=items.length>1;
    const changes=items.flatMap(({file,buffer})=>[
      ...(multi?[{value:'━━ '+file.name+' ━━\n'}]:[]),...preview(file,buffer)
    ]);
    const name=multi?items.length+' 个文件':items[0].file.name;
    const body=items.map(({file,buffer})=>(multi?'━━ '+file.name+' ━━\n':'')+new TextDecoder().decode(buffer)).join('\n\n');
    const r={id:randomUUID(),kind:undo?'undo':'edit',key,items,name,state:'pending',sha256:hash(Buffer.concat(items.map(i=>i.buffer))),undo};
    records.set(r.id,r);
    const risk=undo?'恢复到历史版本':!context.backup?'未启用可恢复备份':editRisk(items);
    const auto=!undo&&plan.auto&&(plan.mode==='all'||!risk);
    r.approvalReason=[!plan.auto&&plan.reason,risk].filter(Boolean).join('。')||'L1 项目内可恢复的小幅修改';
    return dispatch(r,{changes,body,note:r.approvalReason},auto);
  }
  const api={
    edit,
    async close(){
      closed=true;
      pythonGranted=false;
      trustedTerminalConnection=false;
      grants.clear();
      mcpGrants.clear();
      const jobs=[];
      for(const r of records.values()){
        clearTimeout(r.timer);
        if(r.controller){r.controller.abort();jobs.push(r.job)}
      }
      records.clear();
      await Promise.allSettled([...jobs,context.kernels?.reset()]);
    },
    tasks(){
      return [...records.values()].filter(r=>['pending','running','queued'].includes(r.state)).map(reply);
    },
    query(id){
      const r=records.get(id);
      return r?{...reply(r),output:r.output,artifacts:r.artifacts}:{state:'unknown'};
    },
    external({name,body,target,note,terminal,execute,mcpKey},plan={},kind='mcp'){
      check();
      if(terminal?.python&&revoking)throw Error('Pending');
      const sha256=hash(JSON.stringify([name,body,target,note,terminal?.taskToken]));
      const old=Array.from(records.values()).find(r=>r.kind===kind&&r.sha256===sha256&&['pending','queued','running'].includes(r.state));
      if(old)return reply(old);
      if(occupied()||[...records.values()].filter(r=>r.state==='queued').length>=16)throw Error('Pending');
      if(records.size>=99)throw Error('Limit');
      const r={id:randomUUID(),name,kind,state:'pending',sha256,execute,terminal};
      records.set(r.id,r);
      if(kind!=='terminal'){
        r.approvalReason=plan.reason||note||name;
        const scoped=kind==='mcp'&&mcpKey&&context.mode==='smart'&&plan.mode==='smart';
        const covered=scoped&&mcpGrants.get(mcpKey)>Date.now();
        if(scoped)r.mcpKey=mcpKey;
        if(covered)r.approvalReason='已授权此连接的同一 MCP 工具（30 分钟）';
        else if(kind==='mcp'&&plan.auto)r.approvalReason='全部允许 · 项目已授权 MCP 工具';
        return dispatch(r,{body,target,note:note||r.approvalReason,...(scoped?{grant:'mcpTool'}:{})},plan.auto||covered);
      }
      if(terminal?.python){
        const run=terminal.action==='run';
        const reuse=run&&pythonGranted&&context.mode==='smart';
        const grant=run&&context.mode==='smart'&&!pythonGranted?'python':undefined;
        r.approvalReason=reuse?'本次连接已授权项目 Python。':terminal.reason;
        const auto=context.mode==='all'||context.mode==='smart'&&(terminal.action==='list'||reuse||terminal.action==='close'&&pythonGranted);
        return dispatch(r,{body,target,note,grant},auto);
      }
      if(context.mode==='smart'&&terminal.scopes?.length){
        const token=terminal.taskToken;
        if(token&&covers(token,terminal.scopes)){
          r.authorizedBy=token;
          r.approvalReason='任务授权内的只读操作 · '+terminal.reason;
          return dispatch(r,{body,target,note},true);
        }
        r.token=randomUUID();
        r.approvalReason=terminal.reason;
        const task=dispatch(r,{body,target,note,grant:'diagnosis',scopes:terminal.scopes},false);
        return {...task,task_token:r.token};
      }
      const grant=context.mode==='all'?'connection':undefined;
      const auto=context.mode==='smart'?terminal?.effect==='allow':context.mode==='all'&&trustedTerminalConnection;
      r.approvalReason=context.mode==='smart'?terminal.reason:context.mode==='ask'?'全部提问模式':auto?'连接授权':'首次宿主命令授权';
      return dispatch(r,{body,target,note,grant},auto);
    },
    externalResult(id){
      const r=records.get(id);
      return r?.kind==='mcp'?{...reply(r),output:r.output}:{state:'unknown'};
    },
    propose({code,operation,source,inputs,outputs,...parameters},language="js",plan={}){
      const workspace=language==='python'&&(inputs?.length||outputs?.length)?{inputs,outputs}:null;
      const query=language==='powershell'&&operation==='project_files'?parameters:null;
      if(language==='powershell')code=scriptFor(operation);
      check();
      if(occupied()&&source){
        const active=Array.from(records.values()).find(r=>r.analysis&&r.state==='pending'&&r.request===JSON.stringify(source));
        if(active)return reply(active);
        throw Error('Pending');
      }
      const analysis=source?sourceData(root,tree,source):null;
      if(analysis)code=analysis.code;
      if(!code.trim()||/[\p{Cf}\p{Cs}\p{Zl}\p{Zp}\x00-\x08\x0b-\x1f\x7f-\x9f]/u.test(code))throw Error('Invalid');
      const sha256=hash(analysis?JSON.stringify(analysis):workspace||query?JSON.stringify([code,workspace||query]):code);
      const old=Array.from(records.values()).find(r=>r.kind==='compute'&&r.language===language&&r.sha256===sha256&&
        (!query||['pending','running'].includes(r.state)));
      if(old)return api.query(old.id);
      if(occupied())throw Error('Pending');
      if(records.size>=99)throw Error('Limit');
      const r={id:randomUUID(),language,operation,analysis,workspace,query,request:JSON.stringify(source),name:(language==='powershell'?'PowerShell '+operation:language==='python'?'Python':'JavaScript')+' · '+sha256.slice(0,10),kind:'compute',sha256,code,state:'pending'};
      records.set(r.id,r);
      const note=query?JSON.stringify(query):workspace?'输入 '+(plan.targets||[]).join('、')+'。声明的产物 '+(outputs||[]).join('、')+'。':analysis?.note;
      r.approvalReason=plan.reason||note;
      return dispatch(r,{body:code,note},plan.auto);
    },
    result(id,language="js"){
      const r=records.get(id);
      return r?.kind==='compute'&&r.language===language?{...reply(r),output:r.output,artifacts:r.artifacts}:{state:'unknown'};
    },
    async submit({title,body,analysisId},plan={}){
      check();
      const analysis=analysisId?report(records.get(analysisId)):null;
      if(analysis)body=analysis.body;
      if(!/^[\p{L}\p{N} _()-]{1,80}$/u.test(title)||title!==title.trim()||/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(title)||!body.trim()||/[\x00-\x08\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(body))throw Error('Invalid draft');
      const key=hash(JSON.stringify([title,body]));
      const old=Array.from(records.values()).find(r=>r.key===key);
      if(old)return reply(old);
      if(records.size>=100||occupied())throw Error('Pending');
      const name=path.join(context.mode?'Muse-Output':'',title+'.docx'),id=randomUUID();
      if(context.mode){
        const parent=path.dirname(path.join(root,name));
        if(fs.existsSync(parent)&&(!fs.lstatSync(parent).isDirectory()||fs.realpathSync(parent)!==path.join(original,'Muse-Output')))throw Error('Conflict');
      }
      if(fs.existsSync(path.join(root,name)))throw Error('Conflict');
      const r={name,id,key,state:'preparing'};
      records.set(id,r);
      try{
        const lines=body.split(/\r?\n/);
        if(lines[0].trim()===title)lines.shift();
        if(lines.length>1000)throw Error();
        const doc=new Document({creator:'Muse Connector',sections:[{children:[
          new Paragraph({text:title,heading:HeadingLevel.TITLE}),
          ...(analysis?[analysis.paragraph]:[]),
          ...lines.map(line=>line.startsWith('## ')?new Paragraph({text:line.slice(3),heading:HeadingLevel.HEADING_1}):new Paragraph({text:line,spacing:{after:120}}))
        ]}]});
        r.buffer=await Packer.toBuffer(doc);
        r.sha256=hash(r.buffer);r.state='pending';
        r.approvalReason=plan.reason;
        return dispatch(r,{body,chart:analysis?.preview},plan.auto);
      }catch{records.delete(id);throw Error('Cannot prepare document')}
    },
    status(id){const r=records.get(id);return r&&!['compute','mcp'].includes(r.kind)?reply(r):{state:'unknown'}},
    decide({id,sha256,approve,undo,cancel,remember,revokePython,revokeDiagnosis}){
      if(revokeDiagnosis){
        grants.clear();
        for(const task of records.values()){
          if(task.authorizedBy&&['running','queued'].includes(task.state))task.controller.abort();
        }
        return;
      }
      if(revokePython){
        if(revoking)return;
        revoking=true;pythonGranted=false;
        for(const r of records.values()){
          if(!r.terminal?.python)continue;
          if(['running','queued','pending'].includes(r.state))r.approvalReason='本次 Python 授权已撤销。';
          if(['running','queued'].includes(r.state))r.controller.abort();
          if(r.state==='pending')finish(r,'rejected');
        }
        return context.kernels.reset().finally(()=>{
          revoking=false;
          if(!closed)notify({state:'pythonAccess',granted:false});
        });
      }
      if(cancel){
        const task=records.get(cancel);
        if(task?.kind==='terminal'&&['running','queued'].includes(task.state))task.controller.abort();
        return;
      }
      if(undo){
        const prior=records.get(undo);
        try{
          if(context.mode==='read')throw Error();
          const reverse=prior?.reverse||backups.restore(undo);
          if(!reverse)throw Error();
          return edit(null,prior?.reverse?prior:{id:undo,reverse});
        }catch{notify({state:'undoUnavailable'});return}
      }
      const r=records.get(id);
      if(!r||r.state!=='pending'||sha256!==r.sha256)return;
      if(!r.automatic&&[...records.values()].find(item=>item.state==='pending')!==r)return;
      if(approve&&r.terminal?.python&&r.terminal.action==='run'&&!r.automatic)
        r.approvalReason=remember==='python'?'已允许本次连接执行 Python。':'仅批准本次 Python 执行。';
      if(approve!==true)return finish(r,'rejected');
      context.recordTask?.({...r,state:'running'});
      try{
        check();
        if(r.kind==='transfer'||r.kind==='resource'||r.kind==='mcp'||r.kind==='read'||r.kind==='terminal'){
          clearTimeout(r.timer);
          r.state='running';
          if(remember==='diagnosis'&&r.token&&r.terminal?.scopes?.length){
            grants.set(r.token,{scopes:r.terminal.scopes,expires:Date.now()+1800000});
            r.approvalReason='本任务授权 30 分钟 · '+r.terminal.reason;
          }
          const execution=r.kind==='terminal'?schedule(r):r.execute();
          if(remember==='python'&&r.terminal?.python&&r.terminal.action==='run'&&context.mode==='smart'&&!revoking){
            pythonGranted=true;notify({state:'pythonAccess',granted:true});
          }
          if(r.kind==='terminal'&&remember==='connection'&&context.mode==='all')trustedTerminalConnection=true;
          r.job=Promise.resolve(execution).then(({state,output})=>{
            if(r.state==='cancelled')return reply(r);
            if(!closed&&state==='completed'&&r.mcpKey&&!r.automatic&&remember==='mcpTool'&&context.mode==='smart')
              mcpGrants.set(r.mcpKey,Date.now()+1800000);
            r.output=output;
            return finish(r,state);
          },()=>finish(r,r.kind==='mcp'?'mcpFailed':'failed'));
          if(r.kind==='terminal'){r.announced=true;advance(r)}
          return r.job;
        }
        if(r.kind==='compute'){
          if(hash(r.analysis?JSON.stringify(r.analysis):r.workspace||r.query?JSON.stringify([r.code,r.workspace||r.query]):r.code)!==sha256)throw Error();
          clearTimeout(r.timer);
          r.state='running';
          const job=r.language==='powershell'?runCheck(r.operation,r.code,root,r.query):compute(r.code,r.language,r.analysis?.table,r.workspace?pythonFiles(root,tree,r.workspace,check):null);
          return job.then(result=>{
            r.output=result.output;
            if(r.workspace&&result.state==='completed'){
              try{
                check();
                r.artifacts=savePythonFiles(root,r.id,r.workspace.outputs??[],result.artifacts);
              }catch{return finish(r,'failed')}
            }
            return finish(r,result.state);
          },()=>finish(r,'error'));
        }
        if(r.items){
          if(hash(Buffer.concat(r.items.map(i=>i.buffer)))!==sha256)throw Error();
          if(!r.undo)r.recoverable=backups.save(r.id,r.items);
          const reverse=backups.commit(r.items);
          for(const prior of records.values())delete prior.reverse;
          if(r.undo)r.undo.state='undone';
          else r.reverse=reverse;
          return finish(r,'saved');
        }
        const dest=path.join(root,r.name);
        if(hash(r.buffer)!==sha256)throw Error();
        if(context.mode){
          const dir=path.dirname(dest);
          if(!fs.existsSync(dir))fs.mkdirSync(dir);
          if(!fs.lstatSync(dir).isDirectory()||fs.realpathSync(dir)!==path.join(original,'Muse-Output'))throw Error('Changed');
        }
        fs.writeFileSync(dest,r.buffer,{flag:'wx',flush:true});
        if(hash(fs.readFileSync(dest))!==sha256)throw Error();
        return finish(r,'saved');
      }catch(e){return finish(r,e.message==='Partial'?'partial':e.code==='EEXIST'||e.message==='Changed'?'conflict':'failed')}
    }
  };
  return api;
}
