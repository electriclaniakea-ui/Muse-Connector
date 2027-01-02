'use strict';
const {isDeepStrictEqual}=require('node:util');
const net=require('node:net'),fs=require('node:fs'),path=require('node:path');
const {fork,spawn}=require('node:child_process');
const {randomBytes,createHmac}=require('node:crypto');
const dir=process.env.MUSE_JOURNAL;
// The desktop forks a short-lived IPC adapter. The detached supervisor alone
// owns the gateway, retains live approval notifications and restarts on failure.
// Mutual proof keeps the control key off the pipe and out of process arguments.
fs.mkdirSync(dir,{recursive:true});
const keyFile=path.join(dir,'control.key');
try{fs.writeFileSync(keyFile,randomBytes(32),{flag:'wx',mode:0o600})}
catch(e){if(e.code!=='EEXIST')throw e}
const key=fs.readFileSync(keyFile);
if(key.length!==32)throw Error('Invalid control key');
const sign=s=>createHmac('sha256',key).update(s).digest('hex');
const pipe=process.platform==='win32'?String.raw`\\.\pipe\muse-`+sign('pipe'):path.join(dir,'control.sock');
const send=(s,obj)=>s&&!s.destroyed&&s.write(JSON.stringify(obj)+'\n');
function frames(socket,receive){
  let buf='';
  socket.setEncoding('utf8');
  socket.on('data',chunk=>{
    buf+=chunk;
    if(buf.length>32*1024*1024)return socket.destroy();
    let i;
    while((i=buf.indexOf('\n'))>=0){
      const line=buf.slice(0,i);buf=buf.slice(i+1);
      try{receive(JSON.parse(line))}catch{socket.destroy();return}
    }
  });
}
function client(){
  let socket,attached=false,attempt=0;
  const queue=[];
  process.on('message',msg=>attached?send(socket,msg):queue.push(msg));
  process.once('disconnect',()=>process.exit());
  function connect(){
    socket=net.connect(pipe);
    const nonce=randomBytes(32).toString('hex');
    socket.on('connect',()=>send(socket,{nonce}));
    socket.on('error',()=>{});
    socket.on('close',()=>{
      if(attached||attempt++>60)process.exit(1);
      if(attempt===1)spawn(process.execPath,[__filename,'serve'],{
        detached:true,windowsHide:true,stdio:'ignore'
      }).unref();
      setTimeout(connect,100);
    });
    frames(socket,msg=>{
      if(attached)return process.send(msg);
      if(msg.proof!==sign('server'+nonce+msg.challenge))return socket.destroy();
      send(socket,{proof:sign('client'+msg.challenge)});
      attached=true;
      for(const m of queue)send(socket,m);
      queue.length=0;
    });
  }
  connect();
}
function serve(){
  let ui,worker,config,ready,stopping=false,retries=0,expiry;
  const active=new Map(),pending=new Map();
  function detached(){
    if(worker?.connected)worker.send({uiAttached:false});
    clearTimeout(expiry);
    expiry=setTimeout(()=>{
      if(ui)return;
      if([...active.values()].some(m=>['running','queued'].includes(m.delivery.state)))return detached();
      stop();
    },120000);
  }
  function stop(){
    stopping=true;
    if(!worker?.connected)return process.exit();
    worker.send({stop:true});
    setTimeout(()=>{worker?.kill();process.exit()},5000);
  }
  function sync(m){
    if(Object.hasOwn(m,'deviceState'))config.deviceState=m.deviceState;
    const rows=m.workspaceBindings||(m.update==='bindings'?m.project:null);
    if(rows)for(const p of config.project){
      const row=rows.find(r=>r.key===p.key);
      Object.assign(p,row||{blocked:true,connectorIds:[]});
    }
    if(m.update==='remove')config.project=config.project.filter(p=>p.key!==m.key);
    if(m.update==='add')config.project.push(m.project);
    if(m.update==='refresh'){
      const current=config.project.find(p=>p.key===m.project.key);
      if(current)Object.assign(current,m.project);
    }
  }
  function start(){
    if(stopping)return;
    const child=worker=fork(path.join(__dirname,'../gateway/gateway.js'),['--skills','--inbox','--desktop-mcp'],{
      windowsHide:true,stdio:['ignore','ignore','ignore','ipc']
    });
    child.on('error',()=>child.kill());
    child.on('message',m=>{
      if(m.ready){
        ready=m;
        const stable=setTimeout(()=>{if(worker===child)retries=0},60000);
        stable.unref();
      }
      if(m.updated){
        const update=pending.get(m.seq);
        if(update&&!m.failed)sync(update);
        pending.delete(m.seq);
        if(ready&&update&&!m.failed){
          if(update.update==='remove')ready.keys=ready.keys.filter(k=>k!==update.key);
          if(update.update==='add')ready.keys.push(update.project.key);
        }
      }
      const r=m.delivery;
      if(r?.id&&r.state!=='progress'){
        if(['pending','queued','running'].includes(r.state))active.set(r.id,m);
        else active.delete(r.id);
      }
      send(ui,m);
    });
    child.once('exit',()=>{
      worker=null;ready=null;
      if(stopping||pending.size||++retries>4)process.exit();
      send(ui,{runtimeRestarting:true});
      for(const {delivery:r} of active.values())send(ui,{delivery:{id:r.id,projectKey:r.projectKey,state:'uncertain'}});
      active.clear();
      setTimeout(start,250*2**retries);
    });
    child.send({...config,uiAttached:!!ui});
  }
  function receive(m){
    if(m.stop)return stop();
    if(Array.isArray(m.project)&&!m.update){
      if(!config){config=m;start();return}
      const signature=c=>[...c.project].sort((a,b)=>a.key.localeCompare(b.key));
      if(!isDeepStrictEqual(signature(config),signature(m))||config.deviceState?.id!==m.deviceState?.id){
        send(ui,{ready:false});return stop();
      }
      config=m;
      if(worker?.connected){worker.send({deviceState:m.deviceState});worker.send({uiAttached:true})}
      if(ready)send(ui,ready);
      for(const msg of active.values())send(ui,msg);
      return;
    }
    if(m.update)pending.set(m.seq,m);
    else if(Object.hasOwn(m,'deviceState'))sync(m);
    if(worker?.connected)worker.send(m);
    else if(m.update){pending.delete(m.seq);send(ui,{updated:m.update,seq:m.seq,failed:true})}
  }
  detached();
  net.createServer(socket=>{
    let phase=0;
    const challenge=randomBytes(32).toString('hex');
    socket.on('error',()=>{});
    socket.setTimeout(5000,()=>socket.destroy());
    socket.on('close',()=>{if(ui===socket){ui=null;detached()}});
    frames(socket,m=>{
      if(phase===0){
        if(!/^[a-f0-9]{64}$/.test(m.nonce))return socket.destroy();
        phase=1;return send(socket,{challenge,proof:sign('server'+m.nonce+challenge)});
      }
      if(phase===1){
        if(m.proof!==sign('client'+challenge)||ui||stopping)return socket.destroy();
        phase=2;ui=socket;socket.setTimeout(0);clearTimeout(expiry);return;
      }
      receive(m);
    });
  }).listen(pipe);
}
if(process.argv[2]==='serve')serve();else client();
