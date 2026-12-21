const {app,BrowserWindow,WebContentsView,ipcMain,shell,session,clipboard}=require('electron');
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
let win,chat,worker,projects,pending;
let smokeToken,smokeAppData;
const queue=new Map(),active=new Map();
let resize,expanded=false,reviewing=false,libraryOpen=false,closing=false;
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
function syncQueue(){
  pending=queue.values().next().value;
  send('queue',Array.from(queue.values(),({name,running})=>({name,running:!!running})));
}
function updateDraft(r){
  if(r.state==='pythonAccess')return send('pythonAccess',r.granted);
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
    const p=projects.current();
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
app.on('second-instance',()=>win?.show());
const send=(kind,data)=>{if(win&&!win.isDestroyed())win.webContents.send('update',{kind,data})};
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
  if(!fs.statSync(projects.current().root,{throwIfNoEntry:false})?.isDirectory()){
    send('state','failed');send('notice','项目目录不可用，请重新选择文件夹。');return;
  }
  const child=worker=fork(path.join(__dirname,'../gateway/gateway.js'),['--skills','--inbox','--desktop-mcp'],{
    execPath:'node.exe',windowsHide:true,silent:true,env:{...process.env,...(smokeAppData?{LOCALAPPDATA:smokeAppData}:{}),MUSE_PROJECT:projects.current().root,MUSE_FOLDERS:JSON.stringify(projects.current().folders),MUSE_MODE:projects.current().mode,MUSE_BACKUP:path.join(app.getPath('userData'),'.undo'),MUSE_ENABLED:JSON.stringify(projects.current().enabled),GATEWAY_PORT:test?smokePort:'4097'}});
  send('state','connecting');
  child.send({customSkills:projects.customSkills(),servers:projects.servers().filter(s=>s.allowed.length).map(s=>({...s,tools:s.tools.filter(t=>s.allowed.includes(t.name))}))});
  child.stdout.resume();child.stderr.resume();
  child.on('message',r=>{
    if(worker!==child)return;
    if(r.updated)return;
    if(r.delivery)return updateDraft(r.delivery);
    if('ready' in r){
      send('state',r.ready?'online':'failed');
      if(!r.ready)child.kill();
    }else {projects.record(r);send('event',r)}
  });
  child.on('error',()=>send('state','failed'));
  child.on('close',()=>{
    if(worker!==child)return;
    worker=null;
    for(const item of [...queue.values(),...active.values()])updateDraft({...item,state:'cancelled'});
    send('state',child.stopping?'off':'failed');
    if(!child.stopping)send('notice','连接失败，请检查项目目录、连接配置和 4097 端口。');
  });
}
app.whenReady().then(async()=>{
  win=new BrowserWindow({width:1340,height:860,minWidth:960,minHeight:600,paintWhenInitiallyHidden:true,show:!test&&!checking,autoHideMenuBar:true,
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
    const dock=reviewing?Math.max(164,Math.ceil(height*(expanded?.78:.25))):0;
    chat.setBounds({x:292,y:0,width:width-292,height:height-dock});
    send('dock',dock);
  };
  resize();win.on('resize',resize);
  const web=chat.webContents;
  web.setWindowOpenHandler(()=>{send('notice','弹窗已拦截，可在浏览器中继续');return {action:'deny'}});
  web.on('will-navigate',(e,url)=>{if(new URL(url).origin!=='https://muse.ai'){e.preventDefault();send('notice','跨站登录请使用浏览器入口')}});
  web.on('did-fail-load',(_e,code,_d,_url,main)=>{if(main&&code!==-3)send('notice','网页未载入，请重试或打开浏览器')});
  win.on('close',event=>{
    if(!worker)return;
    event.preventDefault();
    if(closing)return;
    closing=true;
    stopWorker().then(()=>{if(!win.isDestroyed())win.close()});
  });
  win.on('closed',()=>{projects?.dispose();projects?.persist();if(!web.isDestroyed())web.close();app.quit()});
  let busy=false;
  const threadWeb=checking&&test?{getURL:()=> 'https://muse.ai/',executeJavaScriptInIsolatedWorld:(...args)=>web.executeJavaScriptInIsolatedWorld(...args)}:web;
  let paused=null;
  function updateWorker(child,update,extra={}){
    return new Promise((resolve,reject)=>{
      const fail=()=>{cleanup();reject(Error('工具更新失败，请重新连接。'))};
      const ack=r=>{if(r.updated===update){cleanup();resolve()}};
      const timer=setTimeout(()=>{child.kill();fail()},15000);
      function cleanup(){clearTimeout(timer);child.off('message',ack);child.off('close',fail)}
      child.on('message',ack);child.once('close',fail);
      child.send({update,...extra});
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
  projects=require('./projects.cjs')({test:test||checking,win,web:threadWeb,send,onSkillChange,stop:async()=>{
    if(!worker||worker.stopping)return;
    const child=worker;
    await updateWorker(child,'pause');
    paused=child;
    for(const item of [...queue.values(),...active.values()])updateDraft({...item,state:'cancelled'});
  }});
  async function change(action,value){
    try{
      await projects.change(action,value);
      if(worker&&!worker.stopping&&(action==='setting'||sourceActions.includes(action))&&projects.current())
        await updateWorker(worker,'skills',{enabled:projects.current().enabled,customSkills:projects.customSkills()});
    }finally{
      const child=paused;
      paused=null;
      if(child&&worker===child&&!child.stopping){
        const p=projects.current();
        if(!p)await stopWorker();
        else{
          await updateWorker(child,'reload',{env:{MUSE_PROJECT:p.root,MUSE_FOLDERS:JSON.stringify(p.folders),MUSE_MODE:p.mode,MUSE_ENABLED:JSON.stringify(p.enabled)},
            customSkills:projects.customSkills(),servers:projects.servers().filter(s=>s.allowed.length).map(s=>({...s,tools:s.tools.filter(t=>s.allowed.includes(t.name))}))});
          send('state','online');
        }
      }
    }
  }
  const deferred=[];
  function complete(){busy=false;deferred.shift()?.()}
  ipcMain.on('action',function handle(e,action,value){
    if(e.sender!==local||e.senderFrame!==local.mainFrame)return;
    if(action==='networkStatus'){
      const exe=path.join(process.env.ProgramFiles,'Tailscale','tailscale.exe');
      const run=args=>new Promise(resolve=>require('node:child_process').execFile(exe,args,{windowsHide:true,timeout:5000,maxBuffer:2097152},(err,out)=>resolve(err?'':out)));
      Promise.all([run(['status','--json']),run(['serve','status'])]).then(([status,serve])=>{
        send('network',require('./connection-settings/index.cjs').parseStatus(status,serve));
      });return;
    }
    if(action==='openLogs'){if(!test)shell.openPath(path.join(__dirname,'../gateway/logs'));return}
    if(action==='copyEndpoint'){
      let url;try{url=require('./connection-settings/index.cjs').normalizeUrl(value)}catch{return send('notice','请检查地址。')}
      if(url&&!test)clipboard.writeText(url+'/v1/catalog');
      send('notice',url?'已复制工具目录地址。':'请先填写连接地址。');return;
    }
    if(action==='undo'){
      if(!busy&&worker?.connected&&!pending&&projects.current().mode!=='read')worker.send({decision:{undo:value,folder:projects.current().folders.indexOf(projects.current().history?.find(t=>t.id===value)?.folderRoot)+1||1}});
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
      if(worker?.connected)worker.send({decision:{revokeDiagnosis:true}});
      return;
    }
    if(action==='revokePython'){
      if(worker?.connected)worker.send({decision:{revokePython:true}});
      return;
    }
    if(action==='cancelTerminal'){
      if(worker?.connected&&active.has(value)){
        worker.send({decision:{cancel:value}});
      }
      return;
    }
    if(['accept','reject','rememberTerminal'].includes(action)){
      if(busy){send('reviewBusy');return}
      if(worker?.connected&&!worker.stopping&&pending&&pending.id===value&&!pending.running){
        const remember=action==='rememberTerminal'&&['terminal','mcp'].includes(pending.kind)?pending.grant:undefined;
        if(action==='rememberTerminal'&&!remember)return;
        const approve=action!=='reject';
        dismissReview();
        pending.running=approve;
        syncQueue();
        worker.send({decision:{id:value,sha256:pending.sha256,approve,remember}});
      }
      return;
    }
    if(action==='library'||action==='done'){
      if(reviewing)return;
      libraryOpen=action==='library';chat.setVisible(!libraryOpen);send('library',libraryOpen?(value||'skills'):false);return;
    }
    if(busy){deferred.push(()=>handle(e,action,value));return}
    if(action==='toggle'){
      if(!projects.current())return send('notice','请先新建项目。');
      if(!worker && !require('node:fs').lstatSync(projects.current().root,{throwIfNoEntry:false})?.isDirectory())return send('notice','目录已变更，请重新选择。');
      toggle();return;
    }
    if(['mcpSave','mcpDelete','mcpTool','mcpEnable','mcpDisable'].includes(action)){
      busy=true;
      change(action,value).catch(()=>send('notice','未保存。请核对 JSON、程序路径、环境变量、工具清单与服务可用性。')).finally(()=>{send('mcpDone',true);complete()});
      return;
    }
    if(libraryOpen&&!reviewing&&['scan','openThread'].includes(action)){
      libraryOpen=false;chat.setVisible(true);send('library',false);
    }
    if(action==='scan'){
      projects.change(action).catch(()=>send('threadNotice','网页暂时不可用，请输入标题收藏。'));
      return;
    }
    if(sourceActions.includes(action)||['pickFolders','saveProject','saveConnection','openSkillSource'].includes(action)){
      busy=true;
      change(action,value).catch(e=>send(action==='saveProject'?'saveError':'notice',e.message)).finally(complete);return;
    }
    if(['remove','select','folder','setting','mode','pin','manual','unpin','openThread'].includes(action)){
      busy=true;

      change(action,value).then(()=>{if(['select','remove'].includes(action)){libraryOpen=true;chat.setVisible(false);send('library',projects.current()?'project':'new')}}).catch(()=>send(['pin','scan','openThread'].includes(action)?'threadNotice':'notice','操作未完成，请确认网页已加载并展开旁聊后重试。')).finally(complete);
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
  if(issues.length)send('notice','本地 MCP 未能注册，请检查服务配置或同名冲突：'+issues.join('、'));
  const load=web.loadURL(test?'about:blank':'https://muse.ai/').catch(e=>console.log(e.message));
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
  if(projects.autoConnect())toggle();
  if(test){
    const child=worker;
    child.once('message',async r=>{
      await load;
      const base='http://127.0.0.1:'+smokePort+'/v1/';
      const token=smokeToken;
      const response=await fetch(base+'catalog',{redirect:'error',headers:{Authorization:'Bearer '+token}});
      const result=await response.json();
      const ui=js=>local.executeJavaScript(js);
      if(installLocal){
        const expected=require('../MCP/catalog.cjs').configs.map(s=>s.id);
        if(projects.servers().length!==expected.length||projects.servers().some(s=>s.allowed.length)||result.tools.some(t=>/^mcp_(background|light|rdp)__/.test(t.name)))throw Error('unexpected desktop grants');
        const waitUI=async expr=>{
          for(let i=0;i<80;i++){if(await ui(expr))return;await new Promise(resolve=>setTimeout(resolve,50))}
          throw Error(expr)
        };
        await ui("document.getElementById('library').click()");
        await waitUI('!libraryPage.hidden');
        await ui('document.querySelector("#tabs [data-tab=mcp]").click()');
        await waitUI('serverList.querySelectorAll("details").length==='+expected.length+' && !serverList.querySelector("input")');
        await ui('projects.querySelector(".chosen").click()');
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
      await require('./mode-smoke.cjs')(ui,token,base,projects.current().root);
      await require('./word-smoke.cjs')(ui,token,projects.current().root,base);
      await ui("document.getElementById('library').click()");
      await new Promise(resolve=>setTimeout(resolve,250));
      console.log('LIBRARY',await ui("JSON.stringify([libraryPage.hidden,skills.children.length,mode.value])"));
      await stopWorker();
      try{await require('./mcp-smoke.cjs')(ui,token,base)}catch(e){console.error('MCP Error:',e.message);win.close();app.exit(1);return}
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







