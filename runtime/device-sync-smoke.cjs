'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {create,origin,network}=require('./device-sync.cjs');
const vault={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()};
if(process.env.MC_GATEWAY_FIXTURE==='1'){
  require('node:http').createServer=handler=>({
    listen(port,host,ready){
      process.on('message',m=>{
        if(!m.fixture)return;
        const req=new (require('node:stream').PassThrough)();
        Object.assign(req,{method:m.method,url:m.url,headers:m.headers,setTimeout(){}});
        handler(req,{setHeader(){},writeHead(status){this.status=status},
          end(data){process.send({fixture:m.fixture,status:this.status,data})}});
        req.end(m.body);
      });
      ready();
    }
  });
  require('../gateway/gateway.js');
  return;
}
const project={key:'p123456789abc',name:'Shared',folders:['D:\\code'],grants:{private:true},mode:'all'};
const endpoint='https://test.example.ts.net';
function folder(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mc-peer-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return dir;
}
test('two writers, offline edits, removal, restart, wrong key and metadata limits',async t=>{
  const dir=folder(t);
  let packet,online=true;
  const a=create(dir,vault,()=>{});
  const b=create(folder(t),vault,()=>{},async(_,p)=>{packet=p;if(!online)throw Error();return a.receive(p)});
  a.publish([project]);a.configure({name:'A',peers:''});
  b.publish([]);b.configure({name:'B',code:a.code(),peers:endpoint});
  await new Promise(setImmediate);
  assert.equal(b.view().projects[0].key,project.key);
  assert(!JSON.stringify(b.view()).includes('private'));
  assert(!packet.includes('Shared'));
  const old=packet;
  online=false;
  b.publish([{...project,folders:['E:\\test']}]);await b.run();
  a.publish([{...project,name:'Renamed'}]);
  online=true;await b.run();
  assert.deepEqual(a.view().projects,b.view().projects);
  assert.equal(a.view().projects[0].locations.length,2);
  assert.equal(a.view().projects[0].name,'Renamed');
  const saved=create(dir,vault,()=>{});
  assert.deepEqual(saved.view().projects,a.view().projects);
  b.publish([]);await b.run();
  a.receive(old);
  assert.equal(a.view().projects[0].locations.length,1);
  a.publish([]);await b.run();assert.deepEqual(b.view().projects,[]);
  const other=create(folder(t),vault,()=>{});
  other.configure({name:'C',peers:''});
  assert.throws(()=>other.receive(packet));
  assert.throws(()=>a.receive(packet.slice(0,-10)+'AAAA'));
  for(const s of ['http://a.b.ts.net','https://x.b.ts.net/a','https://x.b.ts.net.evil','https://localhost'])assert.throws(()=>origin(s));
  const seq=a.view().devices.find(d=>d.id===a.view().id).seq;
  a.configure({disable:true,name:'A'});assert.throws(()=>a.receive(packet));
  a.configure({name:'A',code:b.code(),peers:''});
  assert(a.view().devices[0].seq>seq);
  a.close();b.close();
});
test('desktop gateway enforces opt-in, bearer, device target and encrypted peer exchange',{timeout:25000},async t=>{
  let child;
  t.after(async()=>{if(child?.connected){const done=require('node:events').once(child,'exit');child.send({stop:true});await done}});
  const dir=folder(t),token=crypto.randomBytes(32).toString('hex');
  fs.mkdirSync(path.join(dir,'MuseConnector'));
  fs.writeFileSync(path.join(dir,'MuseConnector','token.sha256'),crypto.createHash('sha256').update(token).digest('hex'));
  const port=String(20000+crypto.randomInt(20000));
  child=require('node:child_process').fork(__filename,['--skills','--desktop-mcp'],{windowsHide:true,env:{...process.env,MC_GATEWAY_FIXTURE:"1",LOCALAPPDATA:dir,GATEWAY_PORT:port,MUSE_PROJECT:dir,MUSE_MODE:'read',MUSE_BACKUP:dir}});

  const fetch=(url,{method='GET',headers={},body}={})=>new Promise(resolve=>{
    const fixture=crypto.randomUUID();
    function reply(m){
      if(m.fixture!==fixture)return;
      child.off('message',reply);
      resolve({status:m.status,json:()=>JSON.parse(m.data),text:()=>m.data});
    }
    child.on('message',reply);
    child.send({fixture,url:new URL(url).pathname,method,body,headers:Object.fromEntries(new Headers(headers))});
  });
  const a=create(dir,vault,()=>{});a.publish([project]);a.configure({name:'A',peers:'',cloud:true});
  const {id,projects}=a.view();
  const ready=new Promise(resolve=>child.on('message',m=>{
    if('ready'in m)resolve(m.ready);
    if(m.peerRequest&&m.discovery){
      const {action,login,node,nonce}=m.discovery;
      child.send({peerResponse:m.peerRequest,packet:login==='me@example.org'?{action,node,nonce}:null});
    }else if(m.peerRequest){
      let packet=null;try{packet=a.receive(m.packet)}catch{}
      child.send({peerResponse:m.peerRequest,packet});
    }
  }));
  child.send({deviceState:{id,name:'A',workspace:{id,projects}},project:{key:project.key,name:'Test',folders:[dir],enabled:[],servers:[],mode:'read',customSkills:[]}});
  assert.equal(await ready,true);
  const base='http://127.0.0.1:'+port+'/v1/',headers={authorization:'Bearer '+token};
  assert.equal((await fetch(base+'workspace')).status,401);
  assert.deepEqual(await (await fetch(base+'workspace',{headers})).json(),{id,projects});
  const catalog=await (await fetch(base+'catalog',{headers})).json();
  assert.equal(catalog.device.id,id);
  assert.match(catalog.instructions,/切换仅影响新请求/);
  const result=await fetch(base+'call',{method:'POST',headers:{...headers,'X-Muse-Device':id},
    body:JSON.stringify({name:'task_status',arguments:{}})});
  assert.equal(result.status,200);
  assert.equal((await result.json()).execution.deviceId,id);
  for(const target of ['','wrong']){
    assert.equal((await fetch(base+'call',{method:'POST',headers:{...headers,'X-Muse-Device':target},body:'{}'})).status,409);
  }
  assert.notEqual((await fetch(base+'call',{method:'POST',headers:{...headers,'X-Muse-Device':id},body:'{}'})).status,409);
  assert.equal((await fetch(base+'peer-sync',{method:'POST',body:'bad'})).status,403);
  const b=create(folder(t),vault,()=>{},async(_,body)=>(await fetch(base+'peer-sync',{method:'POST',body})).text());
  b.configure({name:'B',peers:endpoint,code:a.code()});
  for(let n=0;n<50&&!b.view().last;n++)await new Promise(r=>setTimeout(r,50));
  assert.deepEqual(b.view().projects,projects);
  child.send({deviceState:{id,name:'A',automatic:true}});
  const proof={'X-Muse-Node':'test-node','X-Muse-Nonce':'b'.repeat(48),'Tailscale-User-Login':'me@example.org'};
  assert.equal((await fetch(base+'device-index')).status,403);
  for(const action of ['index','confirm']){
    const reply=await fetch(base+'device-'+action,{headers:proof});
    assert.deepEqual(await reply.json(),{action,node:'test-node',nonce:'b'.repeat(48)});
  }
  assert.equal((await fetch(base+'peer-sync',{method:'POST',body:'bad'})).status,404);
  child.send({deviceState:null});
  await new Promise(r=>setTimeout(r,100));
  assert.equal((await fetch(base+'workspace',{headers})).status,404);
  assert.equal((await fetch(base+'peer-sync',{method:'POST',body:'bad'})).status,404);
});

