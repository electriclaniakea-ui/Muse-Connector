const {ipcRenderer}=require('electron');
window.addEventListener('DOMContentLoaded',()=>{
  const $=id=>document.getElementById(id);
  document.querySelectorAll('button').forEach(b=>b.onclick=()=>ipcRenderer.send('action',b.id));
  const split=$('projectSplit'),list=$('projects'),splitKey='muse.connector.projectHeight';
  let preferred=0,drag=null;
  try{preferred=Number(localStorage.getItem(splitKey))||0}catch{}
  function sizeList(){
    if(!split.offsetWidth)return;
    const min=46,max=Math.max(min,list.offsetHeight+$('threadsPanel').parentElement.clientHeight-90);
    list.classList.toggle('sized',preferred>0);
    list.style.setProperty('--listHeight',Math.min(max,Math.max(min,preferred))+'px');
    for(const [key,value] of Object.entries({min,max,now:list.offsetHeight}))split.setAttribute('aria-value'+key,value);
  }
  function rememberHeight(){
    preferred=preferred?list.offsetHeight:0;
    try{localStorage.setItem(splitKey,String(preferred))}catch{}
  }
  split.onpointerdown=e=>{
    if(e.button!==0||drag)return;
    drag={id:e.pointerId,y:e.clientY,height:list.offsetHeight};
    split.setPointerCapture(e.pointerId);
    document.documentElement.classList.add('dragSplit');split.classList.add('dragging');
  };
  split.onpointermove=e=>{
    if(drag?.id!==e.pointerId)return;
    preferred=Math.max(1,drag.height+e.clientY-drag.y);sizeList();
  };
  split.onlostpointercapture=()=>{
    drag=null;document.documentElement.classList.remove('dragSplit');split.classList.remove('dragging');rememberHeight();
  };
  split.ondblclick=()=>{preferred=0;sizeList();rememberHeight()};
  split.onkeydown=e=>{
    if(!['ArrowUp','ArrowDown'].includes(e.key))return;
    e.preventDefault();preferred=list.offsetHeight+(e.key==='ArrowDown'?16:-16);sizeList();rememberHeight();
  };
  new ResizeObserver(sizeList).observe(document.querySelector('aside'));
  window.addEventListener('resize',sizeList);
  const themeKey='muse.connector.appearance';
  const systemDark=window.matchMedia?.('(prefers-color-scheme: dark)');
  let appearance='system';
  try{
    const stored=window.localStorage.getItem(themeKey);
    if(['light','dark','system'].includes(stored))appearance=stored;
  }catch{}
  ipcRenderer.send('action','appearance',appearance);
  function paintTheme(){
    const palette=appearance==='system'?(systemDark?.matches?'dark':'light'):appearance;
    document.documentElement.dataset.palette=palette;
    for(const input of $('appearance').querySelectorAll('input'))input.checked=input.value===appearance;
    $('appearanceStatus').textContent=appearance==='system'?'当前系统外观为'+(palette==='dark'?'深色':'浅色')+'。':'';
  }
  $('appearance').onchange=e=>{
    if(!e.target.checked||!['light','dark','system'].includes(e.target.value))return;
    appearance=e.target.value;
    ipcRenderer.send('action','appearance',appearance);
    paintTheme();
    try{window.localStorage.setItem(themeKey,appearance)}
    catch{$('appearanceStatus').textContent='外观已切换，但无法保存到本机。'}
  };
  systemDark?.addEventListener('change',()=>{if(appearance==='system')paintTheme()});
  paintTheme();
  const action=(name,value)=>ipcRenderer.send('action',name,value);
  const button=(label,name,value)=>{
    const el=document.createElement('button');
    el.textContent=label;el.title=label;el.onclick=()=>action(name,value);return el;
  };
  $('cancel').onclick=()=>{$('picker').hidden=true;$('feedback').textContent=''};
  let probeTimer,probe;
  function folderTotal(p){return p.locations?.reduce((n,l)=>n+l.folders.length,0)??p.folders.length}
  function drawLinks(p){
      $('pinned').replaceChildren(...p.threads.filter(name=>!p.threadLinks?.some(t=>t.title===name)).map(name=>{
        const row=document.createElement('div');row.className='row';
        row.append(button(name,'openThread',name),button('×','unpin',name));return row;
      }));
      for(const item of p.threadLinks||[]){
        const row=document.createElement('div'),target={key:p.key,id:item.id};
        row.className='row';
        const copy=button('复制编号','copyConnectorId',item.connectorId);
        copy.title=item.connectorId;
        row.append(button(item.title,'openLink',target),copy,button('×','unlinkThread',target));
        const state=item.receipt?.state;
        const labels={queued:'等待发送',busy:'旁聊忙或有草稿，未发送',sent:'已发送，等待回执',unknown:'发送结果待核对',saved:'Muse 已确认保存',failed:'Muse 保存失败',unavailable:'未发送，请核对旁聊'};
        const status=document.createElement('div'),note=document.createElement('small');
        status.className='row';
        const detail=item.receipt?.detail;
        const progress={locating:'正在定位旁聊',opening:'正在唤醒 Muse',editor:'正在等待输入框'};
        const failure={locating:'未找到唯一旁聊，请检查登录和标题',opening:'旁聊打开失败',editor:'输入框未就绪',send:'没有找到发送键'};
        note.textContent=(state==='queued'?progress[detail]:state==='unavailable'?failure[detail]:null)||labels[state]||'暂无单条保存回执';
        status.append(note);
        if(state==='saved'&&(item.receipt.version||0)<3){
          status.append(button('登记设备路由','syncRoute',{...target,upgrade:true}));
        }else if(!['saved','queued'].includes(state)){
          status.append(button(['sent','unknown'].includes(state)?'查回执':state?'重试发送':'发送编号','syncRoute',target));
        }
        $('pinned').append(row,status);
      }
      for(const t of p.sharedChats||[]){
        const row=document.createElement('div');
        row.className='row';
        const target={key:p.key,id:t.id,title:t.title,deviceId:t.deviceId};
        const open=button(t.title,'openShared',target);
        open.title=t.title+' · '+(device?.devices.find(d=>d.id===t.deviceId)?.name||'共享旁聊');
        row.append(open);
        if(t.connectorId)row.append(button('复制编号','copyConnectorId',t.connectorId));
        if(t.own)row.append(button('×','removeBookmark',target));
        $('pinned').append(row);
      }
  }
  let request=0,items=[],adding=false;
  function filterThreads(){
    const query=$('threadSearch').value.trim().toLowerCase();
    let count=0;
    for(const row of $('choices').children){
      row.hidden=!row.dataset.title.includes(query);
      if(row.hidden)row.firstChild.checked=false;
      else count++;
    }
    $('confirmAdd').disabled=adding||!$('choices').querySelector('input:checked');
    $('pickStatus').textContent=count?count+' 个旁聊 · '+current().name:'没有匹配的旁聊';
  }
  $('threadSearch').oninput=filterThreads;
  $('choices').onchange=filterThreads;
  $('picker').onkeydown=e=>{if(e.key==='Escape')$('cancel').click()};
  $('scan').onclick=$('refreshThreads').onclick=()=>{
    adding=false;items=[];
    $('picker').hidden=false;
    $('choices').replaceChildren();
    $('threadSearch').value='';
    $('threadSearch').focus();
    $('confirmAdd').disabled=true;
    $('pickStatus').textContent='正在读取旁聊…';
    action('scan',{key:current().key,request:++request});
  };
  $('confirmAdd').onclick=()=>{
    const input=$('choices').querySelector('input:checked');
    if(!input||adding)return;
    adding=true;
    $('confirmAdd').disabled=true;
    $('pickStatus').textContent='正在添加…';
    action('addThread',{key:current().key,index:Number(input.value),request});
  };
  let demo,model,editingKey,creating=false,folders=[],detected='';
  let globalSettings=true;
  const current=()=>model.projects[model.active]||{name:'',root:'',folders:[],threads:[],enabled:[],mode:'smart',servers:[]};
  function drawSources(sources){
    const host=$('skillSources')
    host.hidden=$('addSkillSources').hidden=!globalSettings
    host.replaceChildren()
    if(!globalSettings)return
    const info=document.createElement('small')
    info.textContent='自定义来源 · '+sources.length+'　可多选单个技能或集合目录，自动查找五层子目录。'
    host.append(info)
    for(const item of sources){
      const section=document.createElement('section')
      const title=document.createElement('div'),meta=document.createElement('small')
      title.textContent=item.root
      title.className='sourceRoot'
      meta.textContent=(item.enabled?'已发现 '+item.count+' 个技能':'已停用')+(item.error?' · '+item.error:'')
      if(item.error)meta.style.color='var(--warn)'
      const row=document.createElement('div')
      row.className='sourceActions'
      const remove=buttonLocal('移除',()=>{
        remove.textContent='确认移除来源'
        remove.onclick=()=>action('removeSkillSource',item.id)
      })
      remove.title='仅移除来源与关联，不删除磁盘文件'
      const rescan=button('扫描','rescanSkillSource',item.id)
      rescan.disabled=!item.enabled
      row.append(button(item.enabled?'停用':'启用','toggleSkillSource',item.id),rescan,button('打开目录','openSkillSource',item.id),remove)
      section.append(title,meta,row)
      host.append(section)
    }
  }
  function renderAccess(){
    const data=model,p=current();
    $('folderMcp').hidden=$('editor').hidden=!globalSettings;
    $('refreshSkills').hidden=!globalSettings;
    $('sourcesGroup').hidden=!globalSettings;
    drawSources(data.skillSourceStatus||[]);
    $('sourcesGroup').querySelector('summary').textContent='技能来源 · '+(data.skillSourceStatus||[]).length;
    $('libProject').textContent=globalSettings?'全局设置':creating?'创建后可配置项目权限':'项目设置 · '+p.name;
    $('skillHint').textContent=globalSettings?'这里列出本机发现的技能。请在项目中选择要提供给 Muse 的技能。':'仅勾选的技能会在此项目连接时提供给 Muse。';
    $('mcpHint').textContent=globalSettings?'在此添加和维护共享服务，保存后到各项目中授权。测试连接使用当前项目的主目录。':'仅勾选项可用。只读停用，全部提问逐次审批，智能批准可限时授权，全部允许直接调用。';
          renderServers(globalSettings?data.catalog.map(server=>({...server,allowed:[]})):p.servers||[]);
      toolLabels={list_files:'查找文件',search_files:'检索文本',read_file:'读取资料',read_many:'批量读取',edit_files:'编辑文件',create_document:'新建文档',inspect_environment:'环境检查',run_python:'Python 计算',run_javascript:'JavaScript 计算',analyze_table:'分析表格',task_status:'查询进度'};
      const enabled=k=>p.enabled.includes(k);
      const skills=data.available;
      const total=skills.filter(v=>enabled(v.name)).length;
      $('counts').textContent=total+' 项技能 · '+(p.servers||[]).filter(s=>s.allowed.length).length+' 个服务';
      $('skillTitle').textContent=globalSettings?'已发现 '+skills.length+' 个技能':'Skills · '+total+' 已启用';
      for(const [id,items] of [['skills',skills]]){
        $(id).replaceChildren(...items.map(({name,label,description,source,resources})=>{
          const row=document.createElement('label'),input=document.createElement('input');
          const text=document.createElement('div'),detail=document.createElement('small');
          text.textContent=label;detail.textContent=(source?source+' · ':'')+description;text.append(detail);
          row.title=[name,label,source,description].join(' ');input.type='checkbox';input.checked=enabled(name);
          input.onchange=()=>{input.checked=!input.checked;action('setting',name)};
          row.append(text);if(!globalSettings)row.append(input);
          const card=document.createElement('div');
          card.className='skillCard';card.append(row);
          card.title=[row.title,...(resources||[])].join(' ');
          const files=document.createElement(resources?.length?'details':'div');
          files.className='files';
          if(resources?.length){
            const title=document.createElement('summary');
            title.textContent='查看资源 · '+resources.length+' 个文件';
            files.append(title);
            for(const file of resources){
              const line=document.createElement('div');
              line.textContent=file;files.append(line);
            }
          }else files.textContent=resources?'仅说明文档':'资源暂不可用';
          card.append(files);return card;
        }));
      }
      filter();
  }
  const buttonLocal=(label,fn)=>{
    const el=document.createElement('button');el.textContent=label;el.onclick=fn;return el;
  };
  let device,confirmOff=0,renameTimer,manualSeq=0,manualNode='',requestedSync=false;
  const deviceAction=(op,extra={})=>action('devices',{op,...extra});
  function deviceForm(){
    if(!device)return;
    if(document.activeElement!==$('deviceName')&&!renameTimer)$('deviceName').value=device.name;
    $('deviceDisable').textContent='关闭同步';confirmOff=0;
  }
  function saveDeviceName(){
    clearTimeout(renameTimer);renameTimer=null;
    if(!device)return;
    const name=$('deviceName').value.trim();
    if(!name){if(document.activeElement!==$('deviceName'))$('deviceName').value=device.name;return}
    if(name!==device.name)deviceAction('rename',{name});
  }
  $('deviceName').oninput=e=>{
    clearTimeout(renameTimer);renameTimer=null;
    if(!e.isComposing)renameTimer=setTimeout(saveDeviceName,450);
  };
  $('deviceName').onblur=saveDeviceName;
  $('deviceName').onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)e.target.blur()};
  $('deviceRun').onclick=()=>{requestedSync=true;deviceAction('run');action('networkStatus')};
  $('deviceDisable').onclick=()=>{
    if(Date.now()>confirmOff){
      confirmOff=Date.now()+8000;
      $('deviceDisable').textContent='确认关闭并清除远端缓存';
      setTimeout(()=>{if(Date.now()>=confirmOff)deviceForm()},8100);return;
    }
    deviceAction('disable');
  };
  function manualStep(){
    manualSeq++;manualNode='';
    $('manualHint').textContent='第 1 步，共 2 步。在另一台电脑的「我的设备」中复制本机地址，粘贴到这里。';
    $('manualUrl').readOnly=false;$('manualError').textContent='';
    $('manualNext').textContent='下一步';$('manualNext').disabled=false;
    $('manualCancel').textContent='取消';
  }
  $('manualAdd').onclick=()=>{
    manualStep();$('manualUrl').value='';$('manualDevice').showModal();$('manualUrl').focus();
  };
  $('manualDevice').onclose=()=>manualSeq++;
  $('manualCancel').onclick=()=>manualNode?manualStep():$('manualDevice').close();
  $('manualUrl').onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)$('manualNext').click()};
  $('manualNext').onclick=()=>{
    const address=$('manualUrl').value.trim();
    if(!address){$('manualError').textContent='请输入对方的地址。';return}
    $('manualError').textContent='';$('manualNext').disabled=true;$('manualUrl').readOnly=true;
    $('manualNext').textContent=manualNode?'正在同步…':'正在核对…';
    deviceAction('manual',{seq:++manualSeq,address:address.includes('://')?address:'https://'+address,node:manualNode});
  };
  function renderDevices(){
    if(!device)return;
    const local={id:device.id,name:device.name,online:device.devices.find(d=>d.id===device.id)?.online};
    const rows=[local,...device.devices.filter(d=>d.id!==device.id)];
    $('deviceList').replaceChildren(...rows.map(d=>{
      const row=document.createElement('div'),name=document.createElement('strong');
      const url=document.createElement('span'),status=document.createElement('small');
      row.className='deviceEntry';row.setAttribute('role','listitem');
      name.textContent=d.name+(d===local?'（本机）':'');name.title=d.id;name.style.userSelect='text';
      url.textContent=(d===local&&detected)||device.addresses?.[d.id]||'地址待更新';
      const ok=d.online===true;
      status.textContent=ok?'在线':'离线';
      if(ok)status.className='good';
      row.append(name,url,status);return row;
    }));
    $('manualAdd').disabled=!device.enabled||device.legacy;
    $('manualAdd').title=$('manualAdd').disabled?'请先启用自动发现':'';
    $('deviceRun').disabled=!!device.busy;
    $('deviceRun').textContent='恢复自动同步';
    $('deviceRun').hidden=!device.disabled;
    $('deviceDisable').hidden=!!device.disabled||!device.enabled;
    $('manualAdd').hidden=!!device.disabled||device.legacy===true;
  }
  function locations(item,host,others){
    for(const l of item.locations){
      if(others&&l.deviceId===device.id)continue;
      const name=device.devices.find(d=>d.id===l.deviceId)?.name||'设备';
      for(const folder of l.folders){
        const line=document.createElement('p');
        line.textContent=name+' · '+l.deviceId.slice(0,8)+'  '+folder;host.append(line);
      }
    }
  }
  function drawShared(){
    if(!device||!model)return;
    renderDevices();$('otherFolders').replaceChildren();
    if(!device.enabled||creating)return;
    const item=device.projects.find(x=>x.key===(current().workspaceKey||current().key));
    if(item)locations(item,$('otherFolders'),true);
  }
  function drawFolders(){
    $('folderCount').textContent=!creating&&current().folderless?folderTotal(current())+' 个目录':folders.length+' / 10';
    $('pickFolders').disabled=folders.length>=10;
    $('folderList').replaceChildren(...folders.map((folder,i)=>{
      const row=document.createElement('div'),text=document.createElement('span');
      row.className='row';text.textContent=(device?.enabled?device.name+'（本机） · ':'')+folder;
      row.append(text);
      row.append(buttonLocal('删除',()=>{
        if(!creating&&folders.length===1){$('libMessage').textContent='请先添加新文件夹，再删除最后一个目录。';return}
        folders.splice(i,1);drawFolders();autoSave();
      }));
      return row;
    }));
  }
  function editProject(create){
    creating=create;
    const p=current();
    const shared=!create&&!!p.folderless;
    $('projectName').readOnly=shared;
    $('projectName').value=create?'':p.name;
    $('folderHelp').hidden=shared;
    $('pickFolders').textContent=shared?'＋ 添加本机文件夹':'＋ 添加文件夹';
    drawShared();
    folders=create?[]:[...p.folders];
    $('overview').hidden=create||shared;
    $('saveProject').hidden=$('resetProject').hidden=!create;
    $('savedHint').hidden=create||shared;
    $('deleteBox').hidden=true;
    drawFolders();
  }
  function tab(id){
    const create=id==='new';
    if(create)id='project';
    if(!globalSettings&&(current().folderless||!['project','skills','mcp'].includes(id)))id='project';
    if(!globalSettings&&id==='project')editProject(create);
    $('libraryPage').classList.toggle('global',globalSettings);
    $('globalProjects').hidden=!globalSettings;
    $('projectEditor').hidden=globalSettings;
    for(const el of document.querySelectorAll('#tabs [data-tab]'))el.hidden=!globalSettings&&(create||current().folderless||!['project','skills','mcp'].includes(el.dataset.tab));
    renderAccess();
    for(const el of document.querySelectorAll('[data-page]'))el.hidden=el.dataset.page!==id;
    for(const el of document.querySelectorAll('[data-tab]'))el.classList.toggle('chosen',el.dataset.tab===id);
    $('pageTitle').textContent=create?'新建项目':({general:'常规',project:'项目详情',skills:'Skills',mcp:'MCP 服务',logs:'日志',network:'连接设置',guide:'协作说明',appearance:'外观',devices:'设备与同步',about:'关于'})[id];
    $('libMessage').textContent='';
    $('settingsContent').scrollTop=0;
    if(create){$('saveProject').textContent='创建项目';$('projectName').focus()}
    if(globalSettings&&id==='project')$('pageTitle').textContent='项目管理';
    if(id==='general'||id==='about')action('release','show');
    if(id==='devices'){action('networkStatus');deviceForm();drawShared();if(!device)$('deviceMessage').textContent='设备配置不可用，请检查本机数据目录。'}
    if(id==='network'){
      $('endpoint').value=model.endpoint||'';
      $('netStatus').textContent='检测中…';action('networkStatus');
    }
  }
  for(const el of document.querySelectorAll('[data-tab]'))el.onclick=()=>tab(el.dataset.tab);
  $('newGlobal').onclick=$('add').onclick=()=>action('library','new');
  $('library').onclick=()=>action('library','general');
  let savingKey='';
  function autoSave(){
    if(creating||globalSettings||!model?.projects.length||current().folderless||$('projectEditor').hidden||$('libraryPage').hidden)return;
    const name=$('projectName').value.trim(),p=current();
    if(!name||model.projects.some(item=>item!==p&&item.name.toLowerCase()===name.toLowerCase())){
      $('projectName').value=p.name;
      $('libMessage').textContent='名称为空或重复，已保留原名称。';
    }
    if($('projectName').value.trim()!==p.name||JSON.stringify(folders)!==JSON.stringify(p.folders)){
      const key=JSON.stringify([model.active,$('projectName').value,folders]);
      if(key===savingKey)return;
      savingKey=key;
      $('savedHint').textContent='保存中…';
      action('saveProject',{create:false,name:$('projectName').value,folders,active:model.active});
    }
  }
  document.addEventListener('click',e=>{
    if(e.target!==$('projectName')&&!$('projectName').closest('[data-page]').hidden)autoSave();
  },true);
  $('projectName').onblur=autoSave;
  $('projectName').onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)$('projectName').blur()};
  $('saveProject').onclick=()=>{
    if(!$('projectName').value.trim()||!folders.length){$('libMessage').textContent='请填写项目名称并添加至少一个文件夹。';return}
    action('saveProject',{create:creating,name:$('projectName').value,folders});
  };
  $('remove').onclick=()=>{
    $('deleteBox').hidden=false;
    $('deleteMessage').textContent='确认删除「'+current().name+'」？将停止此项目并移除项目记录和授权。磁盘文件、Muse 旁聊和全局配置会保留。';
    $('deleteBox').scrollIntoView({block:'nearest'});
  };
  $('deleteNo').onclick=()=>{$('deleteBox').hidden=true};
  $('deleteYes').onclick=()=>action('remove',model.active);
  $('resetProject').onclick=()=>creating?action('done'):tab('project');
  $('useDetected').onclick=()=>{$('endpoint').value=detected};
  $('copyEndpoint').onclick=()=>action('copyEndpoint',$('endpoint').value.trim());
  $('pairDevice').onclick=()=>action('pairDevice');
  const defaultOn=['autoConnect','rememberWindow','rememberRail','notifyDone','notifyReview','notifyPreview','autoUpdate'];
  const generalKeys=[...defaultOn,'loginStart','startHidden','closeToTray','minimizeToTray','quietFocus'];
  $('generalLogs').onclick=()=>action('openLogs');
  $('generalCheck').onclick=()=>action('release','check');
  $('generalInstall').onclick=()=>action('release','install');
  $('resetLayout').onclick=()=>{preferred=0;rememberHeight();sizeList();action('resetLayout')};
  for(const key of generalKeys)$(key).onchange=()=>action('general',{key,enabled:$(key).checked});
  $('saveConnection').onclick=()=>action('saveConnection',{endpoint:$('endpoint').value.trim()});
  function logRow(data){
    const row=document.createElement('li');
    row.textContent=(data.project?data.project+' · ':'')+new Date(data.t).toLocaleString()+' · '+(toolLabels[data.reason]||data.reason||data.path||'请求')+' · HTTP '+data.status+' · '+data.ms+' ms';
    return row;
  }
  const fillConfig=c=>{
    $('editor').open=true;$('config').value=JSON.stringify(c,null,2);
    $('config').focus();
  };
  const pickedMcp=new Set();
  let scanning=false;
  function updateMcpButtons(){
    $('mcpScan').disabled=$('mcpRescan').disabled=scanning;
    $('mcpImport').disabled=scanning||!pickedMcp.size||pickedMcp.size>16;
    $('mcpImport').textContent=pickedMcp.size>16?'每次最多选择 16 项':'测试并导入所选服务（'+pickedMcp.size+'）';
  }
  for(const name of ['mcpScan','mcpRescan','mcpImport'])$(name).onclick=()=>{
    $('mcpChanged').hidden=true;
    scanning=true;updateMcpButtons();
    $('mcpResults').textContent=name==='mcpImport'?'正在复核配置…':'正在选择或扫描目录…';
    action(name,[...pickedMcp]);
  };
  const scannedServers=new Map();
  function renderCandidates({rows,roots,results=[]}){
    pickedMcp.clear();
    scannedServers.clear();
    for(const r of rows)if(r.savedId)scannedServers.set(r.savedId,{source:r.source});
    for(const r of results)if(r.saved)scannedServers.set(r.id,{...scannedServers.get(r.id),status:r.status});
    rows=rows.filter(r=>!r.savedId);
    const count=rows.filter(r=>r.key).length;
    const failed=results.filter(r=>!r.saved);
    $('mcpRescan').hidden=false;
    $('mcpRoots').textContent=roots.join(' · ');
    $('mcpResults').textContent=[
      scannedServers.size?'已添加 '+scannedServers.size+' 个服务，展开下方服务查看详情。':'',
      count?'可新增 '+count+' 个服务。':'',
      failed.length?failed.length+' 个服务未保存。':'',
      ...failed.filter(f=>!rows.some(r=>r.key===f.key)).map(f=>f.id+' · '+f.status)
    ].filter(Boolean).join('\n')||(!rows.length?'未发现服务，请选择更具体的目录或手动配置。':'请展开查看扫描提示。');
    renderAccess();
    $('mcpConfirm').hidden=!rows.some(r=>r.key);
    $('mcpCandidates').replaceChildren(...rows.map(r=>{
      const box=document.createElement('article');
      if(r.key){
        const label=document.createElement('label'),check=document.createElement('input');
        check.type='checkbox';
        const parameters=document.createElement('details'),caption=document.createElement('summary');
        caption.textContent=r.config.type==='http'?'查看连接地址':'查看启动命令和参数';
        check.onchange=()=>{
          if(check.checked){pickedMcp.add(r.key);parameters.open=true}
          else pickedMcp.delete(r.key);
          updateMcpButtons();
        };
        label.append(check,r.config.id+' · '+r.note);
        const cmd=document.createElement('pre');
        cmd.textContent=JSON.stringify(r.config,null,2);
        const edit=document.createElement('button');
        edit.textContent='转到手动配置';edit.onclick=()=>fillConfig(r.config);
        const failure=failed.find(f=>f.key===r.key);
        if(failure)box.append(failure.status);
        parameters.append(caption,cmd,edit);
        box.append(label,r.source,parameters);
      }else{
        const details=document.createElement('details'),summary=document.createElement('summary');
        summary.textContent=r.source.split(/[\\/]/).slice(-2).join(' / ')+' · 扫描提示';
        details.append(summary,r.note,document.createElement('br'),r.source);
        box.append(details);
      }
      return box;
    }));
    updateMcpButtons();
  }
  $('demoConfig').onclick=()=>fillConfig(demo);
  $('stdioConfig').onclick=()=>fillConfig({id:'local',type:'stdio',command:demo.command,args:['C:/path/to/server.mjs','{project}'],env:[]});
  $('httpConfig').onclick=()=>fillConfig({id:'remote',type:'http',url:'http://127.0.0.1:3000/mcp'});
  $('mcpSave').onclick=()=>{
    try{JSON.parse($('config').value)}catch{$('libMessage').textContent='配置不是有效的 JSON，请检查双引号和路径。';return}
    $('mcpSave').disabled=true;
    action('mcpSave',$('config').value);
  };
  function renderServers(list){
    const host=$('serverList'),scope=globalSettings?'global':'project-'+(current().key||model.active);
    const focused=host.dataset.scope===scope&&host.contains(document.activeElement)?document.activeElement.dataset.focusKey:null;
    const opened=new Set(host.dataset.scope===scope?[...host.querySelectorAll('details[open]')].map(el=>el.dataset.id):[]);
    if(host.dataset.scope!==scope){$('serviceFilter').value='';$('serviceScope').setAttribute('aria-pressed','false')}
    $('serviceScope').hidden=globalSettings;
    host.dataset.scope=scope;
    $('mcpCount').textContent=globalSettings?'全局服务 · '+list.length:list.length+' 个服务 · 已授权 '+list.reduce((n,s)=>n+s.allowed.length,0)+' 个工具';
    $('serverList').replaceChildren(...list.map(({config,tools,allowed})=>{
      const {id,type}=config;
      const box=document.createElement('details'),title=document.createElement('summary');
      box.dataset.id=id;box.open=opened.has(id);
      const meta=document.createElement('span');
      meta.className=allowed.length?'meta enabled':'meta';
      meta.textContent=type+' · '+(globalSettings?tools.length+' 个工具':allowed.length+' / '+tools.length+' 已授权');
      title.append(id,meta);
      title.dataset.focusKey=id+':summary';
      const endpoint=document.createElement('p');
      endpoint.className='serverPath';endpoint.textContent=config.command||config.url;
      const edit=button('配置 / 刷新');edit.onclick=()=>fillConfig(config);
      const remove=button('移除');remove.onclick=()=>{
        remove.textContent='确认移除配置';
        remove.onclick=()=>action('mcpDelete',{id});
      };
      box.append(title,endpoint);
      const scan=globalSettings&&scannedServers.get(id);
      if(scan){
        meta.textContent+=scan.status?' · 本次已添加':' · 已添加';
        const info=document.createElement('p');
        info.textContent=scan.status||'此服务已存在，无需重复导入。';
        box.append(info);
        if(scan.source)info.append(document.createElement('br'),scan.source);
      }
      if(globalSettings)box.append(edit,remove);
      for(const t of tools){
        const label=document.createElement('label'),input=document.createElement('input');
        const text=document.createElement('div'),desc=document.createElement('small');
        text.textContent=t.name;desc.textContent=t.description;text.append(desc);
        label.title=t.description+'\n'+JSON.stringify(t.inputSchema);
        input.type='checkbox';input.checked=allowed.includes(t.name);
        input.dataset.focusKey=id+':tool:'+t.name;
        input.onchange=()=>{input.checked=!input.checked;action('mcpTool',{id,tool:t.name})};
        label.append(text);if(!globalSettings)label.append(input);box.append(label);
      }
      if(globalSettings)return box;
      const row=document.createElement('div'),enabled=allowed.length>0;
      row.className='mcpServiceRow';
      const toggle=button(enabled?'停用':'启用全部',enabled?'mcpDisable':'mcpEnable',{id});
      toggle.dataset.focusKey=id+':toggle';
      toggle.title=enabled?'停用本项目中 '+id+' 的所有已授权工具':'为本项目启用 '+id+' 的全部 '+tools.length+' 个工具';
      toggle.setAttribute('aria-label',toggle.title);
      toggle.disabled=!enabled&&!tools.length;
      row.append(box,toggle);
      return row;
    }));
    filterServers();
    if(focused)Array.from(host.querySelectorAll('[data-focus-key]')).find(el=>el.dataset.focusKey===focused)?.focus({preventScroll:true});
  }
  let root,toolLabels={},reviewId;
  const states={undone:'已恢复',partial:'部分写入，请核对文件',mcpRunning:'外部服务执行中，请勿重复提交',mcpFailed:'服务调用失败或定义已变，先核对执行结果再刷新服务',completed:'已完成，可由 Muse 查询',timeout:'计算超时，已终止',error:'计算失败或超出资源限制',invalidResult:'请返回字符串、数字或布尔值',tooLarge:'文本或产物超过任务上限',saved:'已保存并校验',rejected:'已拒绝',expired:'已过期',conflict:'文件已变化或同名，未覆盖',failed:'保存或校验失败，请检查文件',cancelled:'已断开，请核对目录'};
  let undoId;
  const tips={smart:'终端由 Cherry 审批。放行的命令以当前 Windows 用户权限直接运行，可访问项目外文件和网络。',ask:'每次业务操作前都询问，查询进度除外。',all:'本机终端首次可授权整个连接，之后直接执行。',read:'仅查阅与固定分析，不改文件或调用外部服务。'};
  $('mode').onchange=()=>{
    const next=$('mode').value;
    $('mode').value=$('mode').dataset.mode;
    action('mode',next);
  };
  $('undo').onclick=()=>action('undo',undoId);
  $('accept').onclick=()=>action('accept',reviewId);
  $('reject').onclick=()=>action('reject',reviewId);
  $('rememberTerminal').onclick=()=>action('rememberTerminal',reviewId);
  $('stopTerminal').onclick=()=>{
    $('stopTerminal').disabled=true;
    action('cancelTerminal',reviewId);
  };
  $('expandReview').onclick=()=>action('expandReview',reviewId);
  $('later').onclick=()=>action('deferReview',reviewId);
  $('reviewPage').oncancel=e=>{e.preventDefault();$('later').click()};
  const help={
    scan:'选择旁聊，点击确认添加。',
    toggle:'启动时自动连接。所有已关联项目自动可用，各项目独立审批，断开会撤销本次授权。',
    library:'常规、外观、项目、设备、连接、Skills、MCP、日志与更新。',
    add:'自定义项目名称，选择 1 至 10 个文件夹，保存后关联旁聊。',
    projects:'单击切换项目，右键查看详情或删除项目。',
    review:'打开队首请求，稍后处理会保留请求，十分钟后过期。',
    folder:'用文件资源管理器打开当前项目。',reload:'重新加载 Muse 网页。',browser:'在默认浏览器中打开 Muse。'
  };
  for(const [id,text] of Object.entries(help))$(id).dataset.help=text;
  let menuKey=null,requestedRemoval=null;
  function closeMenu(restore=false){
    const target=$('projects').querySelector('.menuTarget');
    target?.classList.remove('menuTarget');
    target?.setAttribute('aria-expanded','false');
    $('projectMenu').hidden=true;
    menuKey=null;
    if(restore)target?.focus({preventScroll:true});
  }
  function openMenu(event,el,item){
    event.preventDefault();
    closeMenu();hideHint();
    const menu=$('projectMenu'),rect=el.getBoundingClientRect();
    menuKey=item.key;
    $('menuDelete').hidden=!!item.folderless;
    $('menuProjectName').textContent=item.name;
    el.classList.add('menuTarget');
    el.setAttribute('aria-expanded','true');
    menu.hidden=false;
    const x=event.clientX||rect.left,y=event.clientY||rect.bottom;
    // Keep the menu inside the panel, outside the embedded Muse web view.
    const edge=document.querySelector('aside').getBoundingClientRect().right;
    menu.style.left=Math.max(6,Math.min(x,edge-menu.offsetWidth-7))+'px';
    menu.style.top=Math.max(6,Math.min(y,innerHeight-menu.offsetHeight-7))+'px';
    $('menuDetails').focus({preventScroll:true});
  }
  function useProjectMenu(deleting){
    const index=model.projects.findIndex(item=>item.key===menuKey);
    closeMenu();
    if(index<0)return;
    requestedRemoval=deleting?{key:model.projects[index].key,expires:Date.now()+10000}:null;
    if(index===model.active)action('library','project');
    else action('select',model.projects[index].key);
  }
  $('menuDetails').onclick=()=>useProjectMenu(false);
  $('menuDelete').onclick=()=>useProjectMenu(true);
  $('projectMenu').onkeydown=e=>{
    if(!['ArrowUp','ArrowDown','Home','End'].includes(e.key))return;
    e.preventDefault();
    const first=e.key==='Home'||(e.key!=='End'&&document.activeElement===$('menuDelete'));
    $(first?'menuDetails':'menuDelete').focus({preventScroll:true});
  };
  for(const type of ['pointerdown','focusin'])document.addEventListener(type,e=>{
    if(menuKey&&!$('projectMenu').contains(e.target))closeMenu();
  });
  $('projects').addEventListener('scroll',()=>closeMenu());
  window.addEventListener('resize',()=>closeMenu());
  window.addEventListener('blur',()=>closeMenu());
  // This overlay must never resize the scroll container or become a pointer target.
  let hintTimer,anchor;
  function hideHint(){
    clearTimeout(hintTimer);anchor=null;
    $('hint').classList.remove('active');
  }
  function hint(target,delay){
    const el=target?.closest?.('[data-help]');
    if(anchor===el)return;
    hideHint();
    if(!el||!el.dataset.help||el.id==='projects')return;
    anchor=el;
    hintTimer=setTimeout(()=>{
      if(anchor!==el||!el.isConnected||!el.getClientRects().length||document.documentElement.classList.contains('compact'))return;
      const tip=$('hint'),rect=el.getBoundingClientRect();
      tip.textContent=el.dataset.help;
      tip.classList.add('active');
      const h=tip.offsetHeight;
      tip.style.top=Math.max(6,rect.top>h+12?rect.top-h-7:Math.min(innerHeight-h-6,rect.bottom+7))+'px';
    },delay);
  }
  for(const [id,text] of Object.entries(help))$(id).setAttribute('aria-description',text);
  for(const type of ['mouseover','focusin'])document.addEventListener(type,e=>hint(e.target,type==='focusin'?0:450));
  for(const type of ['mouseout','focusout'])document.addEventListener(type,e=>hint(e.relatedTarget,450));
  window.addEventListener('blur',hideHint);
  window.addEventListener('resize',hideHint);
  document.addEventListener('scroll',hideHint,true);
  document.addEventListener('pointerdown',hideHint,true);

  function filterServers(){
    const query=$('serviceFilter').value.trim().toLowerCase();
    const enabledOnly=!globalSettings&&$('serviceScope').getAttribute('aria-pressed')==='true';
    const rows=Array.from($('serverList').children);
    let count=0;
    for(const row of rows){
      const match=!query||row.textContent.toLowerCase().includes(query);
      row.hidden=!match||(enabledOnly&&!row.querySelector('input:checked'));
      if(!row.hidden)count++;
    }
    $('noServers').hidden=count!==0;
    $('noServers').textContent=rows.length?'没有匹配的服务':'尚未添加服务，请在全局设置的 MCP 页面添加。';
  }
  $('serviceFilter').oninput=filterServers;
  $('serviceScope').onclick=()=>{
    const el=$('serviceScope');
    el.setAttribute('aria-pressed',String(el.getAttribute('aria-pressed')!=='true'));
    filterServers();
  };
  function filter(){
    const q=$('filter').value.trim().toLowerCase();
    for(const id of ['skills']){
      for(const el of $(id).children)el.style.display=el.title.toLowerCase().includes(q)?'flex':'none';
    }
  }
  $('filter').oninput=filter;
  document.addEventListener('keydown',e=>{if(e.key==='Escape'){if($('manualDevice').open)return;if(!$('projectMenu').hidden){closeMenu(true);return}if($('reviewPage').open)$('later').click();else if(!$('libraryPage').hidden)action('done')}});

  $('checkRelease').onclick=()=>action('release','check');
  $('installRelease').onclick=()=>action('release','install');
  $('releaseNotes').onclick=()=>action('release','notes');
  ipcRenderer.on('update',(_, {kind,data})=>{
    if(kind==='release'){
      $('generalCheck').disabled=!!(data.busy||data.disabled);
      $('autoUpdate').disabled=!!data.disabled;
      $('generalInstall').hidden=!data.available;
      $('generalRelease').textContent=data.message;
      $('lastUpdate').textContent=data.lastUpdate||'';
      $('releaseVersion').textContent='当前版本 '+data.current;
      $('releaseMessage').textContent=data.message;
      $('installRelease').hidden=!data.available;
      $('checkRelease').disabled=!!(data.busy||data.disabled);
      $('releaseNotes').hidden=!!data.disabled;
      document.querySelector('[data-tab="about"]').classList.toggle('hasUpdate',!!data.available);
      return;
    }
    if(kind==='railWidth'){
      closeMenu();hideHint();
      const compact=data===56,control=$('collapseRail');
      document.documentElement.classList.toggle('compact',compact);
      control.title=compact?'展开侧栏':'收起侧栏';
      control.setAttribute('aria-label',control.title);
      control.setAttribute('aria-expanded',String(!compact));
      return;
    }
    if(kind==='task'||kind==='progress'){
      const list=$('jobs');
      let row=$('job-'+data.id);
      if(kind==='progress'){
        if(row){
          const log=row.querySelector('pre');
          log.textContent=[data.output.stdout,data.output.stderr].filter(Boolean).join('\n');
          log.scrollTop=log.scrollHeight;
        }
        return;
      }
      if(['queued','running'].includes(data.state)){
        if(!row){
          row=document.createElement('details');row.id='job-'+data.id;
          const stop=button('停止','cancelTerminal',data.id);
          row.append(document.createElement('summary'),document.createElement('pre'),stop);
          list.append(row);
        }
        row.querySelector('summary').textContent=(data.state==='queued'?'排队中':'执行中')+' · '+(data.projectName||'')+' · '+data.name+' · '+data.id.slice(0,6);
      }else row?.remove();

      $('taskBox').hidden=!list.childElementCount;
      $('taskCount').textContent=list.childElementCount+' 项进行中';
      return;
    }
    if(kind==='dock')document.documentElement.style.setProperty('--dock',data+'px');
    if(kind==='expanded'){
      $('reviewPage').classList.toggle('expanded',data);
      $('expandReview').textContent=data?'收起详情':'展开详情';
      $('previewScroll').scrollTop=0;
    }
    if(kind==='reviewBusy')$('scope').textContent='项目设置正在更新，请稍后再点一次。';
    if(kind==='mcpRunning'){
      $('accept').disabled=$('reject').disabled=true;
      $('scope').textContent=$('note').textContent=states.mcpRunning;
      $('review').hidden=false;
    }
    if(kind==='mcpChanged')$('mcpChanged').hidden=false;
    if(kind==='mcpCandidates')renderCandidates(data);
    if(kind==='mcpProgress')$('mcpResults').textContent=data;
    if(kind==='mcpDone'){
      if(scanning&&$('mcpResults').textContent.endsWith('…'))$('mcpResults').textContent='未完成操作，请核对目录或重新扫描。';
      scanning=false;updateMcpButtons();$('mcpSave').disabled=false;
    }
    if(kind==='pythonAccess'||kind==='pythonStatus'){
      if(!data&&kind==='pythonAccess')$('note').textContent='本次 Python 授权已清除，计算会话已结束。';
    }
    if(kind==='terminalRunning'){
      $('accept').disabled=$('reject').disabled=true;
      $('rememberTerminal').hidden=true;
      $('scope').textContent=$('note').textContent='本机任务正在运行。停止不会撤销已完成的操作。';
      $('stopTerminal').disabled=false;
      $('stopTerminal').hidden=false;
      $('review').textContent='查看运行中的终端';
      $('review').hidden=false;
    }
    if(kind==='queue'){
      $('queueList').replaceChildren(...data.map(item=>{
        const row=document.createElement('li');
        row.textContent=(item.running?'执行中 · ':'待审批 · ')+item.name;
        return row;
      }));
      const count=data.filter(x=>!x.running).length;
      $('queueCount').textContent=data.length?count+' 条待审批':'暂无请求';
      $('requestCount').textContent=count?'本机审批 · '+count+' 条待处理':'本机任务';
      $('review').hidden=!data.length;
      $('review').textContent=data[0]?.running?'查看运行中的任务':'处理审批队列 · '+count;
    }
    if(kind==='dismissReview'){
      $('reviewPage').close();$('reviewPage').hidden=true;reviewId=null;
      $('rememberTerminal').hidden=true;$('bodyPreview').textContent='';$('chart').removeAttribute('src');$('diff').replaceChildren();
    }
    if(kind==='review'){
      reviewId=data.id;
      $('riskSummary').hidden=!data.approvalReason;
      $('riskSummary').textContent=data.approvalReason||'';
      $('reviewPage').classList.remove('expanded');
      $('expandReview').textContent='展开详情';
      $('grantWarning').hidden=!data.grant||!!data.running;
      $('grantWarning').textContent=data.grant==='python'?'该目录授权覆盖所有旁聊及已排队的 Python 代码，可访问项目外文件和网络。':'该目录授权覆盖所有旁聊的本机终端命令，可访问项目外文件和网络。';
      if(data.grant==='diagnosis')$('grantWarning').textContent='仅本次任务，限当前目录，30 分钟内可复用。范围 · '+data.scopes.join('、')+'。可在审批模式下撤销。';
      $('reviewPage').hidden=false;
      const editing=!!data.changes;
      const verb=data.kind==='undo'?'撤销':'修改';
      $('reviewLabel').textContent=editing?'文本'+verb+'　/　差异预览':'WORD　/　新建文件';
      $('scope').textContent=(editing?'红色 − 删除，绿色 + 新增。确认后替换原文件。':'仅在项目根目录新建，不覆盖已有文件。')+'10 分钟后或断开连接时失效。';
      $('accept').textContent='批准本次'+(editing?verb:'新建');
      const compute=data.kind==='compute';
      $('bodyPreview').classList.toggle('code',compute||data.kind==='terminal');
      if(compute){
        $('reviewLabel').textContent='隔离计算　/　JavaScript';
        $('scope').textContent='只运行下方代码一次。脚本无文件及联网接口。计算限时 0.5 秒，解释器堆上限 8 MiB。结果可由云端 Muse 查询。看不懂的代码请拒绝。';
        if(data.language==='python'){
          $('reviewLabel').textContent='隔离计算　/　Python 3.12 · WASI';
          $('scope').textContent='仅运行一次。只读取提供的文件副本，联网关闭。文件任务限时 30 秒，纯计算限时 5 秒。输出和错误信息可被 Muse 查询。';
        }
        if(data.language==='powershell'){
          $('reviewLabel').textContent='本机 Windows PowerShell　/　固定只读检查';
          const scopes={
            version:'仅读取 Windows PowerShell 版本。',
            project_markers:'检查项目根目录的常见项目清单，返回命中的文件名。',
            project_files:'按参数检索当前项目，仅返回文件名、大小、修改时间及汇总。'
          };
          const operation=data.name.split(' ')[1];
          $('scope').textContent=scopes[operation]+'结果可由云端 Muse 获取。';
        }
        $('accept').textContent='批准运行一次';
      }
      $('diff').hidden=$('full').hidden=!editing;
      $('diff').replaceChildren();
      for(const part of data.changes||[]){
        const span=document.createElement('span');
        span.className=part.added?'plus':part.removed?'minus':'';
        const prefix=part.added?'+ ':part.removed?'− ':'  ';
        span.textContent=part.value.replace(/\r?\n$/,'').split(/\r?\n/).map(line=>prefix+line).join('\n')+(part.value.endsWith('\n')?'':' ⟵ 无行尾换行');
        $('diff').append(span);
      }
      $('accept').disabled=$('reject').disabled=false;
      $('stopTerminal').hidden=true;
      $('rememberTerminal').hidden=true;
      if(data.kind==='resource'){
        $('reviewLabel').textContent='Skill · 复制到 Muse-Output';
        $('scope').textContent='仅新建文件，同名文件不会被覆盖。';
        $('accept').textContent='批准复制';
      }
      if(data.kind==='transfer'){
        $('reviewLabel').textContent=data.name;
        $('scope').textContent='项目目录 '+data.target+'。仅批准本次文件传输，10 分钟内启动。接收时同名文件不会被覆盖。';
        $('accept').textContent='批准本次传输';
      }
      if(data.kind==='read'){
        $('reviewLabel').textContent='读取资料　/　返回云端 Muse';
        $('scope').textContent='允许后会把本次请求的清单、资料或提取结果返回 Muse。';
        $('accept').textContent='允许读取一次';
      }
      if(data.kind==='mcp'){
        $('reviewLabel').textContent='第三方 MCP　/　调用参数';
        $('scope').textContent='目标 '+data.target+'。批准会启动或连接该服务并提交以下参数。可能修改文件或访问网络，文本、图片和结构化结果将返回 Muse。';
        $('accept').textContent='批准调用一次';
        $('reviewLabel').textContent='MCP　/　'+data.name;
        $('rememberTerminal').hidden=data.grant!=='mcpTool';
        if(data.grant==='mcpTool'){
          $('grantWarning').textContent='限时授权仅适用于此工具。本连接的其他对话也可用不同参数调用，30 分钟后或断开时失效。';
          $('rememberTerminal').disabled=false;
          $('rememberTerminal').textContent='允许此工具 30 分钟';
          $('scope').textContent+=' 限时授权覆盖本连接所有对话对此工具的不同参数，断开即失效。';
        }
      }
      if(data.kind==='terminal'){
        $('reviewLabel').textContent=data.name+'　/　当前 Windows 用户权限';
        $('scope').textContent='启动目录 '+data.target+'。批准后命令可访问当前用户可访问的其他文件、进程和网络。输出将返回云端 Muse。';
        $('accept').textContent='批准执行一次';
        $('accept').disabled=$('reject').disabled=!!data.running;
        $('stopTerminal').hidden=!data.running;
        $('stopTerminal').disabled=false;
        $('rememberTerminal').hidden=!data.grant||!!data.running;
        $('rememberTerminal').textContent=data.grant==='python'?'本项目允许 Python 执行':'允许本项目的所有终端命令';
        if(data.grant==='diagnosis')$('rememberTerminal').textContent='本任务允许上述只读范围';
        if(data.grant==='python')$('scope').textContent+=' 授权覆盖本次连接的所有旁聊，后续 Python 代码可直接以当前用户权限运行。可从侧栏撤销。安装和卸载工具仍会询问。';
        if(data.grant==='connection')$('scope').textContent+=' 若允许整个连接，所有共享此连接的 Muse 对话都可继续运行其他宿主命令。';
      }
      if(data.folder)$('reviewLabel').textContent='目录 '+data.folder+' · '+$('reviewLabel').textContent;
      if(data.projectName)$('reviewLabel').textContent='【'+data.projectName+'】 '+$('reviewLabel').textContent;
      if(data.note&&data.note!==data.approvalReason)$('scope').textContent+=' '+data.note;
      $('chart').hidden=!data.chart;
      if(data.chart)$('chart').src=data.chart;
      else $('chart').removeAttribute('src');
      $('draftTitle').textContent=data.name;
      $('draftPath').textContent=data.root+' · SHA256 '+data.sha256.slice(0,12);
      $('bodyPreview').textContent=data.body;$('previewScroll').scrollTop=0;
      $('reviewPage').show();
    }
    if(kind==='draft'){
      if(data.kind&&data.state==='saved'&&data.projectKey===current().key){
        undoId=data.kind==='edit'?data.id:null;
        $('undo').hidden=!undoId;
        $('undo').textContent='撤销编辑 · '+data.name;
      }
      if(data.automatic&&data.kind!=='terminal')return;

      $('note').textContent=data.kind === 'mcp'&&['tooLarge','error','cancelled'].includes(data.state)?'外部调用未返回完整成功结果，请先核对，勿重复执行。':states[data.state]||'收到待审批内容，请在本机确认。';

      if(data.kind==='terminal'&&['timeout','cancelled','error','failed'].includes(data.state)){
        $('note').textContent='终端未正常完成。请核对退出状态和已经产生的改动。';
      }else if(data.state==='cancelled')$('note').textContent='旧连接已关闭，原审批失效。';
    }
    if(kind==='devices'){
      const reset=!device||data.enabled!==device.enabled;
      const finished=device?.busy&&!data.busy;
      device=data;if(reset)deviceForm();drawShared();
      if(reset)$('deviceMessage').textContent='';
      if(finished&&requestedSync){
        requestedSync=false;
        $('deviceMessage').textContent='';
      }
      return;
    }
    if(kind==='deviceMessage'){if(data)requestedSync=false;$('deviceMessage').textContent=data;return}
    if(kind==='manualResult'){
      if(data.seq!==manualSeq||!$('manualDevice').open)return;
      $('manualNext').disabled=false;
      if(data.error){
        $('manualError').textContent=data.error;$('manualUrl').readOnly=!!manualNode;
        $('manualNext').textContent=manualNode?'重试':'下一步';
      }else if(data.id){
        $('manualDevice').close();$('deviceMessage').textContent='已同步 '+data.name;
      }else{
        manualNode=data.node;$('manualUrl').value=data.url;
        $('manualHint').textContent='第 2 步，共 2 步。已核对同账号设备。确认对方已开启自动发现并连接工具。';
        $('manualCancel').textContent='上一步';$('manualNext').textContent='添加并同步';
      }
      return;
    }
    if(kind==='picked'){
      if(!creating&&current().folderless){
        if(data.length)action('saveProject',{create:true,join:current().key,name:current().name,folders:data});
        return;
      }
      const next=[...new Set([...folders,...data])];
      if(next.length>10){$('libMessage').textContent='每个项目最多 10 个文件夹，请减少选择数量。';return}
      folders=next;drawFolders();$('libMessage').textContent='';autoSave();
    }
    if(kind==='network'){
      detected=data.url||'';$('useDetected').disabled=!detected;
      renderDevices();
      $('netStatus').textContent=(data.online?'已在线':'未检测到在线设备')+' · '+(data.forwarding?'已转发至 4097':'未确认 4097 转发')+' '+detected;
    }
    if(kind==='projectSaved'){
      savingKey='';
      if(data.create)tab('project');
      $('savedHint').textContent='已自动保存';
      $('libMessage').textContent=data.create?'项目已创建。':'项目已保存。';
    }
    if(kind==='library'){
      $('reviewPage').hidden=true;$('bodyPreview').textContent='';$('chart').removeAttribute('src');$('diff').replaceChildren();
      closeMenu();hideHint();
      $('libraryPage').hidden=!data;
      const removal=requestedRemoval;
      requestedRemoval=null;
      if(data){globalSettings=!['project','new'].includes(data);tab(data)}
      if(data==='project'&&removal&&removal.key===current().key&&Date.now()<removal.expires){
        $('remove').click();
        $('deleteNo').focus({preventScroll:true});
      }
    }
    if(kind==='threadProbe'){
      const render=label=>{
        $('probeResult').textContent=label+' · 目录 '+probe.catalog+' · 工具 '+probe.call+' · 旁聊字段 '+probe.thread+' · 会话字段 '+probe.session+'。字段存在也不能证明请求来源。';
      };
      if(data.start){
        clearTimeout(probeTimer);
        probe={catalog:0,call:0,thread:0,session:0};
        probeTimer=setTimeout(()=>{render('已结束');probe=null},30000);
      }else if(probe){
        probe[data.call?'call':'catalog']++;
        if(data.thread)probe.thread++;
        if(data.session)probe.session++;
      }
      if(probe)render('观察中');
    }
    if(kind==='threadNotice')$('feedback').textContent=data;
    if(kind==='threadAdded'&&current().key===data.key){
      $('picker').hidden=true;
      $('feedback').textContent='已添加「'+data.title+'」';
      $('scan').focus();
    }
    if(kind==='threadError'){
      adding=false;
      $('pickStatus').textContent=data;
      $('feedback').textContent=data;
    }
    if(kind==='threads'&&data.key===current().key&&data.request===request&&!$('picker').hidden){
      items=data.items;
      $('choices').replaceChildren(...items.map((item,i)=>{
        const label=document.createElement('label'),radio=document.createElement('input');
        label.dataset.title=item.title.toLowerCase();
        radio.type='radio';radio.name='threadOption';radio.value=i;radio.disabled=item.disabled;
        label.append(radio,document.createTextNode(item.title));
        if(item.hint)label.append(Object.assign(document.createElement('small'),{textContent:item.hint}));
        return label;
      }));
      filterThreads();
      if(!data.loaded)$('pickStatus').textContent='未读取到网页旁聊，请登录 Muse 后刷新。';
    }
    if(kind==='model'){
      model=data;
      for(const key of generalKeys)$(key).checked=defaultOn.includes(key)?data[key]!==false:data[key]===true;
      $('loginStart').disabled=!data.canLoginStart;
      const p=current();
      const key=JSON.stringify([p.key,p.folderless,p.name,p.folders]);
      const projectChanged=editingKey!==key;
      if(projectChanged){editingKey=key;editProject(false)}
      $('events').replaceChildren(...(p.events||[]).slice(0,40).map(logRow));
      $('empty').hidden=!!p.events?.length;
      const logs=data.projects.flatMap(item=>(item.events||[]).map(event=>({...event,project:item.name}))).sort((a,b)=>Date.parse(b.t)-Date.parse(a.t)).slice(0,100);
      $('logList').replaceChildren(...logs.map(logRow));
      if(!logs.length)$('logList').textContent='暂无请求';
      const labels=[...data.available.filter(s=>p.enabled.includes(s.name)).map(s=>'Skill · '+s.label),...(p.servers||[]).filter(s=>s.allowed.length).map(s=>'MCP · '+s.config.id+' · '+s.allowed.length+' 项工具')];
      $('enabledList').replaceChildren(...labels.map(text=>Object.assign(document.createElement('span'),{textContent:text})));
      if(!labels.length)$('enabledList').textContent='暂无启用项';
      $('mode').value=$('mode').dataset.mode=p.mode;
      $('mode').dataset.help=tips[p.mode];
      $('mode').setAttribute('aria-description',tips[p.mode]||'');
      $('history').replaceChildren(...(p.history||[]).map(item=>{
        const el=document.createElement('p');
        el.textContent=({undo:'撤销 · ',edit:'修改 · '}[item.kind]||'')+item.name+' · '+states[item.state]+' · '+new Date(item.at).toLocaleString();
        if(item.automatic)el.prepend('自动 · ');
        if(item.approvalReason)el.append(document.createElement('br'),item.approvalReason);
        for(const artifact of item.artifacts||[])el.append(document.createElement('br'),artifact);
        if((!item.folderRoot||p.folders.includes(item.folderRoot))&&item.recoverable&&item.kind==='edit'&&item.state==='saved'&&p.mode!=='read')el.append(button('恢复','undo',item.id));
        return el;
      }));
      if(!p.history?.length)$('history').textContent='暂无交付';

      if(root!==data.active+'|'+p.root){$('config').value='';$('editor').open=false;$('serverList').replaceChildren();root=data.active+'|'+p.root;$('feedback').textContent=''}
      if(projectChanged)$('picker').hidden=true;
      closeMenu();
      $('projects').replaceChildren(...data.projects.map((item,i)=>{
        const el=button('','switchProject',item.key);
        const icon=document.querySelector('#tabs [data-tab="project"] svg').cloneNode(true);
        const name=document.createElement('span'),count=document.createElement('small');
        name.textContent=item.name;
        count.textContent=folderTotal(item)+' 个目录';
        el.append(icon,name,count);
        if(i===data.active)el.setAttribute('aria-current','true');
        el.setAttribute('aria-haspopup','menu');
        el.setAttribute('aria-expanded','false');
        el.oncontextmenu=e=>openMenu(e,el,item);
        el.onkeydown=e=>{
          if(e.key==='ContextMenu'||(e.shiftKey&&e.key==='F10'))openMenu(e,el,item);
        };
        el.title=item.folderless?item.name+' · 右键查看详情':item.root+' · 右键查看详情或删除';el.className=i===data.active?'project chosen':'project';
        if(i===data.active)el.onclick=null;
        return el;
      }));
      $('path').textContent=p.root;
      $('projectIndex').replaceChildren(...data.projects.map((item,i)=>buttonLocal(item.name+' · '+folderTotal(item)+' 个目录',()=>i===data.active?action('library','project'):action('select',item.key))));
      if(!data.projects.length)$('projects').textContent='暂无项目';
      drawShared();sizeList();
      for(const id of ['toggle','scan','mode'])$(id).disabled=!data.projects.length;
      $('mode').closest('.modeRow').hidden=!!p.folderless;
      if(p.folderless)$('undo').hidden=true;
      drawLinks(p);
      $('guideText').textContent=data.manual;
      demo=data.demo;
      renderAccess();
    }
    if(kind==='notice')$('libMessage').textContent=$('note').textContent=data;
    if(kind==='saveError'){
      savingKey='';
      $('savedHint').textContent='未保存';
      $('libMessage').textContent=$('note').textContent=data;
      if(!creating)editProject(false);
    }
    if(kind==='state'){
      const on=data==='online';
      if(on)$('note').textContent='';
      if(!on){undoId=null;$('undo').hidden=true}
      $('state').textContent=on?'工具已连接':data==='connecting'?'连接中…':data==='failed'?'工具连接失败':'工具未启动';
      $('state').className=on?'active':'';
      $('toggle').disabled=!model?.projects.length||data==='connecting';
      $('toggle').textContent=on?'断开连接':'连接本机工具';
    }
    if(kind==='event'){
      if(!$('logList').children.length)$('logList').textContent='';
      $('logList').prepend(logRow({...data,project:current().name}));
      if($('logList').children.length>100)$('logList').lastChild.remove();
      $('empty').hidden=true;
      const row=document.createElement('li');
      const title=document.createElement('strong');
      title.textContent=(data.reason?.startsWith('mcp_')?data.reason:'')||toolLabels[data.reason]||({inbox_list:'列出项目文件',inbox_read:'读取项目文件',order_stats:'调用订单统计'})[data.reason]||({'/v1/skills/workspace-review':'读取资料整理技能','/v1/catalog':'获取工具目录','/v1/skills/sales-check':'读取订单技能','/v1/call':'工具请求'})[data.path]||'其他请求';
      row.append(title,new Date(data.t).toLocaleTimeString()+'  ·  HTTP '+data.status+'  ·  '+data.ms+' ms');
      if(data.audit)row.append(document.createElement('br'),data.audit.reason);
      $('events').prepend(row);
      if($('events').children.length>40)$('events').lastChild.remove();
    }
  });
});




