import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import {tmpdir} from 'node:os';

const client=fileURLToPath(new URL('kernel-client.py',import.meta.url));
const manager=fileURLToPath(new URL('.python-local/base/Scripts/python.exe',import.meta.url));
const error=(stderr,state='error')=>({state,output:{stderr,stdout:'',exitCode:1,truncated:false}});

function kernel({project,interpreter,env},onExit){
  const temp=fs.mkdtempSync(path.join(tmpdir(),'MuseKernel-'));
  const child=spawn(manager,['-I','-X','utf8','-u',client,project,interpreter,temp],{
    cwd:path.dirname(client),env,windowsHide:true,stdio:['pipe','pipe','pipe']
  });
  let ready=false,closing=false,pending,diagnostic='',idle,force;
  let stopped;
  const done=new Promise(resolve=>{stopped=resolve});
  child.stderr.on('data',data=>{diagnostic=(diagnostic+data.toString()).slice(-2048)});
  function settle(result){
    if(!pending)return;
    const current=pending;
    pending=null;
    clearTimeout(current.timer);
    current.signal?.removeEventListener('abort',current.abort);
    current.resolve(result);
    if(!closing)idle=setTimeout(()=>stop(),30*60*1000).unref();
  }
  function stop(result=error('计算会话已关闭。','cancelled')){
    if(closing)return done;
    closing=true;
    clearTimeout(idle);
    const busy=!!pending;
    // Busy: pipe EOF triggers immediate Windows job cleanup. Idle: graceful shutdown.
    if(busy)child.stdin.end();
    else child.stdin.write('{"close":true}\n');
    force=setTimeout(()=>child.kill(),2300).unref();
    done.then(()=>settle(result));
    return done;
  }
  child.once('error',e=>{diagnostic=e.message});
  child.stdin.on('error',e=>{diagnostic=e.message});
  child.once('close',()=>{
    clearTimeout(force);clearTimeout(idle);
    onExit();
    // The client's EOF handler may exit before its Python cleanup runs.
    if(path.dirname(temp)===tmpdir()&&/^MuseKernel-[a-z0-9]{6}$/i.test(path.basename(temp))){
      fs.rm(temp,{force:true,recursive:true,maxRetries:3},()=>{});
    }
    if(!closing){closing=true;settle(error(diagnostic||'Jupyter 内核意外退出'))}
    stopped();
  });
  function submit(){
    clearTimeout(pending.timer);
    pending.timer=setTimeout(()=>stop(error('执行超时，计算会话已关闭。','timeout')),pending.timeout*1000);
    child.stdin.write(JSON.stringify({code:pending.code})+'\n');
  }
  createInterface({input:child.stdout}).on('line',line=>{
    if(closing)return;
    let msg;
    try{msg=JSON.parse(line)}catch{return void stop(error('Jupyter 通信错误'))}
    if(msg.stream){pending?.progress?.(msg.stream,msg.text);return}
    if(msg.failure)return void stop(error(msg.failure));
    if(msg.ready){ready=true;if(pending)submit();return}
    if(pending)settle({state:msg.exitCode===0?'completed':'error',output:msg});
  });
  function execute(code,timeout,signal,progress){
    if(closing||pending)return Promise.resolve(error('计算会话正在关闭或忙碌。'));
    clearTimeout(idle);
    return new Promise(resolve=>{
      const abort=()=>stop();
      pending={code,timeout,signal,progress,resolve,abort};
      if(signal?.aborted)return void abort();
      signal?.addEventListener('abort',abort,{once:true});
      if(ready)submit();
      else pending.timer=setTimeout(()=>stop(error('Jupyter 启动超时。','timeout')),45000);
    });
  }
  return {execute,stop};
}

export function kernelPool(){
  const sessions=new Map();
  let resetting=false;
  async function reset(){
    resetting=true;
    try{await Promise.all([...sessions.values()].map(k=>k.stop()))}
    finally{resetting=false}
  }
  return {
    reset,
    async run(config,request,signal,progress){
      if(resetting||signal?.aborted)return error('计算会话已停止。','cancelled');
      const id=request.session_id??randomUUID();
      let k=sessions.get(id);
      const temporary=!request.session_id&&(request.persist===false||sessions.size>=4);
      if(!k){
        if(request.session_id)return error('计算会话不存在或已结束。请省略 session_id 开始新计算，不要重复写入。');
        if(sessions.size>=5)return error('临时计算正在进行，请稍后重试。');
        k=kernel(config,()=>sessions.delete(id));
        sessions.set(id,k);
      }
      if(request.action==='close'){
        await k.stop();
        return {state:'completed',output:{exitCode:0,stdout:'计算会话已关闭',stderr:'',truncated:false}};
      }
      const result=await k.execute(request.code,request.timeout_seconds,signal,progress);
      if(temporary){
        await k.stop();
        result.output.temporary=true;
        result.output.session_note='临时内核已释放，未保留变量。';
      }else if(sessions.has(id))result.output.session_id=id;
      return result;
    }
  };
}
