const {app,nativeTheme,BrowserWindow,WebContentsView,ipcMain,shell,session,clipboard}=require('electron');
const path=require('node:path');
const {fork}=require('node:child_process');
const fs=require('node:fs');
const {createHash,randomBytes}=require('node:crypto');
const checking=process.argv.includes('--check-threads');
const test=process.argv.includes('--smoke')||(checking&&process.argv.includes('--fixture'));
const smokeProfile=test&&process.env.MUSE_SMOKE_PROFILE;
const smokePort=process.env.MUSE_SMOKE_PORT||'14097';
app.setPath('userData',smokeProfile||path.join(app.getPath('appData'),'MuseConnectorDesktop'+(test?'-test':'')));
if(!app.requestSingleInstanceLock()){app.quit();return}
let win,chat,worker,projects,pending,devices,pairing;
function deviceInfo(){
  const v=devices?.view();
  if(!v?.enabled)return null;
  const {id,name,cloud,projects,devices:list}=v;
  return {id,name,automatic:!v.legacy,...(cloud?{workspace:{version:1,id,devices:list,projects}}:{})};
}
function refreshDevices(merged=false){
  if(!devices)return;
  if(merged)projects?.applyNames(devices.view().projects);
  const snapshot=devices.view();
  send('devices',snapshot);
  if(merged||!snapshot.enabled)projects?.present();
  if(worker?.connected&&!worker.stopping)worker.send({deviceState:deviceInfo(),workspaceBindings:projects?.routes().map(p=>projects.bindings(p,snapshot))});
}
const online=new Set(),pythonGrants=new Set();
function publish(){
  send('residents',[...online]);
  send('pythonStatus',pythonGrants.has(projects.current()?.key));
}
let smokeToken,smokeAppData;
const queue=new Map(),active=new Map();
let resize,expanded=false,reviewing=false,libraryOpen=false,closing=false,railWidth=292;
function showReview(){
  if(!pending||reviewing||closing)return;
  reviewing=true;
  expanded=false;resize();
  send('review',pending);
}
function dismissReview(){
  if(!reviewing)return;
  reviewing=false;
  send('dismissReview');
  resize();
}
let notices;
function syncQueue(){
  pending=queue.values().next().value;
  notices?.sync(pending);
  send('queue',Array.from(queue.values(),({name,running})=>({name,running:!!running})));
}
function updateDraft(r){
  if(r.state==='completeNotice'){
    if(!closing&&!worker?.stopping&&![...queue.values(),...active.values()].some(t=>t.projectKey===r.projectKey))notices?.complete(r.projectName||'当前项目',r.summary);
    return;
  }
  if(r.state==='pythonAccess'){
    if(r.granted)pythonGrants.add(r.projectKey);else pythonGrants.delete(r.projectKey);
    if(projects.current()?.key===r.projectKey)send('pythonAccess',r.granted);
    return;
  }
  if(r.state==='undoUnavailable')return send('notice','无法恢复。请确认文件未被改动、备份仍在，且没有其他待审任务。');
  if(r.state==='progress'){if(active.has(r.id))send('progress',r);return}
  if(r.kind==='terminal'&&['queued','running'].includes(r.state)){
    const head=pending?.id===r.id;
    if(head)dismissReview();
    queue.delete(r.id);
    active.set(r.id,r);
    send('task',r);
    syncQueue();
    if(head&&pending&&pending.id!==r.autoNext)showReview();
    return;
  }
  const tracked=active.delete(r.id);
  if(tracked)send('task',r);
  const first=!pending;
  if(r.state==='pending'||r.state==='running'){
    queue.set(r.id,{...queue.get(r.id),...r,running:r.state==='running'});
    syncQueue();
    if(first&&r.state==='pending')showReview();
    if(r.state==='running')send('terminalRunning',r.id);
    return;
  }
  const head=pending?.id===r.id;
  if(!queue.delete(r.id)&&!r.automatic&&!tracked)return;
  if(head)dismissReview();
  syncQueue();
  {
    const p=projects.find(r.projectKey);
    if(!p)return;
    if(r.restores&&r.state==='saved'){
      const prior=p.history?.find(t=>t.id===r.restores);
      if(prior){prior.state='undone';prior.recoverable=false}
    }
    p.history=[{id:r.id,folderRoot:r.root||p.root,artifacts:r.artifacts,recoverable:r.recoverable,automatic:r.automatic,approvalReason:r.approvalReason,kind:r.kind,name:r.name,state:r.state,sha256:r.sha256,at:Date.now()},...(p.history||[])].slice(0,30);
    projects.sync();
  }
  send('draft',r);
  if(head&&pending&&worker&&pending.id!==r.autoNext&&!pending.running)showReview();
}
let hideOnClose;
const send=(kind,data)=>{
  if(win&&!win.isDestroyed()){
    hideOnClose?.update?.(kind,data);
    win.webContents.send('update',{kind,data});
  }
};
function stopWorker(){
  const child=worker;
  if(!child)return Promise.resolve();
  return new Promise(resolve=>{
    child.stopping=true;
    const timeout=setTimeout(()=>child.kill(),5000);
    child.once('close',()=>{clearTimeout(timeout);resolve()});
    if(child.connected)child.send({stop:true});else child.kill();
  });
}
function toggle(){
  if(closing)return;
  if(worker){stopWorker();return}
  if(!projects.current()){send('state','off');return}
  const child=worker=fork(path.join(__dirname,'supervisor.cjs'),[],{
    execPath:'node.exe',windowsHide:true,silent:true,env:{...process.env,MUSE_JOURNAL:path.join(app.getPath('userData'),'runtime-state'),...(smokeAppData?{LOCALAPPDATA:smokeAppData}:{}),MUSE_PROJECT:projects.current().root,MUSE_FOLDERS:JSON.stringify(projects.current().folders),MUSE_MODE:projects.current().mode,MUSE_BACKUP:path.join(app.getPath('userData'),'.undo'),MUSE_ENABLED:JSON.stringify(projects.current().enabled),GATEWAY_PORT:test?smokePort:'4097'}});
  send('state','connecting');
  const initial=projects.config(projects.current());
  child.initializing=true;
  child.send({deviceState:deviceInfo(),project:projects.routes().map(projects.config)});
  child.stdout.resume();child.stderr.resume();
  child.on('message',r=>{
    if(worker!==child)return;
    if(r.runtimeRestarting){
      child.initializing=true;online.clear();pythonGrants.clear();publish();
      send('state','connecting');return;
    }
    if(r.peerRequest){
      const reply=packet=>{if(child.connected)child.send({peerResponse:r.peerRequest,packet:packet||null})};
      if(r.discovery)Promise.resolve(devices?.serve(r.discovery)).then(reply,()=>reply(null));
      else try{reply(devices?.receive(r.packet))}catch{reply(null)}
      return;
    }
    if(r.pairReceipt){pairing?.verify(r.pairReceipt);return}
    if(r.updated)return;
    if(r.threadProbe)return send('threadProbe',r.threadProbe);
    if(r.delivery)return updateDraft(r.delivery);
    if('ready' in r){
      child.initializing=false;
      send('state',r.ready?'online':'failed');
      if(!r.ready)child.kill();else{
        online.clear();
        for(const key of r.keys||[initial.key])online.add(key);
        if(r.failures?.length)send('notice','部分项目目录不可用，请检查项目设置。');
        const p=projects.find(initial.key);if(p)projects.remember(p);publish();
      }
    }else {projects.record(r);if(r.projectKey===projects.current()?.key)send('event',r)}
  });
  child.on('error',()=>send('state','failed'));
  child.on('close',()=>{
    if(worker!==child)return;
    worker=null;online.clear();pythonGrants.clear();publish();
    for(const item of [...queue.values(),...active.values()])updateDraft({...item,state:'cancelled'});
    send('state',child.stopping?'off':'failed');
    if(!child.stopping)send('notice','连接失败，请检查项目目录、连接配置和 4097 端口。');
  });
}
app.whenReady().then(async()=>{
  win=new BrowserWindow({icon:path.join(__dirname,'muse.ico'),width:1340,height:860,minWidth:960,minHeight:600,paintWhenInitiallyHidden:true,show:false,autoHideMenuBar:true,
    webPreferences:{sandbox:true,contextIsolation:true,preload:path.join(__dirname,'panel.cjs')}});
  const local=win.webContents;
  local.on('will-navigate',e=>e.preventDefault());
  local.setWindowOpenHandler(()=>({action:'deny'}));
  const remote=session.fromPartition(test?'smoke':'persist:muse');
  remote.setPermissionRequestHandler((wc,p,cb)=>cb(false));
  remote.setPermissionCheckHandler(()=>false);
  chat=new WebContentsView({webPreferences:{session:remote,backgroundThrottling:!checking,nodeIntegration:false,contextIsolation:true,sandbox:true}});
  win.contentView.addChildView(chat);
  resize=()=>{
    const [width,height]=win.getContentSize();
    const dock=reviewing?Math.max(238,Math.ceil(height*(expanded?.78:.33))):0;
    chat.setBounds({x:railWidth,y:0,width:Math.max(0,width-railWidth),height:Math.max(0,height-dock)});
    send('dock',dock);
  };
  resize();win.on('resize',resize);
  const web=chat.webContents;
  web.setWindowOpenHandler(()=>{send('notice','弹窗已拦截，可在浏览器中继续');return {action:'deny'}});
  web.on('will-navigate',(e,url)=>{if(new URL(url).origin!=='https://muse.ai'){e.preventDefault();send('notice','跨站登录请使用浏览器入口')}});
  web.on('did-fail-load',(_e,code,_d,_url,main)=>{if(main&&code!==-3)send('notice','网页未载入，请重试或打开浏览器')});
  let explicitExit=false;
  hideOnClose=!test&&!checking&&require('./tray.cjs')(require('electron'),win,
    ()=>projects?.general(),()=>{explicitExit=true;win.close()});
  win.on('close',event=>{
    if(!closing&&hideOnClose&&hideOnClose()){event.preventDefault();return}
    if(!closing&&projects&&!test&&!checking){
      const p=projects.general();
      try{projects.saveLayout({...(p.rememberWindow===false?{}:{bounds:win.getNormalBounds(),maximized:win.isMaximized()}),compact:p.rememberRail!==false&&railWidth===56})}catch{send('notice','窗口布局未保存。')}
    }
    if(!worker)return;
    event.preventDefault();
    if(closing)return;
    closing=true;
    if(!explicitExit&&!test&&!win.museInstallingUpdate&&(projects.autoConnect()||active.size||pending?.running)&&worker.connected&&!worker.stopping){
      worker.disconnect();worker=null;
      setImmediate(()=>{if(!win.isDestroyed())win.close()});return;
    }
    stopWorker().then(()=>{if(!win.isDestroyed())win.close()});
  });
  let receipts;
  win.on('closed',()=>{devices?.close();receipts?.close();projects?.dispose();projects?.persist();if(!web.isDestroyed())web.close();app.quit()});
  let busy=false;
  function decideReview(action,value){
      if(busy){send('reviewBusy');return}
      if(worker?.connected&&!worker.stopping&&pending&&pending.id===value&&!pending.running){
        const remember=action==='rememberTerminal'&&['terminal','mcp'].includes(pending.kind)?pending.grant:undefined;
        if(action==='rememberTerminal'&&!remember)return;
        const approve=action!=='reject';
        dismissReview();
        pending.running=true;
        syncQueue();
        worker.send({decision:{projectKey:pending.projectKey,id:value,sha256:pending.sha256,approve,remember}});
        return true;
      }
  }
  if(!test&&!checking&&process.platform==='win32'){
    const fail=()=>send('notice','Windows 通知不可用，请在连接器内查看任务。');
    try{
      const {Notification}=require('electron');
      const id=app.isPackaged?'Muse.Connector':'Muse.Connector.Dev';
      app.setAppUserModelId(id);
      app.setToastActivatorCLSID(app.isPackaged?'{0764F826-1AA6-4D10-8FB7-866EDD172311}':'{F1E6575B-9481-42A1-81DB-28A6A91573F1}');
      const shortcut=path.join(app.getPath('appData'),'Microsoft/Windows/Start Menu/Programs',id+'.lnk');
      if(!shell.writeShortcutLink(shortcut,'create',{target:process.execPath,args:app.isPackaged?'':'"'+__filename+'"',appUserModelId:id,toastActivatorClsid:app.toastActivatorCLSID}))throw Error();
      notices=require('./notices.cjs')(Notification,review=>{
        if(closing||win.isDestroyed())return;
        if(win.isMinimized())win.restore();
        win.show();win.focus();
        if(review)showReview();
      },(r,action)=>!closing&&pending===r&&decideReview(action,r.id),fail,()=>{
        const p=projects?.general()||{};
        return {...p,muted:p.quietFocus&&win.isFocused()};
      });
    }catch{fail()}
  }
  const threadWeb=checking&&test?{getURL:()=> 'https://muse.ai/',executeJavaScriptInIsolatedWorld:(...args)=>web.executeJavaScriptInIsolatedWorld(...args)}:web;
  const paused=new Set();let sequence=0;
  function updateWorker(child,update,extra={}){
    return new Promise((resolve,reject)=>{
      const fail=()=>{cleanup();reject(Error('工具更新失败，请重新连接。'))};
      const seq=++sequence;
      const ack=r=>{if(r.updated===update&&r.seq===seq){if(r.failed)return fail();cleanup();resolve()}};
      const timer=setTimeout(()=>send('notice','项目更新较慢，正在等待确认，其他项目可继续使用。'),15000);
      function cleanup(){clearTimeout(timer);child.off('message',ack);child.off('close',fail)}
      child.on('message',ack);child.once('close',fail);
      child.send({update,seq,...extra});
    });
  }
  const sourceActions=require('./skill-source-manager.cjs').actions
  const queuedSources=new Set()
  function onSkillChange(id){
    if(closing||win.isDestroyed()||queuedSources.has(id))return
    queuedSources.add(id)
    function run(){
      queuedSources.delete(id)
      if(closing||win.isDestroyed())return
      busy=true
      change('autoSkillSource',id).catch(()=>send('notice','自动刷新失败，请重新扫描技能来源。')).finally(complete)
    }
    if(busy)deferred.push(run);else run()
  }
  async function disable(p){
    if(!online.has(p.key))return;
    await updateWorker(worker,'remove',{key:p.key});
    online.delete(p.key);pythonGrants.delete(p.key);
    for(const item of [...queue.values(),...active.values()])
      if(item.projectKey===p.key)updateDraft({...item,state:'cancelled'});
    publish();
  }
  async function enable(p){
    if(online.has(p.key))return;
    await updateWorker(worker,'add',{project:projects.config(p)});
    online.add(p.key);publish();
  }
  if(!test&&!checking){
    try{devices=require('./device-sync.cjs').create(app.getPath('userData'),require('electron').safeStorage,refreshDevices)}
    catch{send('notice','无法读取设备配置，已暂停同步')}
  }
  projects=require('./projects.cjs')({devices,test:test||checking,win,web:threadWeb,send,onSkillChange,stop:async p=>{
    if(!worker||worker.stopping||!online.has(p.key))return;
    await disable(p);
    paused.add(p.key);
  }});
  function layout(reset=false){
    const p=projects.general(),saved=reset?{}:p.layout||{};
    const screen=require('electron').screen;
    const b=p.rememberWindow!==false&&saved.bounds;
    if(b&&[b.x,b.y,b.width,b.height].every(Number.isSafeInteger)&&b.width>=960&&b.height>=600){
      const a=screen.getDisplayMatching(b).workArea;
      const width=Math.min(b.width,a.width),height=Math.min(b.height,a.height);
      win.setBounds({width,height,x:Math.max(a.x,Math.min(b.x,a.x+a.width-width)),y:Math.max(a.y,Math.min(b.y,a.y+a.height-height))});
      if(saved.maximized)win.maximize();
    }else if(reset){
      if(win.isMaximized())win.unmaximize();
      const a=screen.getDisplayMatching(win.getBounds()).workArea;
      win.setSize(Math.min(1340,a.width),Math.min(860,a.height));win.center();
    }
    railWidth=p.rememberRail!==false&&saved.compact?56:292;
    resize();send('railWidth',railWidth);
  }
  win.on('blur',()=>{if(!closing&&projects.general().quietFocus)notices?.sync(pending)});
  if(!test&&!checking)receipts=require('./route-receipt.cjs').create({deviceId:()=>devices?.view()?.id,
    find:projects.find,persist:projects.persist,resolveTitle:projects.resolveTitle,
    notify:()=>{
      try{projects.refreshLinks()}catch{send('notice','旁聊同步暂时不可用。')}
    },
    open(){
      const view=new BrowserWindow({show:false,width:1440,height:900,skipTaskbar:true,webPreferences:{session:remote,backgroundThrottling:false,nodeIntegration:false,contextIsolation:true,sandbox:true}});
      view.webContents.setWindowOpenHandler(()=>({action:'deny'}));
      const denyExternal=(e,url)=>{if(new URL(url).origin!=='https://muse.ai')e.preventDefault()};
      view.webContents.on('will-navigate',denyExternal);
      view.webContents.on('will-redirect',denyExternal);
      view.webContents.setAudioMuted(true);
      return view;
    }
  });
  async function change(action,value){
    try{
      const registration=await projects.change(action,value);
      // Route delivery is independent of the local gateway's availability.
      if((action==='registerThread'||action==='addThread')&&registration)receipts?.enqueue(registration.key,registration.link);
      if(worker&&!worker.stopping&&['saveProject','registerThread','addThread','unlinkThread'].includes(action)){
        const routes=projects.routes().map(p=>projects.bindings(p));
        await updateWorker(worker,'bindings',{project:routes});
        for(const key of [...online])if(!routes.some(r=>r.key===key))await disable(projects.find(key));
        for(const {key} of routes)if(!online.has(key)){
          try{await enable(projects.find(key))}catch{send('notice','关联已保存，项目目录暂不可用。')}
        }
      }

      if(worker&&!worker.stopping&&(action==='setting'||action==='saveProject'||sourceActions.includes(action))){
        for(const key of online){
          const p=projects.find(key);
          if(p&&(sourceActions.includes(action)||p===projects.current()))
            await updateWorker(worker,'refresh',{project:projects.config(p)});
        }
      }
    }finally{
      const restart=[...paused];paused.clear();
      for(const key of restart){
        const p=projects.find(key);
        if(p&&worker&&!worker.stopping&&projects.routes().includes(p)){
          try{await enable(p)}catch{send('notice','项目未能重新启用，请检查目录和权限。')}
        }
      }
      if(worker&&!worker.stopping&&!online.size&&restart.length&&!projects.current())await stopWorker();
      publish();
    }
  }
  const deferred=[];
  function complete(){busy=false;deferred.shift()?.()}
  const update=app.isPackaged&&!test&&!checking&&fs.existsSync(path.join(__dirname,'../updater.cjs'))
    ?require('../updater.cjs').create(app,win,send,require('electron'),()=>!!(closing||pending||active.size||queue.size||busy||worker?.initializing||worker?.stopping)):null;
  ipcMain.on('action',function handle(e,action,value){
    if(e.sender!==local||e.senderFrame!==local.mainFrame)return;
    if(action==='general'){
      try{projects.setGeneral(value);
        if(value.key.startsWith('notify')||value.key==='quietFocus'){notices?.reset();notices?.sync(pending)}
        send('notice','常规设置已保存。')}
      catch{projects.present();send('notice','无法保存，请检查本机数据目录。')}
      return;
    }
    if(action==='resetLayout'){layout(true);return}
    if(action==='testNotice'){if(!notices?.test())send('notice','Windows 通知不可用。');return}
    if(action==='openData'){if(!test)shell.openPath(app.getPath('userData'));return}
    if(action==='updateLog'){
      const log=path.join(app.getPath('userData'),'updates.log');
      if(!test&&fs.existsSync(log))shell.showItemInFolder(log);
      else send('notice','目前没有更新记录。');
      return;
    }
    if(action==='clearWebCache'){
      if(!test)remote.clearCache().then(()=>send('notice','网页缓存已清理。'),()=>send('notice','清理失败，请稍后重试。'));
      return;
    }
    if(action==='pairDevice'){pairing?.open();return}
    if(action==='appearance'){
      if(['light','dark','system'].includes(value))nativeTheme.themeSource=value;
      return;
    }
    if(action==='release'){
      if(!update)return send('release',{current:'开发版',message:'自动更新仅适用于 Windows 安装版。',disabled:true});
      if(['show','check','install','notes'].includes(value))void update(value);
      return;
    }
    if(action==='devices'){
      if(!devices)return send('deviceMessage','设备同步未加载');
      if(value.op==='manual'){
        devices.manual(value.address,value.node).then(
          result=>send('manualResult',{seq:value.seq,...result}),
          ()=>send('manualResult',{seq:value.seq,error:value.node?'无法连接，请检查两端工具连接和 HTTPS 转发。':'请输入同一 Tailscale 账号下另一台电脑的 HTTPS 根地址。'}));
      }else if(value.op==='rename'){
        try{devices.rename(value.name);send('deviceMessage','')}
        catch{send('deviceMessage','名称未保存，请检查名称和存储空间。')}
      }else if(value.op==='disable'){
        try{devices.configure({disable:true,name:devices.view().name});send('deviceMessage','')}
        catch{send('deviceMessage','未能关闭同步，请检查本地存储。')}
      }else if(value.op==='run'){
        const current=devices.view();
        send('deviceMessage','');
        if(current.enabled&&!current.legacy)void devices.run();
        else devices.enable({name:current.name}).catch(()=>send('deviceMessage','请先登录个人 Tailscale 账号，再试一次。'));
      }
      return;
    }
    if(action==='collapseRail'){
      railWidth=railWidth===292?56:292;
      resize();
      send('railWidth',railWidth);
      return;
    }
    if(action==='probeThreads'){
      if(!worker?.connected||worker.stopping||!online.size)return send('threadNotice','请先连接本机工具。');
      worker.send({probeThreads:true});
      send('threadProbe',{start:true});return;
    }
    if(action==='networkStatus'){
      const exe=path.join(process.env.ProgramFiles,'Tailscale','tailscale.exe');
      const run=args=>new Promise(resolve=>require('node:child_process').execFile(exe,args,{windowsHide:true,timeout:5000,maxBuffer:2097152},(err,out)=>resolve(err?'':out)));
      Promise.all([run(['status','--json']),run(['serve','status'])]).then(([status,serve])=>{
        send('network',require('./connection-settings/index.cjs').parseStatus(status,serve));
      });return;
    }
    if(action==='openLogs'){
      if(!test){
        const folder=path.join(__dirname,'../gateway/logs');
        fs.promises.mkdir(folder,{recursive:true}).then(()=>shell.openPath(folder)).then(error=>{if(error)send('notice','无法打开日志目录。')}).catch(()=>send('notice','无法打开日志目录。'));
      }
      return;
    }
    if(action==='copyLocalAddress'){
      try{
        const url=require('./device-sync.cjs').origin(value);
        if(!test)clipboard.writeText(url);
        send('deviceMessage','已复制本机 HTTPS 根地址，请填到另一台电脑的「其他设备地址」。');
      }catch{send('deviceMessage','未获取有效的 Tailscale 地址。')}
      return;
    }
    if(action==='copyEndpoint'){
      let url;try{url=require('./connection-settings/index.cjs').normalizeUrl(value)}catch{return send('notice','请检查地址。')}
      if(url&&!test)clipboard.writeText(url+'/v1/catalog');
      send('notice',url?'已复制工具目录地址。':'请先填写连接地址。');return;
    }
    if(action==='undo'){
      if(!busy&&worker?.connected&&!pending&&online.has(projects.current()?.key)&&projects.current().history?.some(t=>t.id===value)&&projects.current().mode!=='read')worker.send({decision:{projectKey:projects.current().key,undo:value,folder:projects.current().folders.indexOf(projects.current().history?.find(t=>t.id===value)?.folderRoot)+1||1}});
      else send('notice','请先连接可编辑的项目并处理待审批内容。');
      return;
    }
    if(action==='review'&&pending&&(!pending.running||pending.kind==='terminal')){
      showReview();return;
    }
    if(action==='expandReview'&&reviewing&&pending?.id===value){
      expanded=!expanded;resize();send('expanded',expanded);return;
    }
    if(action==='deferReview'){if(value===pending?.id)dismissReview();return}
    if(action==='revokeDiagnosis'){
      if(worker?.connected)worker.send({decision:{projectKey:projects.current()?.key,revokeDiagnosis:true}});
      return;
    }
    if(action==='revokePython'){
      if(worker?.connected)worker.send({decision:{projectKey:projects.current()?.key,revokePython:true}});
      return;
    }
    if(action==='cancelTerminal'){
      if(worker?.connected&&active.has(value)){
        worker.send({decision:{projectKey:active.get(value).projectKey,cancel:value}});
      }
      return;
    }
    if(['accept','reject','rememberTerminal'].includes(action))return decideReview(action,value);
    if(action==='library'||action==='done'){
      if(reviewing)return;
      libraryOpen=action==='library';chat.setVisible(!libraryOpen);send('library',libraryOpen?(value||'general'):false);return;
    }
    if(worker?.initializing){
      send('notice','项目正在连接，请稍后再修改设置。');projects.sync();return;
    }
    if(busy){deferred.push(()=>handle(e,action,value));return}
    if(action==='toggle'){
      if(value&&(value!==projects.current()?.key||worker))return;
      if(!projects.current())return send('notice','请先新建项目。');
      if(!test&&pairing&&!fs.existsSync(pairKey)){pairing.open();return}
      toggle();return;
    }
    if(['mcpScan','mcpRescan','mcpImport','mcpSave','mcpDelete','mcpTool','mcpEnable','mcpDisable'].includes(action)){
      busy=true;
      change(action,value).catch(()=>send('notice','未保存。请核对 JSON、程序路径、环境变量、工具清单与服务可用性。')).finally(()=>{send('mcpDone',true);complete()});
      return;
    }
    if(libraryOpen&&!reviewing&&['scan','openThread','openLink','openShared','previewThread'].includes(action)){
      libraryOpen=false;chat.setVisible(true);send('library',false);
    }
    if(action==='scan'){
      projects.change(action,value).catch(()=>send('threadError','旁聊列表暂时不可用，请刷新重试。'));
      return;
    }
    if(sourceActions.includes(action)||['pickFolders','saveProject','saveConnection','openSkillSource'].includes(action)){
      busy=true;
      change(action,value).catch(e=>send(action==='saveProject'?'saveError':'notice',e.message)).finally(complete);return;
    }
    if(['addThread','previewThread','registerThread','openLink','openShared','removeBookmark','unlinkThread'].includes(action)){
      busy=true;
      change(action,value).catch(()=>send(action==='addThread'?'threadError':'threadNotice','旁聊操作失败，请刷新列表后重试。')).finally(complete);
      return;
    }
    if(action==='syncRoute'){
      const p=projects.current();
      const item=p?.threadLinks?.find(t=>t.id===value?.id&&p.key===value.key);
      if(item&&receipts){
        const state=item.receipt?.state;
        const upgrade=state==='saved'&&(item.receipt.version||0)<3&&value.upgrade===true;
        if((state==='saved'&&!upgrade)||state==='queued')return;
        receipts.enqueue(p.key,item,state==='unknown'||state==='sent',upgrade);
      }
      return;
    }
    if(action==='copyConnectorId'){
      const selected=projects.selectedProject();
      const item=[...selected?.threadLinks||[],...selected?.sharedChats||[]].find(t=>t.connectorId===value);
      if(item){if(!test)clipboard.writeText(item.connectorId);send('threadNotice','已复制关联编号，交给 Muse 记住即可。')}
      return;
    }
    // Sidebar navigation updates project context without changing the visible page.
    if(action==='switchProject'){
      if(libraryOpen&&!reviewing){libraryOpen=false;chat.setVisible(true);send('library',false)}
      busy=true;
      change('select',value).catch(()=>send('notice','项目切换失败，请重试。')).finally(complete);
      return;
    }
    if(['remove','select','folder','setting','mode','pin','manual','unpin','openThread'].includes(action)){
      busy=true;

      change(action,value).then(()=>{if(['select','remove'].includes(action)){libraryOpen=true;chat.setVisible(false);send('library',projects.selectedProject()?'project':'new')}}).catch(()=>send(['pin','scan','openThread'].includes(action)?'threadNotice':'notice','操作未完成，请确认网页已加载并展开旁聊后重试。')).finally(complete);
      return;
    }
    if((action==='copy'||action==='copyManual')&&!test){
      const guide=require('./guide.cjs');
      clipboard.writeText(action==='copy'?guide.setup+(projects.endpoint()?'\n本机工具目录 '+projects.endpoint()+'/v1/catalog':''):guide.manual);
      send('notice','已复制。粘贴到 Muse 对话发送即可，不会自动执行任务。');
    }
    if(action==='browser'&&!test)shell.openExternal('https://muse.ai/');
    if(action==='reload')web.loadURL('https://muse.ai/').catch(()=>{});
  });
  await projects.updateSources().catch(()=>send('notice','技能来源启动扫描失败，请重新扫描。'))
  const installLocal=!checking&&(!test||process.argv.includes('--local-mcp'));
  const issues=installLocal?await projects.installLocal():[];
  await win.loadFile(path.join(__dirname,'panel.html'));
  projects.sync();
  if(!test&&!checking){
    layout();
    const mustShow=process.argv.includes('--configure')||process.argv.includes('--after-update')||!fs.existsSync(path.join(process.env.LOCALAPPDATA,'MuseConnector','token.sha256'));
    if(mustShow||!hideOnClose('startHidden'))win.show();
  }
  refreshDevices();devices?.start();
  if(issues.length)send('notice','本地 MCP 未能注册，请检查服务配置或同名冲突：'+issues.join('、'));
  if(!test&&!checking){
    try{await require('./muse-theme.cjs').followSystem(remote.cookies)}
    catch{send('notice','网页主题未同步，可在 Muse 通用设置中选择跟随系统。')}
  }
  const load=web.loadURL(test?'about:blank':'https://muse.ai/').catch(e=>console.log(e.message));
  if(receipts)load.then(()=>receipts.recover(projects.routes()));
  if(checking)return require('./check-threads.cjs')({web,local,win,load});
  if(test){
    smokeAppData=path.join(app.getPath('userData'),'fixture');
    const authDirectory=path.join(smokeAppData,'MuseConnector');
    fs.mkdirSync(authDirectory,{recursive:true});
    smokeToken=randomBytes(32).toString('hex');
    fs.writeFileSync(path.join(authDirectory,'token.sha256'),createHash('sha256').update(smokeToken).digest('hex'));
    projects.current().root=require('node:fs').mkdtempSync(path.join(require('node:os').tmpdir(),'MuseReview-'));
    projects.current().folders=[projects.current().root];
    projects.current().mode='smart';
    projects.sync();
    setTimeout(()=>app.exit(2),150000);
    win.setSize(960,600);
  }
  const pairKey=path.join(process.env.LOCALAPPDATA,'MuseConnector','token.sha256');
  if(!test&&!checking&&devices){
    pairing=require('./pairing.cjs').create({electron:require('electron'),win,dir:app.getPath('userData'),key:pairKey,
      showChat:async message=>{
        libraryOpen=false;send('library',false);chat.setVisible(true);win.show();win.focus()
        if(!message||web.isDestroyed()||!web.getURL().startsWith('https://muse.ai/'))return false
        // Only prefill an empty editor. Never send or read a user's draft.
        return web.executeJavaScriptInIsolatedWorld(1001,[{code:'('+function(text){
          if(location.origin!=='https://muse.ai')return false
          const boxes=[...document.querySelectorAll('textarea')].filter(el=>el.getClientRects().length)
          const box=boxes[0]
          if(boxes.length!==1||box.disabled||box.readOnly||box.value!=='')return false
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(box,text)
          box.dispatchEvent(new Event('input',{bubbles:true}))
          box.focus()
          return box.value===text
        }.toString()+')('+JSON.stringify(message)+')'}]).catch(()=>false)
      },
      getView:()=>devices.view(),ready:()=>!!worker?.connected&&!worker.stopping&&!worker.initializing,
      start:()=>{if(!closing&&!worker&&fs.existsSync(pairKey))toggle()},stop:stopWorker,
      occupied:()=>!!(pending||queue.size||active.size||busy||worker?.stopping||worker?.initializing)});
    if(pairing.needed()){win.show();pairing.open()}
  }
  if(projects.autoConnect()&&(test||fs.existsSync(pairKey)))toggle();
  if(update){
    await update('started');
    setTimeout(()=>{if(!win.isDestroyed()&&projects.general().autoUpdate!==false)void update('auto')},12000).unref();
  }
  if(test){
    const child=worker;
    child.once('message',async r=>{
      await load;
      const base='http://127.0.0.1:'+smokePort+'/v1/';
      const token=smokeToken;
      const response=await fetch(base+'catalog',{redirect:'error',headers:{Authorization:'Bearer '+token}});
      const result=await response.json();
      const ui=js=>local.executeJavaScript(js);
      if(process.argv.includes('--multi-smoke')){
        const initialSmokeKey=projects.current().key;
        try{
          await require('./residents-smoke.cjs')({projects,change,ui,base,token,online});
        }finally{
          await stopWorker();
          const dir=projects.find(initialSmokeKey)?.root;
          if(dir&&path.dirname(dir)===require('node:os').tmpdir()&&/^MuseReview-[a-zA-Z0-9]{6}$/.test(path.basename(dir)))
            fs.rmSync(dir,{recursive:true,force:true});
          win.close();
        }
        return;
      }
      if(installLocal){
        const expected=require('../MCP/catalog.cjs').configs.map(s=>s.id);
        if(projects.servers().length!==expected.length||projects.servers().some(s=>s.allowed.length)||result.tools.some(t=>/^mcp_(background|light|rdp)__/.test(t.name.slice(projects.current().key.length+2))))throw Error('unexpected desktop grants');
        const waitUI=async expr=>{
          for(let i=0;i<80;i++){if(await ui(expr))return;await new Promise(resolve=>setTimeout(resolve,50))}
          throw Error(expr)
        };
        await ui("document.getElementById('library').click()");
        await waitUI('!libraryPage.hidden');
        await ui('document.querySelector("#tabs [data-tab=mcp]").click()');
        await waitUI('serverList.querySelectorAll("details").length==='+expected.length+' && !serverList.querySelector("input")');
        await ui('projects.querySelector(".chosen").dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true}));document.getElementById("menuDetails").click()');
        await waitUI('!projectEditor.hidden');
        await ui('document.querySelector("#tabs [data-tab=mcp]").click()');
        await waitUI('serverList.querySelectorAll("input").length==='+projects.servers().reduce((n,s)=>n+s.tools.length,0)+' && !serverList.querySelector("input:checked")');
        await ui('document.getElementById("done").click()');
        await waitUI('libraryPage.hidden');
        console.log('PASS settings + project MCP lists, no project grants',expected.join(','));

      }
      if(process.argv.includes('--skill-sources')){
        try{await require('./skill-source-smoke.cjs')(ui,projects.current().root,base,token)}
        catch(e){console.error(e.message);app.exit(1);return}
      }
      console.log('ready event',response.status,result.tools.length,result.mode);
      if(process.argv.includes('--project-only')){
        projects.current().history=[{name:'fixture',state:'saved',at:Date.now()}];
        projects.sync();
      }else{
      await require('./mode-smoke.cjs')(ui,token,base,projects.current().root,async key=>{
        const id=projects.current().key;
        worker.send({decision:{projectKey:id,[key]:true}});
        if(key==='revokePython'){
          for(let i=0;i<120&&pythonGrants.has(id);i++)await new Promise(r=>setTimeout(r,50));
          if(pythonGrants.has(id))throw Error('Python grant still active');
        }
      },projects.current().key+'__');
      await require('./word-smoke.cjs')(ui,token,projects.current().root,base,projects.current().key+'__');
      await ui("document.getElementById('library').click()");
      await new Promise(resolve=>setTimeout(resolve,250));
      console.log('LIBRARY',await ui("JSON.stringify([libraryPage.hidden,skills.children.length,mode.value])"));
      await stopWorker();
      try{await require('./mcp-smoke.cjs')(ui,token,base,projects.current().key+'__')}catch(e){console.error('MCP Error:',e.message);win.close();app.exit(1);return}
      await ui("document.getElementById('done').click()");
      await new Promise(resolve=>setTimeout(resolve,250));
      console.log('RETURN',await ui('libraryPage.hidden'));
      }
      const beforeEdit=worker;
      await require('./project-ui-smoke.cjs')(ui,async()=> (await (await fetch(base+'catalog',{headers:{Authorization:'Bearer '+token}})).json()).skills.length);
      if(!worker||worker!==beforeEdit)throw Error('listener changed during project edit');
      for(let i=0;i<100&&!await ui("document.getElementById('state').classList.contains('active')");i++)await new Promise(r=>setTimeout(r,50));
      if(!worker||!await ui("document.getElementById('state').classList.contains('active')"))throw Error('close test offline');
      const fixture=projects.current().root;
      const {pythonDirectory}=await import('./project-python.mjs');
      win.once('closed',()=>{
        if(worker)throw Error('worker still active');
        console.log('PASS close stops connected worker');

      const envDir=pythonDirectory(fixture);
      if(path.dirname(fixture)===require('node:os').tmpdir()&&path.basename(fixture).startsWith('MuseReview-')&&
         path.dirname(envDir)===path.join(__dirname,'.python-local','projects')&&/^[a-f0-9]{32}$/.test(path.basename(envDir))&&
         fs.existsSync(envDir)&&fs.realpathSync(envDir)===envDir)fs.rmSync(envDir,{recursive:true,force:true});
        fs.rmdirSync(fixture);
      });
      win.close();
    });
  }
});
if(test)process.on('unhandledRejection',e=>{console.error('Error:',e);win?.close();app.exit(1)});







