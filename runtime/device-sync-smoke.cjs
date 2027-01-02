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
        handler(req,{once(event,cb){this.finished=cb},setHeader(){},writeHead(status){this.status=status},
          end(data){this.finished?.();process.send({fixture:m.fixture,status:this.status,data})}});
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
  const receipts=[];
  child.on('message',m=>{if(m.pairReceipt)receipts.push(m.pairReceipt)});
  const nonce='b'.repeat(32);
  for(const target of ['wrong',id]){
    const r=await fetch(base+'catalog',{headers:{...headers,'X-Muse-Device':target,'X-Muse-Pair':nonce}});
    assert.equal(r.status,target===id?200:409);
  }
  assert.deepEqual(receipts,[{device:id,nonce}]);
  assert.match(catalog.instructions,/切换仅影响新请求/);
  const result=await fetch(base+'call',{method:'POST',headers:{...headers,'X-Muse-Device':id},
    body:JSON.stringify({name:project.key+'__task_status',arguments:{}})});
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
test('accept direct tailnet members, reject shared nodes, other domains and missing identity',()=>{
  const me=node('me');
  const net=network(status(me,[node('mine'),node('guest',{UserID:5}),node('shared',{AltSharerUserID:3}),
    node('server',{Tags:['tag:server']}),node('bad',{DNSName:'pc.other.ts.net.'}),me]));
  assert.deepEqual([...net.peers.keys()],['mine','server']);
  assert.equal(net.url,'https://me.demo.ts.net');
  const raw=JSON.parse(status(me,[node('next',{UserID:5})]));
  raw.User[5]={LoginName:'next@example.org'};
  assert.equal(network(JSON.stringify(raw)).peers.get('next').login,'next@example.org');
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

test('new members join a running tailnet without manual enrollment',async t=>{
  const hosts={},peers=[],users={42:login,53:'new@example.org'};
  t.after(()=>Object.values(hosts).forEach(h=>h.close()));
  async function join(id,uid){
    const me=node(id,{UserID:uid,...(uid===0?{Tags:['tag:server']}:{})});
    peers.push(me);
    const instance=hosts[id]=create(folder(t),vault,()=>{},undefined,{
      scan:()=>{
        const raw=JSON.parse(status(me,peers));
        raw.User[53]={LoginName:users[53]};
        return network(JSON.stringify(raw));
      },
      get:(url,action,caller,nonce)=>hosts[new URL(url).hostname.split('.')[0]].serve({
        action,node:caller,nonce,login:users[uid]
      })
    });
    await instance.start();
    await new Promise(setImmediate);
    return instance;
  }
  const first=await join('first',42);
  await join('second',53);
  await join('third',0);
  await first.run();
  assert.equal(first.view().devices.filter(d=>d.online).length,3);
  peers[1].Online=false;
  await first.run();
  assert.equal(first.view().devices.find(d=>d.id===hosts.second.view().id).online,false);
  peers[1].Online=true;
  await first.run();
  assert.equal(first.view().devices.filter(d=>d.online).length,3);
});

test('first launch auto-enrolls and keeps stale rows offline after disconnect',async t=>{
  let connected=true;
  const a=create(folder(t),vault,()=>{},undefined,{scan:()=>{
    if(!connected)throw Error('offline');
    return network(status(node('a'),[]));
  }});
  t.after(()=>a.close());
  await a.start();
  await new Promise(setImmediate);
  assert.equal(a.view().devices[0].online,true);
  connected=false;
  await a.run();
  assert.equal(a.view().devices[0].online,false);
  connected=true;
  await a.run();
  assert.equal(a.view().devices[0].online,true);
});

test('workspace: merge only default inboxes, browse and open original threads without local grants',async t=>{
  const dir=folder(t),remoteDir=folder(t);
  const electron=require.resolve('electron');
  require.cache[electron]={loaded:true,exports:{app:{getPath:()=>dir}}};
  t.after(()=>{delete require.cache[electron]});
  const a=create(remoteDir,vault,()=>{}),b=create(dir,vault,()=>{},async(_,packet)=>a.receive(packet));
  let last,opened='',stops=0;
  let matches=true;
  const store=require('./projects.cjs')({test:true,devices:b,web:{
    loadURL:async url=>{opened=url},getURL:()=>opened||'https://muse.ai/',
    executeJavaScriptInIsolatedWorld:async()=>{if(!matches)return false;opened='https://muse.ai/thread/22222222-1234-4123-a123-123456789abc';return true}
  },
    send:(kind,v)=>{if(kind==='model')last=v},stop:async()=>{stops++}});
  t.after(()=>{store.dispose();a.close();b.close()});
  const original=store.current(),localKey=original.key;
  const id='12345678-1234-4123-a123-123456789abc',connectorId='c0123456789abcdef';
  const linked={title:'Continue project',id:'local:'+connectorId,connectorId,receipt:{target:id,nonce:'private-nonce'}};
  const other={name:'Muse-Inbox',key:'pa01234567890',folders:['C:\\Users\\B\\AppData\\Roaming\\MuseConnectorReleaseDesktop\\Muse-Inbox'],threads:['Old favorite']};
  const ordinary={name:'Muse-Inbox',key:'pb01234567890',folders:['E:\\work\\Muse-Inbox']};
  const work={...project,threadLinks:[linked],threads:[linked.title]};
  const legacy={id:'local:c1111111111111111',connectorId:'c1111111111111111',title:'Legacy'};
  original.threadLinks=[legacy];
  a.publish([work,other,ordinary]);a.configure({name:'A',peers:''});
  store.sync();b.configure({name:'B',peers:endpoint,code:a.code()});
  await new Promise(setImmediate);store.present();
  matches=false;
  await store.change('openLink',{key:localKey,id:legacy.id});
  assert.equal(legacy.resolvedId,undefined);
  matches=true;
  await store.change('openLink',{key:localKey,id:legacy.id});
  assert.equal(legacy.resolvedId,'22222222-1234-4123-a123-123456789abc');
  await b.run();
  assert.ok(a.view().projects.find(x=>x.locations.length===2).chats.some(x=>x.id===legacy.resolvedId));
  assert.equal(last.projects.length,3);
  assert.equal(last.projects[0].locations.length,2);
  assert.equal(last.projects[0].sharedChats[0].title,'Old favorite');
  assert.equal(last.projects[0].key,localKey);
  assert.equal(last.projects.find(p=>p.key===ordinary.key).locations.length,1);
  assert(!JSON.stringify(b.view()).includes('private-nonce'));
  await store.change('select',project.key);
  const visible=last.projects[last.active];
  assert.equal(visible.key,project.key);
  assert.deepEqual(visible.folders,[]);
  assert.deepEqual(visible.grants,{});
  assert.equal(visible.sharedChats.length,1);
  assert.equal(visible.sharedChats[0].id,id);
  assert.equal(store.current(),original);
  assert.deepEqual(store.routes(),[original]);
  await store.change('openShared',{key:project.key,...visible.sharedChats[0]});
  assert.equal(opened,'https://muse.ai/thread/'+id);
  assert.equal(stops,0);
  await store.change('mode','all');
  assert.equal(original.mode,'smart');
  const restart=create(dir,vault,()=>{});
  assert.deepEqual(restart.view().projects,b.view().projects);restart.close();
  const extra={title:'More',id:'87654321-1234-4123-a123-123456789abc',connectorId:'cfedcba9876543210'};
  b.bookmark(project.key,extra);
  store.sync();await b.run();
  assert.equal(a.view().projects.find(x=>x.key===project.key).chats.length,2);
  b.bookmark(project.key,extra,true);await b.run();
  assert.equal(a.view().projects.find(x=>x.key===project.key).chats.length,1);
  a.publish([other,ordinary]);await b.run();store.present();
  assert.equal(last.projects[last.active].key,localKey);
  assert(!last.projects.some(x=>x.key===project.key));
  assert.equal(stops,0);
});
test('workspace: reject non-Muse IDs, and migrate the two old inbox path layouts',()=>{
  const {validate,index}=require('./device-sync.cjs');
  const rows=['D:\\dev\\Muse Connector\\Muse-Inbox','C:\\Users\\B\\AppData\\Roaming\\MuseConnectorReleaseDesktop\\Muse-Inbox'].map((root,i)=>({
    id:String(i).repeat(32),name:'PC'+i,seq:1,projects:[{name:'Muse-Inbox',key:'p'+String(i+1).repeat(12),folders:[root],stamp:1}]}));
  const all=index(validate(rows));
  assert.equal(all.length,1);
  assert.equal(all[0].locations.length,2);
  rows[0].projects[0].links=[{id:'https://example.org',title:'bad',connectorId:'c0123456789abcdef'}];
  assert.throws(()=>validate(rows));
});

test('sidebar selects a folderless project, displays its chat and dispatches open instead of create',()=>{
  const vm=require('node:vm'),nodes=new Map(),events=[];
  class Element{
    constructor(){this.dataset={};this.children=[];this.value='';this.style={};this.classList={remove(){},toggle(){},add(){}}}
    append(...items){this.children.push(...items)}
    replaceChildren(...items){this.children=items}
    querySelectorAll(){return []}
    querySelector(){return new Element()}
    closest(){return new Element()}
    contains(){return false}
    setAttribute(k,v){this[k]=v}
    addEventListener(){}
    cloneNode(){return new Element()}
    focus(){}
  }
  const get=id=>{if(!nodes.has(id))nodes.set(id,new Element());return nodes.get(id)};
  const document=Object.assign(new Element(),{getElementById:get,documentElement:new Element(),createElement:()=>new Element()});
  let update;
  const ipcRenderer={on:(name,fn)=>{if(name==='update')update=fn},send:(_,a,v)=>events.push([a,v])};
  const window={addEventListener:(name,fn)=>{if(name==='DOMContentLoaded')fn()}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'panel.cjs'),'utf8'),{
    require:()=>({ipcRenderer}),window,document,ResizeObserver:class{observe(){}},setTimeout,clearTimeout
  });
  const chat={title:'Old chat',deviceId:'1'.repeat(32),id:'12345678-1234-4123-a123-123456789abc'};
  const item={key:project.key,name:'Shared',root:'',threads:[],threadLinks:[],folders:[],enabled:[],servers:[],
    mode:'ask',folderless:true,locations:[{deviceId:chat.deviceId,folders:['D:\\code']}],sharedChats:[chat]};
  const model={catalog:[],active:0,available:[],projects:[{...item,folderless:false,name:'Local',key:'p000000000001',sharedChats:[]},item]};
  update(null,{kind:'model',data:model});
  update(null,{kind:'devices',data:{devices:[{id:chat.deviceId,name:'A'}],enabled:true,projects:[item]}});
  assert.equal(get('deviceList').children[1].children[2].textContent,'离线');
  update(null,{kind:'devices',data:{devices:[{id:chat.deviceId,name:'A',online:true}],enabled:true,busy:true,projects:[item]}});
  assert.equal(get('deviceList').children[1].children[2].textContent,'在线');
  assert.equal(get('manualAdd').hidden,false);
  assert.equal(get('deviceDisable').hidden,false);
  assert.equal(get('deviceRun').hidden,true);
  update(null,{kind:'devices',data:{devices:[],enabled:false,disabled:true,projects:[]}});
  assert.equal(get('deviceRun').hidden,false);
  assert.equal(get('deviceDisable').hidden,true);
  update(null,{kind:'devices',data:{devices:[{id:chat.deviceId,name:'A',online:true}],enabled:true,projects:[item]}});
  events.length=0;
  const button=get('projects').children[1];
  assert.equal(button.children[1].textContent,'Shared');
  assert.equal(button.children[2].textContent,'1 个目录');
  button.onclick();
  assert.deepEqual(events[0],['switchProject',project.key]);
  update(null,{kind:'model',data:{...model,active:1}});
  assert.equal(get('projects').children[1]['aria-current'],'true');
  const link=get('pinned').children[0].children[0];
  assert.equal(link.textContent,chat.title);
  link.onclick();
  assert.equal(events[1][0],'openShared');
  assert.equal(events[1][1].id,chat.id);
  assert.equal(get('saveProject').hidden,true);
  assert.equal(get('otherFolders').children.length,1);
  assert.ok(!events.some(([a])=>a==='saveProject'||a==='library'));
});

