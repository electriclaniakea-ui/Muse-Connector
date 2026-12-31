'use strict';
const crypto=require('node:crypto');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const limit=1024*1024;
const idPattern=/^[a-f0-9]{32}$/;
function check(ok){if(!ok)throw Error('设备配置或配对数据无效')}
const label=(s,n=60)=>typeof s==='string'&&s.trim()===s&&s.length>0&&s.length<=n&&!/[\x00-\x1f\x7f]/.test(s);
function origin(s){
  const url=new URL(s);
  check(/^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.ts\.net\/?$/i.test(s)&&url.origin===s.toLowerCase().replace(/\/$/,''));
  return url.origin;
}
// Each writer replaces only its own directory list. Retain empty lists to
// propagate removals. A name has its own Lamport stamp so folder changes
// cannot accidentally undo an offline rename.
const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const inboxKey='p000000000000';
function inbox(p){
  return p.inbox===true||p.name==='Muse-Inbox'&&
    /[\\/](?:MuseConnector(?:Release)?Desktop|Muse Connector)[\\/]Muse-Inbox[\\/]?$/i.test(p.folders[0]||'');
}
// Never replicate approval records, receipt nonces, credentials or conversation bodies.
function chatList(items=[]){
  check(Array.isArray(items)&&items.length<=1024);
  return items.map(({title,id,connectorId})=>{
    check(label(title,256));
    if(connectorId===undefined){
      if(id===undefined)return {title};
      check(typeof id==='string'&&uuid.test(id));
      return {title,id:id.toLowerCase()};
    }
    check(typeof connectorId==='string'&&/^c[a-f0-9]{16}$/.test(connectorId));
    check(typeof id==='string'&&(uuid.test(id)||id==='local:'+connectorId));
    return {title,id:id.toLowerCase(),connectorId};
  });
}
function chats(project){
  const links=(project.threadLinks||[]).map(({id,title,connectorId,receipt,resolvedId})=>({
    title,id:id.startsWith('local:')&&uuid.test(receipt?.target||resolvedId)?(receipt?.target||resolvedId):id,connectorId
  }));
  for(const t of project.bookmarks||[])if(!links.some(l=>l.id===t.id))links.push({id:t.id,title:t.title});
  for(const title of project.threads||[])if(!links.some(t=>t.title===title))links.push({title});
  return chatList(links);
}
function validate(rows){
  check(Array.isArray(rows)&&rows.length<=64&&Buffer.byteLength(JSON.stringify(rows))<=limit);
  const ids=new Set();
  return rows.map(({id,name,seq,projects})=>{
    check(typeof id==='string'&&idPattern.test(id)&&!ids.has(id)&&label(name,40)&&Number.isSafeInteger(seq)&&seq>0&&seq<1e12);
    ids.add(id);
    const keys=new Set();
    check(Array.isArray(projects)&&projects.length<=1024);
    return {id,name,seq,projects:projects.map(({key,name,stamp,folders,inbox,links})=>{
      check(typeof key==='string'&&/^p[a-f0-9]{12}$/.test(key)&&!keys.has(key)&&label(name)&&Number.isSafeInteger(stamp)&&stamp>0&&stamp<1e12);
      keys.add(key);
      check(Array.isArray(folders)&&folders.length<=10&&folders.every(f=>label(f,4096)&&path.win32.isAbsolute(f)));
      const clean=chatList(links);
      return {key,name,stamp,folders,...(inbox===true?{inbox:true}:{}),...(clean.length?{links:clean}:{})};
    })};
  });
}
function index(rows){
  const byKey=new Map();
  const aliases=new Set(rows.flatMap(r=>r.projects.filter(inbox).map(p=>p.key)));
  for(const row of [...rows].sort((a,b)=>a.id.localeCompare(b.id))){
    for(const p of row.projects){
      const key=aliases.has(p.key)?inboxKey:p.key;
      const item=byKey.get(key)||{key,stamp:0,locations:[],chats:[]};
      if(p.stamp>=item.stamp)Object.assign(item,{name:p.name,stamp:p.stamp});
      if(p.folders.length)item.locations.push({deviceId:row.id,projectKey:p.key,folders:p.folders});
      for(const link of p.links||[])item.chats.push({...link,deviceId:row.id,projectKey:p.key});
      byKey.set(key,item);
    }
  }
  return [...byKey.values()].filter(p=>p.locations.length);
}
function seal(key,aad,rows){
  const iv=crypto.randomBytes(12);
  const c=crypto.createCipheriv('aes-256-gcm',key,iv);
  c.setAAD(Buffer.from(aad));
  return Buffer.concat([iv,c.update(JSON.stringify(rows),'utf8'),c.final(),c.getAuthTag()]).toString('base64');
}
function open(key,aad,data){
  check(typeof data==='string'&&data.length<=limit*1.5);
  const b=Buffer.from(data,'base64');
  const c=crypto.createDecipheriv('aes-256-gcm',key,b.subarray(0,12));
  c.setAAD(Buffer.from(aad));c.setAuthTag(b.subarray(-16));
  return validate(JSON.parse(Buffer.concat([c.update(b.subarray(12,-16)),c.final()]).toString()));
}
async function post(url,packet){
  const res=await fetch(origin(url)+'/v1/peer-sync',{method:'POST',body:packet,redirect:'error',signal:AbortSignal.timeout(8000)});
  if(!res.ok){await res.body?.cancel();throw Error('offline')}
  let data='';
  for await(const chunk of res.body){data+=Buffer.from(chunk).toString('ascii');check(data.length<=limit*1.5)}
  return data;
}
// Trust direct members of this tailnet. Never import a shared external node.
// Do not use JS floating point to compare large Tailscale numeric IDs.
function network(raw){
  const ts=JSON.parse(raw,(k,v,ctx)=>k==='UserID'&&typeof v==='number'?(ctx?.source||String(v)):v);
  const tagged=p=>Array.isArray(p?.Tags)&&p.Tags.some(t=>typeof t==='string'&&t.startsWith('tag:'));
  const self=ts.Self,uid=String(self?.UserID),login=tagged(self)?null:ts.User?.[uid]?.LoginName;
  const suffix=ts.CurrentTailnet?.MagicDNSSuffix?.toLowerCase().replace(/\.$/,'');
  check(ts.BackendState==='Running'&&self?.Online!==false&&/^[a-z0-9-]+\.ts\.net$/.test(suffix)&&
    (tagged(self)||(/^[1-9]\d*$/.test(uid)&&label(login,254)&&/^[\x21-\x7e]+$/.test(login))));
  function node(p){
    check(p&&!p.AltSharerUserID&&
      typeof p.ID==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(p.ID));
    const dns=p.DNSName.toLowerCase().replace(/\.$/,'');
    check(dns.endsWith('.'+suffix));
    const member=tagged(p)?null:ts.User?.[String(p.UserID)]?.LoginName;
    check(tagged(p)||label(member,254));
    return {login:member,node:p.ID,url:origin('https://'+dns),online:p.Online===true};
  }
  const me=node(self),peers=new Map();
  for(const p of Object.values(ts.Peer||{})){
    try{
      const other=node(p);
      if(other.node!==me.node&&other.url!==me.url)peers.set(other.node,other);
    }catch{/* External share or missing tailnet identity. */}
  }
  return {...me,login,scope:[suffix,uid,login].join('|'),peers};
}
async function discover(){
  const exe=path.join(process.env.ProgramFiles,'Tailscale','tailscale.exe');
  const {stdout}=await require('node:util').promisify(require('node:child_process').execFile)(
    exe,['status','--json'],{windowsHide:true,timeout:5000,maxBuffer:4194304});
  return network(stdout);
}
async function pull(url,action,node,nonce){
  const res=await fetch(origin(url)+'/v1/device-'+action,{
    headers:{'X-Muse-Node':node,'X-Muse-Nonce':nonce},redirect:'error',signal:AbortSignal.timeout(10000)});
  if(!res.ok||!res.headers.get('content-type')?.startsWith('application/json')){
    await res.body?.cancel();throw Error('offline');
  }
  const chunks=[];let size=0;
  for await(const chunk of res.body){
    size+=chunk.length;check(size<=limit+16384);chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
function create(dir,vault,notify,request=post,{scan=discover,get=pull}={}){
  const file=path.join(dir,'devices.json');
  let state=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{
    id:crypto.randomBytes(16).toString('hex'),name:os.hostname().slice(0,40)||'PC',peers:[],rows:[]};
  let key,interval,debounce,busy=false,status='尚未启用自动发现',local=[],last='',closed=false;
  function save(next){
    fs.writeFileSync(file+'.tmp',JSON.stringify(next),{mode:0o600});
    fs.renameSync(file+'.tmp',file);state=next;
  }
  if(state.secret){
    try{key=Buffer.from(vault.decryptString(Buffer.from(state.secret,'base64')),'hex');check(key.length===32);status='等待同步'}
    catch{key=null;status='无法解锁配对密钥，请重新配对'}
  }
  state.rows=validate(state.rows);
  const pending=new Map();
  let localOnline=false,initializing=false;
  let epoch=0,successful=new Set(),inflight;
  if(state.scope)status='正在检测 Tailscale';
  async function inspect(){
    if(!inflight)inflight=Promise.resolve().then(scan).finally(()=>{inflight=null});
    return inflight;
  }
  function active(net,generation){
    check(!closed&&generation===epoch&&state.scope===net.scope&&state.node===net.node);
  }
  // A matching Serve user header alone can be imitated by a local process.
  // Ask the caller's own HTTPS gateway to confirm a live, single-use pull.
  async function serve({action,node,nonce,login}){
    check(!closed&&state.scope&&typeof nonce==='string'&&/^[a-f0-9]{48}$/.test(nonce));
    const generation=epoch,net=await inspect();
    active(net,generation);
    const peer=net.peers.get(node);
    // Tagged nodes have no Serve user header. Both paths still require
    // the live nonce from the peer's own tailnet HTTPS endpoint.
    check(peer&&(peer.login===null?!login:login===peer.login));
    if(action==='confirm'){
      check(pending.get(nonce)===node);
      pending.delete(nonce);
      return {version:2,node:net.node,nonce};
    }
    check(action==='index');
    const ack=await get(peer.url,'confirm',net.node,nonce);
    active(net,generation);
    check(ack?.version===2&&ack.node===node&&ack.nonce===nonce);
    const row=state.rows.find(r=>r.id===state.id);
    check(row);
    return {version:2,node:net.node,nonce,row};
  }
  async function syncOne(net,peer,generation){
    active(net,generation);
    const nonce=crypto.randomBytes(24).toString('hex');
    pending.set(nonce,peer.node);
    try{
      const data=await get(peer.url,'index',net.node,nonce);
      active(net,generation);
      check(!pending.has(nonce)&&data?.version===2&&data.node===peer.node&&data.nonce===nonce);
      const [row]=validate([data.row]);
      check(row.id!==state.id);
      const owner=state.owners?.[row.id];
      check(!owner||owner===peer.node);
      const latest=await inspect();
      active(latest,generation);
      check(latest.peers.get(peer.node)?.url===peer.url);
      merge([row],peer.node,peer.url);
      return row.id;
    }finally{pending.delete(nonce)}
  }
  async function manual(address,expectedNode){
    const generation=epoch;
    const url=origin(address);
    const net=await inspect();
    active(net,generation);
    const peer=[...net.peers.values()].find(p=>p.url===url);
    check(peer&&(!expectedNode||expectedNode===peer.node));
    if(!expectedNode)return {url,node:peer.node};
    const id=await syncOne(net,peer,generation);
    successful.add(id);notify();
    return {id,name:state.rows.find(r=>r.id===id).name};
  }
  function rename(name){
    check(label(name,40)&&!closed);
    if(name===state.name)return;
    save({...state,name});publish(local);notify();
  }
  async function automatic(generation){
    let net;
    try{net=await inspect()}catch{
      if(epoch===generation)localOnline=false;
      if(epoch===generation)status='无法确认个人设备身份，请检查 Tailscale 登录和连接状态。';
      return;
    }
    if(generation!==epoch||closed)return;
    if(net.scope!==state.scope){
      localOnline=false;
      status='Tailscale 账号或网络已变更，已暂停。';return;
    }
    localOnline=true;
    if(state.node!==net.node||state.addresses?.[state.id]!==net.url){
      pending.clear();
      save({...state,node:net.node,addresses:{...state.addresses,[state.id]:net.url}});
    }
    const todo=[...net.peers.values()].filter(p=>p.online);
    const successes=new Set();
    const count=todo.length;
    const work=async()=>{
      while(todo.length&&!closed&&generation===epoch){
        try{successes.add(await syncOne(net,todo.shift(),generation))}
        catch{/* Other Tailscale devices need not run Connector. */}
      }
    };
    await Promise.all(Array.from({length:Math.min(4,count)},work));
    if(generation!==epoch||closed)return;
    successful=successes;
    status=successes.size?'本轮已同步 '+successes.size+' 台设备':count?
      '未连接到其他 Connector，请检查双方是否启用自动发现、工具连接和 HTTPS 转发。':
      '未发现同一账号下的其他在线设备，稍后自动重试。';
  }
  function view(){
    return {id:state.id,name:state.name,disabled:!!state.disabled,legacy:!!state.secret,enabled:!!(state.scope||key),cloud:!!(state.scope||key),status,last,busy,addresses:state.addresses||{},
      synced:[...successful],
      devices:state.rows.map(({id,name,seq})=>({id,name,seq,online:id===state.id?localOnline:successful.has(id)})),projects:index(state.rows)};
  }
  function publish(projects){
    local=projects;
    if(!key&&!state.scope)return;
    const old=state.rows.find(r=>r.id===state.id);
    const prior=new Map(old?.projects.map(p=>[p.key,p]));
    const all=new Map(index(state.rows).map(p=>[p.key,p]));
    for(const [k,p] of prior)if(p.folders.length&&!projects.some(x=>x.key===k))prior.set(k,{key:k,name:p.name,stamp:p.stamp,folders:[],...(p.inbox?{inbox:true}:{})});
    for(const project of projects){
      const {key:k,name,folders}=project;
      const before=prior.get(k),isInbox=inbox(project)||before?.inbox;
      const global=all.get(isInbox?inboxKey:k);
      const links=chats(project);
      const stamp=before?.name===name?before.stamp:global?.name===name?global.stamp:(global?.stamp||before?.stamp||0)+1;
      prior.set(k,{key:k,name,stamp,folders:[...folders],...(isInbox?{inbox:true}:{}),...(links.length?{links}:{})});
    }
    const row={id:state.id,name:state.name,seq:(old?.seq||state.counter||0)+1,projects:[...prior.values()]};
    if(old&&old.name===row.name&&JSON.stringify(old.projects)===JSON.stringify(row.projects))return;
    save({...state,rows:validate([...state.rows.filter(r=>r.id!==state.id),row])});
    notify();
    clearTimeout(debounce);
    if(interval&&!closed){debounce=setTimeout(run,1500);debounce.unref()}
  }
  // A folderless client can contribute bookmarks, never a tool binding.
  function bookmark(k,link,remove=false){
    const item=index(state.rows).find(p=>p.key===k);
    check(item&&!item.locations.some(l=>l.deviceId===state.id));
    const row=state.rows.find(r=>r.id===state.id);
    check(row);
    const prior=row.projects.find(p=>p.key===k);
    const links=(prior?.links||[]).filter(x=>x.id!==link.id||x.title!==link.title);
    if(!remove)links.push(...chatList([{id:link.id,title:link.title}]));
    const next={key:k,name:item.name,stamp:item.stamp,folders:[],links};
    const updated={...row,seq:row.seq+1,projects:[...row.projects.filter(p=>p.key!==k),next]};
    save({...state,rows:validate([...state.rows.filter(r=>r.id!==state.id),updated])});
    notify(true);
    if(interval){clearTimeout(debounce);debounce=setTimeout(run,1500);debounce.unref()}
  }
  function merge(incoming,node,url){
    const rows=new Map(state.rows.map(r=>[r.id,r]));
    let changed=false;
    for(const r of incoming){
      const prior=rows.get(r.id);
      if(r.id===state.id)continue;
      if(!prior||prior.seq<r.seq){rows.set(r.id,r);changed=true}
    }
    const owners=node?{...state.owners,[incoming[0].id]:node}:state.owners;
    const addresses=url?{...state.addresses,[incoming[0].id]:url}:state.addresses;
    if(changed||(node&&(!state.owners?.[incoming[0].id]||state.addresses?.[incoming[0].id]!==url)))
      save({...state,owners,addresses,rows:validate([...rows.values()])});
    last=new Date().toLocaleString();notify(changed);
  }
  function receive(packet){
    check(key&&!closed);
    const nonce=packet.slice(0,32);
    check(idPattern.test(nonce));
    merge(open(key,'request:'+nonce,packet.slice(32)));
    return seal(key,'response:'+nonce,state.rows);
  }
  async function run(){
    if((!key&&!state.scope)||closed)return;
    if(busy){clearTimeout(debounce);debounce=setTimeout(run,2000);debounce.unref();return}
    busy=true;notify();
    const current=key,peers=state.peers;
    let ok=0;
    try{
      if(state.scope){
        try{await automatic(epoch)}catch{localOnline=false;status='同步未完成，请检查本机数据目录。'}
        if(!localOnline)successful.clear();
        return;
      }
      for(const url of peers){
        if(closed||key!==current)return;
        const nonce=crypto.randomBytes(16).toString('hex');
        try{
          const response=await request(url,nonce+seal(current,'request:'+nonce,state.rows));
          if(closed||key!==current)return;
          merge(open(current,'response:'+nonce,response));ok++;
        }catch{/* Keep offline copies. Never expose network errors or secrets. */}
      }
      if(current===key)status=peers.length?'同步成功 '+ok+' / '+peers.length+(ok<peers.length?'，未连接设备将重试':''):'等待其他设备连接';
    }finally{busy=false;if(!closed)notify()}
  }
  async function enable({name}){
    check(label(name,40));
    const generation=epoch,net=await inspect();
    check(generation===epoch&&!closed);
    if(state.scope)active(net,generation);
    const next={id:state.id,name,cloud:true,addresses:{...state.addresses,[state.id]:net.url},scope:net.scope,node:net.node,login:net.login,
      rows:state.rows,owners:state.owners||{},counter:state.counter||0};
    save(next);epoch++;pending.clear();key=null;status='正在查找其他设备…';
    publish(local);clearTimeout(debounce);notify();void run();
  }
  function configure({name,peers,code,cloud,disable}){
    check(label(name,40));
    if(disable){
      clearTimeout(debounce);epoch++;pending.clear();successful.clear();
      localOnline=false;
      save({disabled:true,id:state.id,name,peers:[],rows:[],counter:state.rows.find(r=>r.id===state.id)?.seq||state.counter||0});key=null;last='';status='已关闭';notify();return;
    }
    const urls=[...new Set(peers.trim().split(/\s+/).filter(Boolean).map(origin))];
    check(urls.length<=12);
    if(!vault.isEncryptionAvailable())throw Error('系统安全存储不可用');
    const secret=code||key?.toString('hex')||crypto.randomBytes(32).toString('hex');
    check(/^[0-9a-f]{64}$/.test(secret));
    const changed=secret!==key?.toString('hex');
    check(!changed||!state.secret);
    save({...state,name,peers:urls,cloud:cloud===true,secret:vault.encryptString(secret).toString('base64')});
    key=Buffer.from(secret,'hex');publish(local);clearTimeout(debounce);notify();void run();
  }
  async function tick(){
    if(closed||initializing||busy||state.disabled)return;
    if(state.scope)return run();
    initializing=true;
    try{
      await enable({name:state.name});
    }catch{
      if(key&&!closed)await run();
    }finally{initializing=false}
  }
  return {publish,bookmark,view,receive,serve,enable,manual,rename,run,configure,code:()=>key?.toString('hex'),
    start(){if(interval)return;interval=setInterval(tick,20000);interval.unref();return tick()},
    close(){closed=true;epoch++;pending.clear();clearInterval(interval);clearTimeout(debounce)}};
}
module.exports={create,index,validate,origin,network};