test('project binding requires local picker and does not import remote grants',async t=>{
  const dir=folder(t);
  const electron=require.resolve('electron');
  require.cache[electron]={loaded:true,exports:{app:{getPath:()=>dir}}};
  t.after(()=>{delete require.cache[electron]});
  const devices={publish(){},view:()=>({projects:[project]})};
  let picked;
  const store=require('./projects.cjs')({test:true,devices,stop:async()=>{},
    send:(kind,v)=>{if(kind==='picked')picked=v}});
  t.after(()=>store.dispose());
  const value={create:true,name:project.name,join:project.key,folders:project.folders};
  await assert.rejects(store.change('saveProject',value));
  await store.change('pickFolders');
  await store.change('saveProject',{...value,folders:picked});
  assert.equal(store.current().key,project.key);
  assert.deepEqual(store.current().folders,picked);
  assert.equal(store.current().mode,'ask');
  assert.deepEqual(store.current().grants,{});
  store.applyNames([{key:project.key,name:'Renamed'}]);
  assert.equal(store.current().name,'Renamed');
  await assert.rejects(store.change('saveProject',{...value,join:'p000000000000',folders:picked}));
});

const login='me@example.org';
function status(self,peers){
  return JSON.stringify({BackendState:'Running',CurrentTailnet:{MagicDNSSuffix:'demo.ts.net'},
    User:{42:{LoginName:login}},Self:self,Peer:Object.fromEntries(peers.map(p=>[p.ID,p]))});
}
function node(id,extra={}){
  return {ID:id,UserID:42,DNSName:id+'.demo.ts.net.',Online:true,...extra};
}
test('personal devices only, reject tags, shared nodes, other domains and missing login',()=>{
  const me=node('me');
  const net=network(status(me,[node('mine'),node('guest',{UserID:5}),node('shared',{AltSharerUserID:3}),
    node('server',{Tags:['tag:server']}),node('bad',{DNSName:'pc.other.ts.net.'}),me]));
  assert.deepEqual([...net.peers.keys()],['mine']);
  assert.equal(net.url,'https://me.demo.ts.net');
  assert.throws(()=>network(status(node('x',{Tags:['tag:server']}),[])));
  assert.throws(()=>network(status(node('x',{UserID:5}),[])));
  assert.throws(()=>network('{}'));
});
test('automatic and manual sync, cloud default, offline rename, account switch and restart',async t=>{
  const instances={},nodes=[node('a'),node('b'),node('guest',{UserID:77})];
  let offline=false,changed=false,skipProof=false,requests=0;
  const dirs=[folder(t),folder(t)];
  const make=i=>create(dirs[i],vault,()=>{},undefined,{
    scan:()=>network(status(nodes[i],nodes).replace(login,changed&&i===1?'new@example.org':login)),
    get:async(url,action,caller,nonce)=>{
      requests++;
      const id=new URL(url).hostname.split('.')[0];
      if(offline||id==='guest')throw Error('offline');
      if(skipProof)return {node:id,nonce,version:2,row:{id:'f'.repeat(32),name:'fake',seq:3,projects:[]}};
      return instances[id].serve({action,login,node:caller,nonce});
    }
  });
  const a=instances.a=make(0),b=instances.b=make(1);
  t.after(()=>Object.values(instances).forEach(x=>x.close()));
  a.publish([project]);b.publish([]);
  a.configure({name:'Old',peers:''});
  const id=a.view().id;
  await a.enable({name:'A'});
  await b.enable({name:'B'});
  await new Promise(setImmediate);
  assert.equal(a.view().id,id);assert.equal(b.view().cloud,true);
  assert(!JSON.parse(fs.readFileSync(path.join(dirs[0],'devices.json'))).secret);
  assert.equal(b.view().projects[0].name,project.name);
  assert.equal(b.view().synced[0],id);
  const address='https://a.demo.ts.net';
  assert.equal(b.view().addresses[id],address);
  await assert.rejects(b.manual('https://guest.demo.ts.net'));
  await assert.rejects(b.manual('https://b.demo.ts.net'));
  const peer=await b.manual(address);
  await assert.rejects(b.manual(peer.url,'wrong'));
  assert.equal((await b.manual(peer.url,peer.node)).id,id);
  b.publish([{...project,folders:['E:\\Music']}]);await a.run();
  assert.equal(a.view().projects[0].locations.length,2);
  const request={node:'a',login,action:'index',nonce:'1'.repeat(48)};
  await assert.rejects(b.serve(request));
  await assert.rejects(b.serve({...request,login:'stranger@example.org'}));
  await assert.rejects(b.serve({...request,node:'guest'}));
  skipProof=true;await a.run();assert.equal(a.view().devices.length,2);skipProof=false;
  offline=true;await a.run();assert.equal(a.view().projects[0].locations.length,2);
  b.rename('New laptop');assert.throws(()=>b.rename(''));
  offline=false;changed=true;
  const before=requests;await b.run();assert.equal(requests,before);
  await assert.rejects(b.serve(request));
  changed=false;b.close();const restored=instances.b=make(1);
  assert.equal(restored.view().name,'New laptop');
  restored.publish([]);restored.start();await new Promise(setImmediate);
  assert.equal(restored.view().synced[0],id);
  await a.run();assert.equal(a.view().projects[0].locations.length,1);
  restored.configure({disable:true,name:'New laptop'});
  assert.equal(restored.view().cloud,false);
  await assert.rejects(restored.serve(request));
});
