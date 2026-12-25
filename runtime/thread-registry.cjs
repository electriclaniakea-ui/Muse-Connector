'use strict';

// Routing labels can be shared across chats. They are not credentials.
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
function pageId(raw){
  if(typeof raw!=='string'||!/^https:\/\/muse\.ai\/thread\/[a-f0-9-]{36}\/?(?:[?#].*)?$/i.test(raw))return null;
  try{
    const u=new URL(raw);
    if(u.origin!=='https://muse.ai'||u.username||u.password)return null;
    const id=/^\/thread\/([^/]+)\/?$/.exec(u.pathname)?.[1];
    return id&&uuid.test(id)?id.toLowerCase():null;
  }catch{return null}
}
function links(project){
  return (Array.isArray(project.threadLinks)?project.threadLinks:[])
    .filter(x=>typeof x?.id==='string'&&(uuid.test(x.id)||(/^local:c[a-f0-9]{16}$/.test(x.id)&&x.id==='local:'+x.connectorId))&&typeof x.title==='string');
}
function register(projects,project,title,id){
  if(!projects.includes(project)||typeof title!=='string'||!title.trim()||title.length>256||
     typeof id!=='string'||!uuid.test(id))throw Error('无法登记旁聊');
  id=id.toLowerCase();
  const previous=projects.flatMap(links).find(x=>x.id.toLowerCase()===id);
  const local=links(project).find(x=>x.id.startsWith('local:')&&x.title===title.trim());
  const connectorId=previous?.connectorId||local?.connectorId||makeId();
  const localId=local?.id;
  if(local)for(const p of projects)for(const item of links(p)){
    if(item.id===localId&&item.id.startsWith('local:'))Object.assign(item,{id,connectorId});
  }
  const prior=links(project).find(x=>x.id.toLowerCase()===id&&x.connectorId===connectorId);
  if(prior&&prior.title===title.trim())return connectorId;
  project.threadLinks=[...links(project).filter(x=>x.id.toLowerCase()!==id),{id,title:title.trim(),connectorId}];
  return connectorId;
}
function makeId(){return 'c'+require('node:crypto').randomBytes(8).toString('hex')}
function migrate(projects){
  const ids=new Map(),used=new Set();
  for(const p of projects)for(const item of links(p)){
    const key=item.id.toLowerCase();
    if(!ids.has(key)){
      let id=item.connectorId;
      if(!/^c[a-f0-9]{16}$/.test(id)||used.has(id))id=makeId();
      ids.set(key,id);used.add(id);
    }
    item.connectorId=ids.get(key);
  }
}
// Explicit one-time import only. Unlinked bookmarks must not reappear at startup.
function importTitles(projects){
  migrate(projects);
  const titles=new Map(),keys=new Set();
  for(const project of projects){
    if(!project.key)project.key='p'+require('node:crypto').randomBytes(6).toString('hex');
    if(!/^p[a-f0-9]{12}$/.test(project.key)||keys.has(project.key))throw Error('Invalid project key');
    keys.add(project.key);
    for(const t of links(project)){
      if(titles.has(t.title)&&titles.get(t.title).id!==t.id)throw Error('Ambiguous title');
      titles.set(t.title,t);
    }
  }
  for(const p of projects){
    const items=links(p);
    if(items.length!==(p.threadLinks||[]).length)throw Error('Invalid existing links');
    for(const title of p.threads||[]){
      if(typeof title!=='string'||!title.trim())throw Error('Invalid title');
      if(!titles.has(title)){
        const connectorId=makeId();
        titles.set(title,{title,connectorId,id:'local:'+connectorId});
      }
      const t=titles.get(title);
      if(!items.some(x=>x.id===t.id))items.push({...t});
    }
    p.threadLinks=items;
  }
}
function addChoice(projects,p,title,reuse){
  if(!projects.includes(p)||typeof title!=='string'||!title.trim()||title.length>256)throw Error('invalid title');
  const matches=projects.flatMap(links).filter(t=>t.title===title);
  const previous=matches.find(t=>t.connectorId===reuse);
  if(reuse&&!previous||!reuse&&matches.length)throw Error('stale choice');
  const connectorId=previous?.connectorId||makeId();
  if(links(p).some(t=>t.connectorId===connectorId))throw Error('duplicate');
  const link={title,connectorId,id:previous?.id||'local:'+connectorId};
  p.threadLinks=[...links(p),link];
  return link;
}
module.exports={pageId,links,register,migrate,importTitles,addChoice};
