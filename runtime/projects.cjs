const {app,dialog,shell}=require('electron');
const fs=require('node:fs'),path=require('node:path');
module.exports=function setup({test,send,win,web,stop,onSkillChange}){
 const {normalize,update}=require('./project-model/index.cjs');
 const {normalizeUrl}=require('./connection-settings/index.cjs');
 const picked=new Set();
 const library=require('./library.cjs');
 const {bundle}=require('./skill-bundle/index.mjs');
 const scanSkills=()=>library.scan().filter(s=>s.name!=='sales-check').map(({body,root,...meta})=>{
   try{return {...meta,root,resources:bundle(root).list()}}
   catch{return {...meta,root,resources:null}}
 });
 let defaults=scanSkills(),available=defaults.map(({root,...item})=>item);
 const options={manual:require('./guide.cjs').manual,demo:{id:'demo',type:'stdio',command:path.join(process.env.ProgramFiles,'nodejs','node.exe'),args:[path.join(__dirname,'mcp-demo.mjs')]},available};
 const file=path.join(app.getPath('userData'),'projects.json');
 const make=root=>({root,grants:{},mode:'smart',threads:[],enabled:available.filter(s=>s.source==='内置'&&s.name!=='sales-check').map(s=>s.name)});
 let model={active:0,projects:[make(path.join(__dirname,'../Muse-Inbox'))]};
 const modes=['all','smart','ask','read'];
 if(!test&&fs.existsSync(file))model=JSON.parse(fs.readFileSync(file,'utf8'));
 model=require('./catalog-migration/index.cjs').migrate(model);
 model.projects=model.projects.map(normalize);
 if(!model.projects[model.active])model.active=model.projects.length?0:-1;
 const servers=p=>model.catalog.map(server=>({...server,allowed:p&&Object.hasOwn(p.grants,server.config.id)?p.grants[server.config.id]:[]}));
 for(const p of model.projects){
   if(!modes.includes(p.mode))p.mode='smart';
   p.enabled=p.enabled.filter(k=>!Object.hasOwn(library.tools,k)&&k!=='sales-check');
 }
 const current=()=>model.projects[model.active];
 const sources=require('./skill-source-manager.cjs').manager(model,onSkillChange||(()=>{}));
 async function updateSources(action='refreshSkills',id,folders){
   await sources.update(action,id,folders);
   if(action==='refreshSkills')defaults=scanSkills();
   Object.assign(options,sources.combine(defaults));
   available=options.available;
 }
 const persist=()=>{
   if(!test){
     fs.writeFileSync(file+'.tmp',JSON.stringify(model));
     fs.renameSync(file+'.tmp',file);
   }
 };
 let timer;
 const record=({t,status,reason,ms,path:route})=>{
   const p=current();
   p.events=[{t,status,ms,reason:String(reason||'').slice(0,100),path:String(route||'').split('?')[0].slice(0,100)},...(p.events||[])].slice(0,100);
   if(!timer)timer=setTimeout(()=>{timer=null;persist()},750);
 };
 const sync=()=>{
   persist();
   send('model',{...model,...options,projects:model.projects.map(p=>({...p,servers:servers(p)}))});
 };
 async function threads(title){
   if(new URL(web.getURL()).origin!=='https://muse.ai')return [];
   const code='('+function(target){
     function list(){
       const anchor=document.querySelector('button[aria-label="New side chat"],button[aria-label*="旁聊"][aria-label^="新"],button[aria-label*="侧对话"][aria-label^="新"]');
       const heading=Array.from(document.querySelectorAll('section h3,section h2')).find(h=>/^(Side chats|旁聊|侧对话)/i.test(h.textContent.trim()));
       const section=anchor?.closest('section')||heading?.closest('section');
       const items=Array.from(section?.querySelectorAll('div[role="button"],button')||[])
         .map(el=>({el,name:el.querySelector('p')?.textContent.trim()})).filter(x=>x.name);
       return {heading,items};
     }
     return (async()=>{
       let {heading,items}=list();
       if(!items.length){
         const collapsed=heading?.querySelector('button[aria-expanded="false"]')||heading?.closest('button[aria-expanded="false"]');
         if(collapsed)collapsed.click();
         else document.querySelector('button[aria-label="动态"][aria-pressed="false"],button[aria-label="Activity"][aria-pressed="false"]')?.click();
         for(let i=0;i<12&&!items.length;i++){
           await new Promise(r=>setTimeout(r,250));
           items=list().items;
         }
       }
       if(!target)return items.map(x=>x.name);
       const found=items.filter(x=>x.name===target);
       if(found.length!==1)return false;
       found[0].el.click();return true;
     })();
   }.toString()+')('+JSON.stringify(title??null)+')';
   let timer;
   try{
     return await Promise.race([web.executeJavaScriptInIsolatedWorld(1001,[{code}]),
       new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Timeout')),6500)})]);
   }finally{clearTimeout(timer)}
 }
 async function change(action,value){
   const p=current();
   if(action==='openSkillSource'){if(!test&&await shell.openPath(sources.folder(value)))throw Error('无法打开来源目录');return}
   if(require('./skill-source-manager.cjs').actions.includes(action)){
     let folders=[]
     if(action==='addSkillSources'){
       const result=test?{filePaths:[p.root]}:await dialog.showOpenDialog(win,{title:'选择技能或技能集合目录',properties:['openDirectory','multiSelections']})
       if(result.canceled)return
       folders=result.filePaths
     }
     await updateSources(action,value,folders)
     sync()
     if(action!=='autoSkillSource')send('notice','技能来源已更新。请在项目中勾选需要的技能。')
     return
   }
   if(!p&&!['saveProject','pickFolders','saveConnection','mcpSave','mcpDelete'].includes(action))return;
   if(action==='folder'){await shell.openPath(p.root);return}
   if(action==='scan'){
     const names=await threads();send('threads',names);
     if(!names.length)send('threadNotice','未读取到旁聊。请确认已登录，并在右侧展开「动态 → 旁聊」后重试。');
     return;
   }
   if(action==='openThread'&&p.threads.includes(value)){
     if(await threads(value)!==true)send('threadNotice','找不到唯一同名旁聊，请展开右侧列表并核对标题。');
     return;
   }
   if(action==='manual' && typeof value==='string' && value.trim() && value.length<=256){
     if(!p.threads.includes(value))p.threads.push(value);
     send('threadNotice','已按标题收藏，打开时需匹配官网旁聊。');
   }
   if(action==='pin'){
     if((await threads()).filter(n=>n===value).length!==1)return send('threadNotice','标题重复或已变更，请先重命名。');
     if(!p.threads.includes(value))p.threads.push(value);
     send('threadNotice','已关联到本项目。');
   }
   if(action==='unpin')p.threads=p.threads.filter(n=>n!==value);
   if(action==='pickFolders'){
     const result=test?{filePaths:[p.root]}:await dialog.showOpenDialog(win,{title:'选择项目文件夹（最多 10 个）',properties:['openDirectory','multiSelections']});
     if(result.canceled)return;
     const chosen=result.filePaths.map(file=>fs.realpathSync(file));
     chosen.forEach(root=>picked.add(root));send('picked',chosen);return;
   }
   if(action==='saveProject'){
     const {create,name,folders}=value;
     if(!create&&value.active!==undefined&&value.active!==model.active)throw Error('项目已切换，未修改其他项目。');
     if(!Array.isArray(folders)||folders.some(root=>!picked.has(root)&&(create||!p.folders.includes(root))))throw Error('请从文件夹选择器添加目录');
     const next=update(create?make(folders[0]):p,name,folders);
     if(model.projects.some(x=>(create||x!==p)&&x.name.toLowerCase()===next.name.toLowerCase()))throw Error('项目名称已存在');
     const changed=create||JSON.stringify(p.folders)!==JSON.stringify(next.folders);
     if(changed)await stop();
     if(create)model.active=model.projects.push(next)-1;
     else {
       if(next.root!==p.root)p.grants={};
       Object.assign(p,{name:next.name,root:next.root,folders:next.folders});
     }
     picked.clear();sync();send('projectSaved',{create,changed});return;
   }
   if(action==='saveConnection'){
     model.endpoint=normalizeUrl(value.endpoint);
     model.autoConnect=!!value.autoConnect;
     sync();send('notice','连接偏好已保存。');return;
   }
   if(['mcpSave','mcpDelete','mcpTool','mcpEnable','mcpDisable'].includes(action)){
     const list=model.catalog;
     if(action==='mcpSave'||action==='mcpDelete'){
       const saving=action==='mcpSave';
       const raw=saving?JSON.parse(value):value;
       const existing=list.find(s=>s.config.id===raw.id);
       if(!existing&&!saving)return;
       if(!existing&&list.length>=64)throw Error('limit');
       let next;
       if(saving){
         if(!p&&raw.args?.includes('{project}'))throw Error('missing project');
         send('notice','正在测试全局配置…');
         const {discover}=await import('./mcp.mjs');
         const {config,tools}=await discover(raw,p?.root);
         next={config,tools};
       }
       if(existing){
         if(p&&Object.hasOwn(p.grants,raw.id)&&p.grants[raw.id].length)await stop();
         for(const item of model.projects)delete item.grants[raw.id];
       }
       model.catalog=list.filter(s=>s!==existing);
       if(next)model.catalog.push(next);
       send('notice',saving?'全局配置已保存。请在项目的 MCP 页授权。':'已移除全局配置及其项目授权。');
     }else{
       const server=servers(p).find(s=>s.config.id===value.id);
       if(!server)throw Error('missing');
       await stop();
       const allowed=server.allowed;
       if(action==='mcpEnable')p.grants[value.id]=server.tools.map(t=>t.name);
       if(action==='mcpDisable')delete p.grants[value.id];
       if(action==='mcpTool'&&server.tools.some(t=>t.name===value.tool))
         p.grants[value.id]=allowed.includes(value.tool)?allowed.filter(n=>n!==value.tool):[...allowed,value.tool];
       send('notice','已更新本项目的 MCP 授权。');
     }
   }
   if(['select','remove','setting','mode'].includes(action)){
     if(action!=='setting')await stop();
     if(action==='select'&&model.projects[value])model.active=value;
     if(action==='remove'&&value===model.active){
       model.projects.splice(model.active,1);
       model.active=Math.min(model.active,model.projects.length-1);
       picked.clear();sync();send('notice','项目记录已删除，磁盘文件未改动。');return;
     }
     if(action==='mode'&&modes.includes(value))p.mode=value;
     if(action==='setting'&&available.some(s=>s.name===value))
       p.enabled=p.enabled.includes(value)?p.enabled.filter(x=>x!==value):[...p.enabled,value];
     send('notice','已更新项目设置。所有 Muse 对话共用当前项目授权。');
   }
   sync();
 }
 async function installLocal(){
   const {install}=require('../MCP/catalog.cjs');
   const {discover}=await import('./mcp.mjs');
   return install(model,discover,current()?.root);
 }
 return {installLocal,updateSources,customSkills:sources.approved,dispose:sources.close,change,current,servers:()=>servers(current()),sync,record,persist,endpoint:()=>model.endpoint,autoConnect:()=>model.autoConnect!==false};
};
