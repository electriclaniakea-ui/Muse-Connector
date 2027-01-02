import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {once} from 'node:events';
import {createHash,randomBytes} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import net from 'node:net';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'muse-integration-'));
const probe=net.createServer().listen(0,'127.0.0.1');
await once(probe,'listening');
const port=probe.address().port;
probe.close();
const token=randomBytes(32).toString('hex');
const auth=path.join(root,'MuseConnector'),folder=path.join(root,'project');
fs.mkdirSync(auth);fs.mkdirSync(folder);
fs.writeFileSync(path.join(auth,'token.sha256'),createHash('sha256').update(token).digest('hex'));
const key='p123456abcdef',deviceState={id:'a'.repeat(32),name:'test'};
const project=[{key,name:'test',mode:'ask',folders:[folder],enabled:[],customSkills:[],servers:[],connectorIds:[]}];
// Exercise the same HTTP handler over a private Windows test pipe on network-isolated hosts.
const ipc=process.argv.includes('--pipe');
const socketPath=String.raw`\\.\pipe\muse-test-`+randomBytes(12).toString('hex');
const fixture=path.join(root,'listen.cjs');
if(ipc)fs.writeFileSync(fixture,`
if(process.argv[1]?.endsWith('gateway.js')){
  const crash=require('node:path').join(process.env.MUSE_JOURNAL,'test-crash');
  setInterval(()=>{if(require('node:fs').existsSync(crash)){require('node:fs').unlinkSync(crash);process.exit(91)}},100).unref();
  const proto=require('node:http').Server.prototype,listen=proto.listen;
  proto.listen=function(port,host,cb){return listen.call(this,${JSON.stringify(socketPath)},cb)};
}`);
let child;
async function attach(){
  child=fork(new URL('./supervisor.cjs',import.meta.url),[],{windowsHide:true,env:{...process.env,
    ...(ipc?{NODE_OPTIONS:'--require="'+fixture.split(path.sep).join('/')+'"'}:{}),LOCALAPPDATA:root,GATEWAY_PORT:String(port),MUSE_JOURNAL:path.join(root,'journal'),MUSE_BACKUP:path.join(root,'backup'),MUSE_PROJECT:folder}});
  const ready=Promise.race([once(child,'message'),once(child,'exit').then(()=>{throw Error('unexpected exit')})]);
  child.send({project,deviceState});
  const [msg]=await ready;
  assert.equal(msg.ready,true);
  assert.deepEqual(msg.keys,[key]);
}
async function request(route,body){
  if(ipc){
    const http=await import('node:http');
    return new Promise((resolve,reject)=>{
      const req=http.request({socketPath,path:'/v1/'+route,method:body?'POST':'GET',
        headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'}},res=>{
          let raw='';res.setEncoding('utf8');res.on('data',s=>raw+=s);
          res.on('end',()=>{
            try{
              assert.equal(res.statusCode,200,raw);
              const data=JSON.parse(raw);
              resolve(body?JSON.parse(data.content[0].text):data);
            }catch(e){reject(e)}
          });
        });
      req.on('error',reject);req.end(body?JSON.stringify(body):undefined);
    });
  }
  const r=await fetch('http://127.0.0.1:'+port+'/v1/'+route,{headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body?{method:'POST',body:JSON.stringify(body)}:{})});
  const data=await r.json();
  assert.equal(r.status,200,JSON.stringify(data));
  return body?JSON.parse(data.content[0].text):data;
}
const call=(name,args)=>request('call',{name:key+'__'+name,arguments:args});
async function stop(){
  const exit=once(child,'exit');
  child.send({stop:true});await exit;
}
const timeout=setTimeout(()=>{child?.kill();process.exit(2)},120000);
try{
  await attach();
  const catalog=await request('catalog');
  assert.equal(catalog.revision,(await request('catalog/revision')).revision);
  console.log('catalog bytes',Buffer.byteLength(JSON.stringify(catalog)),'revision bytes',Buffer.byteLength(JSON.stringify(await request('catalog/revision'))));
  child.send({update:'bindings',seq:1,project:[{key,name:'test',connectorIds:[]}]});
  await new Promise(resolve=>child.on('message',m=>{if(m.updated==='bindings')resolve()}));
  const current=await request('catalog/revision');
  assert.notEqual(current.revision,catalog.revision);
  const job=await call('run_terminal',{command:'Start-Sleep -Seconds 2; Set-Content -LiteralPath done.txt -Value 1'});
  assert.equal(job.state,'pending');
  child.send({decision:{id:job.id,sha256:job.sha256,projectKey:key,approve:true}});
  await delay(300);
  child.disconnect();await once(child,'exit');
  await delay(300);
  await assert.rejects(call('run_terminal',{command:'Get-Date'}),/desktop_reconnecting/);
  await attach();
  assert.equal((await request('catalog/revision')).revision,current.revision);
  let status;
  // Cold PowerShell startup on hosted Windows runners can exceed eight seconds.
  const finishBy=Date.now()+60000;
  while(Date.now()<finishBy){
    status=await call('task_status',{id:job.id});
    if(!['queued','preparing','running'].includes(status.state))break;
    await delay(100);
  }
  assert.equal(status.state,'completed',JSON.stringify(status));
  assert(fs.existsSync(path.join(folder,'done.txt')));
  if(ipc){
    const interrupted=await call('run_terminal',{command:'Start-Sleep -Seconds 3; Write-Output done'});
    child.send({decision:{id:interrupted.id,sha256:interrupted.sha256,projectKey:key,approve:true}});
    await delay(300);
    assert.equal((await call('task_status',{id:interrupted.id})).state,'running');
    const pending=await call('run_terminal',{command:'Get-Date'});
    assert.equal(pending.state,'pending');
    const restarted=new Promise(resolve=>child.on('message',m=>{if(m.ready)resolve()}));
    fs.writeFileSync(path.join(root,'journal','test-crash'),'');
    await restarted;
    assert.notEqual((await request('catalog/revision')).revision,current.revision);
    assert.equal((await call('task_status',{id:pending.id})).state,'cancelled');
    const uncertain=await call('task_status',{id:interrupted.id});
    assert.equal(uncertain.state,'uncertain');
    assert.equal(uncertain.outputAvailable,false);
    console.log('gateway crash, automatic restart, interrupted job uncertain, no approval replay OK');
  }
  await stop();await attach();
  const recovered=await call('task_status',{id:job.id});
  assert.equal(recovered.state,'completed');assert(recovered.recovered);
  console.log('approved task, detached execution, reconnect, restart recovery OK');
}finally{
  clearTimeout(timeout);
  if(child?.connected)await stop();
  if(root.startsWith(path.join(os.tmpdir(),'muse-integration-')))
    fs.rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:150});
}