test('Tem peers inherit verified links on folder join, refresh both ways and revoke without echoes',async t=>{
  let group;
  t.after(async()=>{await group?.close();x.dispose();y.dispose();a.close();b.close();delete require.cache[electron]});
  const left=folder(t),right=folder(t),electron=require.resolve('electron');
  require.cache[electron]={loaded:true,exports:{app:{getPath:()=>right}}};
  const a=create(left,vault,()=>{}),b=create(right,vault,()=>{},async(_,packet)=>a.receive(packet));
  const setup=require('./projects.cjs');
  let picked;
  const store=devices=>setup({test:true,devices,stop:async()=>{},send:(kind,v)=>{if(kind==='picked')picked=v}});
  const x=store(a),y=store(b);

  const links=Array.from({length:4},(_,i)=>({id:crypto.randomUUID(),title:'Chat '+i,connectorId:'c'+String(i).repeat(16)}));
  const tem=x.current();
  Object.assign(tem,{inbox:false,name:'Tem',root:left,folders:[left],threadLinks:links.slice(0,3)});
  const inbox=y.current();
  Object.assign(inbox,{root:right,folders:[right]});
  x.sync();a.configure({name:'A',peers:''});
  y.sync();b.configure({name:'B',peers:endpoint,code:a.code()});
  await new Promise(setImmediate);await b.run();
  assert.equal(y.routes().length,1);
  await y.change('pickFolders');
  await y.change('saveProject',{create:true,name:'Tem',join:tem.key,folders:picked});
  const joined=y.current();
  assert.equal(joined.mode,'ask');
  assert.deepEqual(y.config(joined).connectorIds,links.slice(0,3).map(t=>t.connectorId));
  await y.change('select',0);
  assert.equal(y.routes().length,2);
  const {residents}=await import('./residents.mjs');
  group=await residents(y.routes().map(p=>({...y.config(p),enabled:[],servers:[],customSkills:[]})),()=>{});

  const cat=(await group.route('GET','/v1/catalog'))[1];
  assert.equal(cat.projects.length,2);
  assert.ok(cat.tools.every(tool=>tool.name.startsWith('p')&&tool.name.includes('__')));
  const call=async link=>(await group.route('POST','/v1/call',[JSON.stringify({name:tem.key+'__task_status',arguments:{connector_id:link.connectorId}})]))[0];
  for(const link of links.slice(0,3))assert.equal(await call(link),200);
  joined.threadLinks=[links[3]];y.sync();await b.run();
  assert.ok(x.config(tem).connectorIds.includes(links[3].connectorId));
  tem.threadLinks.shift();x.sync();await b.run();
  group.bindings(y.routes().map(p=>y.bindings(p)));
  assert.equal(await call(links[0]),403);
  assert.equal(await call(links[1]),200);
  assert.deepEqual(joined.threadLinks,[links[3]]);
});
