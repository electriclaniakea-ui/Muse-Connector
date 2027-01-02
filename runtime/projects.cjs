const {app,dialog,shell}=require('electron');
const fs=require('node:fs'),path=require('node:path');
module.exports=function setup({test,send,win,web,stop,onSkillChange,devices}){
 const {normalize,update}=require('./project-model/index.cjs');
 const {normalizeUrl}=require('./connection-settings/index.cjs');
 const picked=new Set();
 const registry=require('./thread-registry.cjs');
 let preview=null,selection=null;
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
 const defaultRoot=path.join(__dirname,'../Muse-Inbox');
 let model={active:0,projects:[{...make(defaultRoot),inbox:true}]};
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
 const find=id=>model.projects.find(p=>p.key===id);
 function identify(p){
   if(!/^p[a-f0-9]{12}$/.test(p.key)||find(p.key)!==p)p.key='p'+require('node:crypto').randomBytes(6).toString('hex');
 }
 model.projects.forEach(identify);
 for(const p of model.projects)if(p.root===defaultRoot)p.inbox=true;
 registry.migrate(model.projects);
 for(const p of model.projects)for(const t of registry.links(p))if(t.receipt?.state==='queued')t.receipt.state='unavailable';
 delete model.useLinks;
 const routes=()=>model.projects.filter(p=>p.folders.length);
 // Derive on read. Never publish a peer's links back as local registrations.
 function bindings(p,view=devices?.view?.()){
   const links=new Map(),conflicts=new Set();
   function add(t){
     const id=t.receipt?.target||t.resolvedId||t.id;
     const old=links.get(t.connectorId);
     if(old&&!old.id.startsWith('local:')&&!id.startsWith('local:')&&old.id!==id)conflicts.add(t.connectorId);
     if(!old||old.id.startsWith('local:'))links.set(t.connectorId,{id,title:t.title,connectorId:t.connectorId});
   }
   registry.links(p).forEach(add);
   if(view?.enabled)for(const item of view.projects||[]){
     if(!item.locations.some(l=>l.deviceId===view.id&&l.projectKey===p.key))continue;
     for(const t of item.chats||[])if(t.deviceId!==view.id&&t.connectorId&&t.id&&!t.id.startsWith('local:')&&
       item.locations.some(l=>l.deviceId===t.deviceId&&l.projectKey===t.projectKey))add(t);
   }
   const connectorRoutes=[...links.values()].filter(t=>!conflicts.has(t.connectorId)).map(({title,connectorId})=>({title,connectorId}));
   return {key:p.key,logicalKey:view?.projects?.find(item=>item.locations.some(l=>l.deviceId===view.id&&l.projectKey===p.key))?.key||p.key,name:p.name,connectorRoutes,connectorIds:connectorRoutes.map(t=>t.connectorId),blocked:!!conflicts.size&&!connectorRoutes.length};
 }
 // Persist the last explicitly connected project, not a settings page visit.
 let startup=current()?.key;
 const remember=p=>{startup=p.key;persist()};
 const config=p=>({...bindings(p),folders:p.folders,mode:p.mode,enabled:p.enabled,customSkills:sources.approved(p),
   servers:servers(p).filter(s=>s.allowed.length).map(s=>({...s,tools:s.tools.filter(t=>s.allowed.includes(t.name))}))});
 const sources=require('./skill-source-manager.cjs').manager(model,onSkillChange||(()=>{}));
 async function updateSources(action='refreshSkills',id,folders){
   await sources.update(action,id,folders);
   if(action==='refreshSkills')defaults=scanSkills();
   Object.assign(options,sources.combine(defaults));
   available=options.available;
 }
 const persist=()=>{
   if(!test){
     fs.writeFileSync(file+'.tmp',JSON.stringify({...model,active:model.projects.findIndex(p=>p.key===startup),autoConnect:model.autoConnect}));
     fs.renameSync(file+'.tmp',file);
   }
 };
 let timer;
 const record=({t,status,reason,ms,path:route,projectKey})=>{
   const p=find(projectKey);if(!p)return;
   p.events=[{t,status,ms,reason:String(reason||'').slice(0,100),path:String(route||'').split('?')[0].slice(0,100)},...(p.events||[])].slice(0,100);
   if(!timer)timer=setTimeout(()=>{timer=null;persist()},750);
 };
 // The active workspace view is independent of the local worker and its grants.
 let browsing=null;
 function workspace(){
   const device=devices?.view?.();
   const list=model.projects.map(p=>({...p,servers:servers(p)}));
   if(device?.enabled)for(const item of device.projects){
     const here=item.locations.find(l=>l.deviceId===device.id);
     const localKey=here?.projectKey||item.key;
     let p=list.find(x=>x.key===localKey);
     if(!p){
       p={key:item.key,name:item.name,folderless:true,root:'',folders:[],threads:[],threadLinks:[],
         enabled:[],servers:[],mode:'ask',grants:{}};
       list.push(p);
     }
     p.workspaceKey=item.key;
     p.locations=item.locations;
     p.sharedChats=[];
     const seen=new Set();
     for(const t of p.threadLinks||[]){
       seen.add(t.id);seen.add(t.connectorId);
       if(t.receipt?.target||t.resolvedId)seen.add(t.receipt?.target||t.resolvedId);
     }
     for(const t of item.chats||[]){
       if(!p.folderless&&t.deviceId===device.id&&!p.bookmarks?.some(x=>x.id===t.id))continue;
       if(t.id&&(seen.has(t.id)||seen.has(t.connectorId)))continue;
       if(!t.id&&(seen.has('title:'+t.title)||p.threads.includes(t.title)||p.threadLinks?.some(l=>l.title===t.title)))continue;
       if(t.id)seen.add(t.id);
       if(t.connectorId)seen.add(t.connectorId);
       seen.add('title:'+t.title);
       p.sharedChats.push({...t,own:t.deviceId===device.id});
     }
   }
   const selected=list.findIndex(x=>x.key===browsing);
   if(selected<0||!list[selected].folderless)browsing=null;
   return {projects:list,active:browsing?selected:model.active};
 }
 const canLoginStart=!test&&app.isPackaged&&process.platform==='win32';
 const loginName='MuseConnectorReleaseStartup';
 const loginEnabled=()=>canLoginStart&&app.getLoginItemSettings().launchItems.some(item=>item.scope==='user'&&item.name===loginName&&item.enabled);
 let loginStart=loginEnabled();
 function present(){send('model',{...model,...options,...workspace(),canLoginStart,loginStart})}
 function selectedProject(){
   const view=workspace();
   return view.projects[view.active];
 }
 const sync=()=>{
   persist();
   try{devices?.publish(model.projects)}catch{send('notice','设备目录未更新，请检查同步配置和存储空间。')}
   present();
 };
 async function threads(title,source=web){
   const webPage=source;
   if(new URL(webPage.getURL()).origin!=='https://muse.ai')return [];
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
       // Muse may populate older rows only when its sidebar scrolls.
       let scroller=items[0]?.el.parentElement;
       while(scroller&&scroller!==document.body&&scroller!==document.documentElement){
         if(scroller.clientHeight&&scroller.scrollHeight>scroller.clientHeight&&/auto|scroll/.test(getComputedStyle(scroller).overflowY))break;
         scroller=scroller.parentElement;
       }
       if(scroller&&scroller!==document.body&&scroller!==document.documentElement){
         const start=scroller.scrollTop,seen=new Map(),deadline=Date.now()+5200;
         let steady=0;
         try{
           scroller.scrollTop=0;
           do{
             await new Promise(r=>setTimeout(r,100));
             items=list().items;
             const counts=new Map();
             for(const {name} of items)counts.set(name,(counts.get(name)||0)+1);
             for(const [name,n] of counts)seen.set(name,Math.max(n,seen.get(name)||0));
             const bottom=scroller.scrollTop+scroller.clientHeight>=scroller.scrollHeight-2;
             steady=bottom?steady+1:0;
             if(steady>=4)break;
             const top=scroller.scrollTop;
             scroller.scrollTop+=Math.max(1,Math.floor(scroller.clientHeight*0.85));
             if(scroller.scrollTop!==top)scroller.dispatchEvent(new Event('scroll'));
           }while(scroller.isConnected&&Date.now()<deadline);
           if(!target)return Array.from(seen,([name,n])=>Array(n).fill(name)).flat();
           if(steady<4||seen.get(target)!==1)return false;
           const found=items.filter(x=>x.name===target);
           if(found.length!==1)return false;
           found[0].el.click();return true;
         }finally{scroller.scrollTop=start}
       }
       if(!target)return items.map(x=>x.name);
       const found=items.filter(x=>x.name===target);
       if(found.length!==1)return false;
       found[0].el.click();return true;
     })();
   }.toString()+')('+JSON.stringify(title??null)+')';
   let timer;
   try{
     return await Promise.race([webPage.executeJavaScriptInIsolatedWorld(1001,[{code}]),
       new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Timeout')),9500)})]);
   }finally{clearTimeout(timer)}
 }
 let scanRoots=[],candidates=[];
 const watchers=[];
 function unwatch(){for(const w of watchers.splice(0))w.close()}
 function scanFolders(watch=false){
   unwatch();
   let dirty=false;
   const changed=()=>{
     if(dirty)return;
     dirty=true;
     send('mcpChanged',true);
   };
   return require('./mcp-folders.cjs').scan(scanRoots,model.catalog,options.demo.command,dir=>{
     if(!watch)return;
     try{
       const w=fs.watch(dir,{persistent:false},(event,name)=>{
         if(event==='rename'||!name||/\.(json|toml|[cm]?js|py|exe)$/i.test(name))changed();
       });
       w.on('error',changed);
       watchers.push(w);
     }catch{changed()}
   });
 }
 async function change(action,value){
   const p=current();
   if(action==='select'){
     const view=workspace();
     const item=typeof value==='string'?view.projects.find(x=>x.key===value):view.projects[value];
     if(!item)return;
     preview=selection=null;
     browsing=item.folderless?item.key:null;
     if(!browsing)model.active=model.projects.findIndex(x=>x.key===item.key);
     present();return;
   }
   if(action==='openShared'||action==='removeBookmark'){
     const item=selectedProject();
     const chat=item?.sharedChats?.find(t=>t.id===value?.id&&t.title===value?.title&&t.deviceId===value?.deviceId);
     if(!chat||item.key!==value.key)return send('threadNotice','旁聊已变更，请重新选择。');
     if(action==='removeBookmark'){
       if(chat.own&&item.folderless)devices.bookmark(item.key,chat,true);
       else if(chat.own&&p?.key===item.key&&p.bookmarks){
         p.bookmarks=p.bookmarks.filter(t=>t.id!==chat.id);sync();
       }
       return;
     }
     if(chat.id&&!chat.id.startsWith('local:')&&registry.pageId('https://muse.ai/thread/'+chat.id)===chat.id)
       await web.loadURL('https://muse.ai/thread/'+chat.id);
     else if(await threads(chat.title)!==true)send('threadNotice','未找到唯一同名旁聊，请在原设备核对会话链接。');
     return;
   }
   if(browsing&&(action==='scan'||action==='addThread')){
     const item=selectedProject();
     if(!item?.folderless||value.key!==item.key)throw Error('项目已切换');
     if(action==='scan'){
       const ticket=selection={key:item.key,request:value.request,items:[]};
       const names=await threads();
       if(selection!==ticket||browsing!==item.key)return;
       ticket.items=[...new Set(names)].map(title=>{
         const known=item.sharedChats.some(t=>t.title===title),ambiguous=names.filter(n=>n===title).length>1;
         return {title,disabled:known||ambiguous,hint:known?'已添加':ambiguous?'请先区分同名旁聊':''};
       });
       send('threads',{...ticket,loaded:!!names.length});return;
     }
     const choice=selection?.items[value.index];
     if(!choice||choice.disabled||selection.key!==item.key||selection.request!==value.request)throw Error('旁聊已变化');
     selection=null;
     const before=registry.pageId(web.getURL());
     if(!await resolveTitle(web,choice.title)||browsing!==item.key)throw Error('无法确认旁聊');
     const id=registry.pageId(web.getURL());
     if(!id||id===before)throw Error('无法确认旁聊');
     devices.bookmark(item.key,{title:choice.title,id});
     present();send('threadAdded',{key:item.key,title:choice.title});return;
   }
   if(browsing&&(['mode','setting','remove','openThread','unlinkThread','openLink','pin','manual','unpin','folder','previewThread','registerThread','mcpEnable','mcpDisable'].includes(action)||
      (action==='saveProject'&&!value.create)))return;
   if(action==='mcpScan'||action==='mcpRescan'){
     if(action==='mcpScan'){
       const pick=test?{filePaths:[p.root]}:await dialog.showOpenDialog(win,{title:'选择 MCP 服务或集合目录',properties:['openDirectory','multiSelections']});
       if(!pick.filePaths.length)return;
       scanRoots=pick.filePaths;
     }
     candidates=await scanFolders(true);
     send('mcpCandidates',{rows:candidates,roots:scanRoots});
     return;
   }
   if(action==='mcpImport'){
     if(!Array.isArray(value)||!value.length||value.length>16||new Set(value).size!==value.length)throw Error('selection');
     const selected=value.map(k=>candidates.find(r=>r.key&&r.key===k));
     if(selected.some(r=>!r))throw Error('stale');
     const fresh=await scanFolders();
     const {discover}=await import('./mcp.mjs');
     const results=[];
     candidates=[];
     for(const row of selected){
       const c=row.config;
       let status,saved=false;
       if(!fresh.some(r=>r.key===row.key)||model.catalog.some(s=>s.config.id===c.id))status='配置已变更或重复，请重新扫描';
       else if(model.catalog.length>=64)status='已达 64 个全局服务上限';
       else if(!p&&c.args?.includes('{project}'))status='请先选择项目';
       else{
         send('mcpProgress','正在测试 '+c.id+' · '+(results.length+1)+' / '+selected.length);
         try{
           const {config,tools}=await discover(c,p?.root);
           if(c.id==='windows_mcp'&&tools.map(t=>t.name).sort().join(',')!=='Click,Screenshot,Snapshot')throw Error('tools');
           for(const item of model.projects)delete item.grants[c.id];
           model.catalog.push({config,tools});
           try{persist()}catch{model.catalog.pop();throw Error('write')}
           saved=true;
           status='已保存。请到项目设置 → MCP 勾选需要的工具。';
         }catch{status='未保存，请检查启动参数、依赖和连接'}
       }
       results.push({id:c.id,status,saved,key:row.key});
     }
     sync();
     candidates=await scanFolders(true);
     send('mcpCandidates',{rows:candidates,roots:scanRoots,results});
     return;
   }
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
   if(action==='previewThread'){
     preview=null;
     if(!value||value.key!==p.key||typeof value.title!=='string'||typeof value.link!=='string')return;
     const title=value.title?.trim();
     if(!title||title.length>256)return send('threadNotice','请选择旁聊或填写显示名称。');
     const supplied=value.link?.trim();
     if(value.reuse){
       const old=model.projects.flatMap(registry.links).find(t=>t.connectorId===value.reuse);
       if(!old)return send('threadNotice','关联已变化，请重新选择。');
       preview={key:p.key,title:old.title,id:old.id,reuse:old.connectorId};
       send('threadPreview',preview);return;
     }
     if(!supplied){
       const before=registry.pageId(web.getURL());
       if(await threads(title)!==true)return send('threadNotice','未找到唯一同名旁聊。请打开目标旁聊并粘贴它的 Muse 链接。');
       // Never register the previous page when a click fails or is slow.
       for(let i=0;i<20;i++){
         const next=registry.pageId(web.getURL());
         if(next&&next!==before)break;
         await new Promise(resolve=>setTimeout(resolve,100));
       }
       if(registry.pageId(web.getURL())===before)
         return send('threadNotice','页面未切换。如果已经打开目标旁聊，请粘贴它的链接核对。');
     }
     const id=registry.pageId(supplied||web.getURL());
     if(!id)return send('threadNotice','未取得旁聊地址。请粘贴 https://muse.ai/thread/… 链接。');
     preview={key:p.key,title,id,fromPage:!supplied};
     send('threadPreview',preview);
     return;
   }
   if(action==='registerThread'){
     const item=preview;preview=null;
     if(!item||item.key!==p.key||value?.key!==p.key||value.id!==item.id||value.title!==item.title||
       (item.fromPage&&registry.pageId(web.getURL())!==item.id))
       return send('threadNotice','旁聊或项目已变化，请重新选择。');
     try{
       if(item.reuse){
         const old=model.projects.flatMap(registry.links).find(t=>t.id===item.id&&t.connectorId===item.reuse);
         if(!old)throw Error('原关联已变化，请重新选择。');
         if(!registry.links(p).some(t=>t.id===old.id))p.threadLinks=[...registry.links(p),{id:old.id,title:old.title,connectorId:old.connectorId}];
       }else registry.register(model.projects,p,item.title,item.id);

     }
     catch(e){return send('threadNotice',e.message)}
     const link=registry.links(p).find(t=>t.id===item.id);
     sync();send('threadNotice','已登记。请在旁聊下方查看 Muse 保存状态。');
     return link&&{key:p.key,link};
   }
   if(action==='openLink'||action==='unlinkThread'){
     const item=registry.links(p).find(x=>x.id===value?.id);
     if(!item||value.key!==p.key)return;
     if(action==='openLink'){
       const target=item.receipt?.target||item.resolvedId;
       if(target&&registry.pageId('https://muse.ai/thread/'+target)===target){
         await web.loadURL('https://muse.ai/thread/'+target);
       }else if(item.id.startsWith('local:')){
         const before=registry.pageId(web.getURL());
         if(await threads(item.title)!==true)return send('threadNotice','请核对旁聊标题或登记完整链接，原编号仍可使用。');
         // Only remember a verified navigation. A stale open page is not proof of identity.
         for(let i=0;i<20;i++){
           const next=registry.pageId(web.getURL());
           if(next&&next!==before){
             if(registry.links(p).includes(item)){item.resolvedId=next;sync()}
             break;
           }
           await new Promise(resolve=>setTimeout(resolve,100));
         }
       }else await web.loadURL('https://muse.ai/thread/'+item.id);
     }
     else{p.threadLinks=registry.links(p).filter(x=>x.id!==item.id);sync()}
     return;
   }
   if(action==='scan'){
     if(value?.key&&value.key!==p.key)return;
     const ticket=selection={key:p.key,request:value?.request,items:[]};
     let names=[];
     try{names=await threads()}catch{}
     if(selection!==ticket||p!==current())return;
     const known=new Map(model.projects.flatMap(registry.links).map(t=>[t.connectorId,t]));
     const assigned=new Set(registry.links(p).map(t=>t.connectorId));
     const titles=new Set([...names,...Array.from(known.values(),t=>t.title)]);
     for(const title of titles){
       const matches=Array.from(known.values()).filter(t=>t.title===title);
       const ambiguous=names.filter(n=>n===title).length>1;
       for(const t of matches.length?matches:[null]){
         const already=assigned.has(t?.connectorId);
         const hint=already?'已添加':ambiguous&&!t?'重名，请先改名':matches.length>1?'编号尾号 '+t.connectorId.slice(-6):'';
         ticket.items.push({title,hint,disabled:already||(ambiguous&&!t),reuse:t?.connectorId});
       }
     }
     send('threads',{...ticket,loaded:names.length>0});
     return;
   }
   if(action==='addThread'){
     const item=selection?.items[value?.index];
     if(!item||item.disabled||selection.key!==p.key||value.key!==p.key||value.request!==selection.request)
       return send('threadError','列表已变化，请刷新后重选。');
     const link=registry.addChoice(model.projects,p,item.title,item.reuse);
     selection=null;

     sync();
     send('threadAdded',{key:p.key,title:item.title});
     return {key:p.key,link};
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
     send('threadNotice','已收藏标题，仅用于导航。');
   }
   if(action==='unpin')p.threads=p.threads.filter(n=>n!==value);
   if(action==='pickFolders'){
     const result=test?{filePaths:[process.argv.includes('--multi-smoke')?path.join(p.root,'second'):p.root]}:await dialog.showOpenDialog(win,{title:'选择项目文件夹（最多 10 个）',properties:['openDirectory','multiSelections']});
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
     if(create&&value.join){
       const shared=devices?.view().projects.find(item=>item.key===value.join);
       if(!shared||find(value.join)||shared.name!==next.name)throw Error('共享项目已变更，请重新选择');
       next.key=shared.key;
       next.mode='ask';
     }else if(create)identify(next);else if(changed)await stop(p);
     if(create){
       browsing=null;
       if(value.join){
         const v=devices.view();
         next.bookmarks=(v.projects.find(x=>x.key===value.join)?.chats||[])
           .filter(t=>t.deviceId===v.id&&t.id).map(({title,id})=>({title,id}));
       }
       model.active=model.projects.push(next)-1;
     }
     else {
       if(next.root!==p.root)p.grants={};
       Object.assign(p,{name:next.name,root:next.root,folders:next.folders});
     }
     picked.clear();sync();send('projectSaved',{create,changed});return;
   }
   if(action==='saveConnection'){
     model.endpoint=normalizeUrl(value.endpoint);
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
         for(const item of model.projects)if(Object.hasOwn(item.grants,raw.id)&&item.grants[raw.id].length)await stop(item);
         for(const item of model.projects)delete item.grants[raw.id];
       }
       model.catalog=list.filter(s=>s!==existing);
       if(next)model.catalog.push(next);
       send('notice',saving?'全局配置已保存。请在项目的 MCP 页授权。':'已移除全局配置及其项目授权。');
     }else{
       const server=servers(p).find(s=>s.config.id===value.id);
       if(!server)throw Error('missing');
       await stop(p);
       const allowed=server.allowed;
       if(action==='mcpEnable')p.grants[value.id]=server.tools.map(t=>t.name);
       if(action==='mcpDisable')delete p.grants[value.id];
       if(action==='mcpTool'&&server.tools.some(t=>t.name===value.tool))
         p.grants[value.id]=allowed.includes(value.tool)?allowed.filter(n=>n!==value.tool):[...allowed,value.tool];
       send('notice','已更新本项目的 MCP 授权。');
     }
   }
   if(['remove','setting','mode'].includes(action)){
     if((action==='remove'&&value===model.active)||(action==='mode'&&modes.includes(value)&&p.mode!==value))await stop(p);
     if(action==='remove'&&value===model.active){
       model.projects.splice(model.active,1);
       model.active=Math.min(model.active,model.projects.length-1);
       picked.clear();sync();send('notice','项目记录已删除，磁盘文件未改动。');return;
     }
     if(action==='mode'&&modes.includes(value))p.mode=value;
     if(action==='setting'&&available.some(s=>s.name===value))
       p.enabled=p.enabled.includes(value)?p.enabled.filter(x=>x!==value):[...p.enabled,value];
     send('notice','切换页面不会改变项目关联或中断任务。');
   }
   sync();
 }
 async function installLocal(){
   const {install}=require('../MCP/catalog.cjs');
   const {discover}=await import('./mcp.mjs');
   return install(model,discover,current()?.root);
 }
 async function resolveTitle(source,title){
   // A navigation finishes before Muse hydrates the sidebar.
   let before,clicked=false;
   for(let attempt=0;attempt<4&&!clicked;attempt++){
     await new Promise(resolve=>setTimeout(resolve,500));
     before=registry.pageId(source.getURL());
     clicked=await threads(title,source)===true;
   }
   if(!clicked)return false;
   for(let i=0;i<30;i++){
     await new Promise(resolve=>setTimeout(resolve,200));
     const id=registry.pageId(source.getURL());
     if(id&&id!==before)return true;
   }
   return false;
 }
 function applyNames(shared){
   const localId=devices?.view?.().id;
   let changed=false;
   for(const item of shared){
     const p=find(item.locations?.find(l=>l.deviceId===localId)?.projectKey||item.key);
     if(!p||p.name===item.name)continue;
     if(model.projects.some(other=>other!==p&&other.name.toLowerCase()===item.name.toLowerCase())){
       send('notice','共享项目名称冲突，保留本机名称。');continue;
     }
     p.name=item.name;changed=true;
   }
   if(changed)sync();
 }
 function setGeneral({key,enabled}){
   if(typeof enabled!=='boolean')throw Error('Invalid setting');
   if(key==='loginStart'&&canLoginStart){
     app.setLoginItemSettings({name:loginName,openAtLogin:enabled,enabled});
     loginStart=loginEnabled();
     if(loginStart!==enabled)throw Error('Login change failed');
     return present();
   }
   if(!['autoConnect','closeToTray','minimizeToTray','startHidden','rememberWindow','rememberRail','notifyDone','notifyReview','notifyPreview','quietFocus','autoUpdate'].includes(key))throw Error('Invalid setting');
   const before=model[key],previous=startup;
   model[key]=enabled;
   if(key==='autoConnect'&&enabled&&current())startup=current().key;
   try{persist()}catch(error){model[key]=before;startup=previous;throw error}
   present();
 }
 return {setGeneral,general:()=>({...model}),saveLayout:layout=>{model.layout=layout;persist()},refreshLinks:()=>{devices?.publish(model.projects);present()},workspace,present,selectedProject,applyNames,resolveTitle,routes,bindings,remember,find,config,installLocal,updateSources,customSkills:sources.approved,dispose:()=>{unwatch();sources.close()},change,current,servers:()=>servers(current()),sync,record,persist,endpoint:()=>model.endpoint,autoConnect:()=>model.autoConnect!==false};
};
