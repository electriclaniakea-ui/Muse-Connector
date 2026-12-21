const {ipcRenderer}=require('electron');
window.addEventListener('DOMContentLoaded',()=>{
  const $=id=>document.getElementById(id);
  document.querySelectorAll('button').forEach(b=>b.onclick=()=>ipcRenderer.send('action',b.id));
  const action=(name,value)=>ipcRenderer.send('action',name,value);
  const button=(label,name,value)=>{
    const el=document.createElement('button');
    el.textContent=label;el.title=label;el.onclick=()=>action(name,value);return el;
  };
  $('cancel').onclick=()=>{$('picker').hidden=true;$('feedback').textContent=''};
  $('pin').onclick=()=>{
    const name=$('manual').value.trim();
    if(name)action('manual',name);
    else if($('choices').value)action('pin',$('choices').value);
    else $('feedback').textContent='请选择旁聊，或输入完整标题。';
  };
  $('scan').onclick=()=>{
    $('picker').hidden=false;
    $('choices').replaceChildren();
    $('choices').hidden=true;
    $('manual').value='';
    $('picker').scrollIntoView({block:'nearest'});
    $('feedback').textContent='正在查找 Muse 旁聊…';
    action('scan');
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
      if(item.error)meta.style.color='#f3bc74'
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
    $('editor').hidden=!globalSettings;
    $('refreshSkills').hidden=!globalSettings;
    drawSources(data.skillSourceStatus||[]);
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
  function drawFolders(){
    $('folderCount').textContent=folders.length+' / 10';
    $('pickFolders').disabled=folders.length>=10;
    $('folderList').replaceChildren(...folders.map((folder,i)=>{
      const row=document.createElement('div'),text=document.createElement('span');
      row.className='row';text.textContent=folder;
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
    $('projectName').value=create?'':p.name;
    folders=create?[]:[...p.folders];
    $('overview').hidden=create;
    $('saveProject').hidden=$('resetProject').hidden=!create;
    $('savedHint').hidden=create;
    $('deleteBox').hidden=true;
    drawFolders();
  }
  function tab(id){
    const create=id==='new';
    if(create)id='project';
    if(!globalSettings&&!['project','skills','mcp'].includes(id))id='project';
    if(!globalSettings&&id==='project')editProject(create);
    $('libraryPage').classList.toggle('global',globalSettings);
    $('globalProjects').hidden=!globalSettings;
    $('projectEditor').hidden=globalSettings;
    for(const el of document.querySelectorAll('#tabs [data-tab]'))el.hidden=!globalSettings&&(create||!['project','skills','mcp'].includes(el.dataset.tab));
    renderAccess();
    for(const el of document.querySelectorAll('[data-page]'))el.hidden=el.dataset.page!==id;
    for(const el of document.querySelectorAll('[data-tab]'))el.classList.toggle('chosen',el.dataset.tab===id);
    $('pageTitle').textContent=create?'新建项目':({project:'项目详情',skills:'Skills',mcp:'MCP 服务',logs:'日志',network:'连接设置',guide:'协作说明'})[id];
    $('libMessage').textContent='';
    $('libraryPage').scrollTop=0;
    if(create)$('projectName').focus();
    if(globalSettings&&id==='project')$('pageTitle').textContent='项目管理';
    if(id==='network'){
      $('endpoint').value=model.endpoint||'';
      $('autoConnect').checked=model.autoConnect!==false;
      $('netStatus').textContent='检测中…';action('networkStatus');
    }
  }
  for(const el of document.querySelectorAll('[data-tab]'))el.onclick=()=>tab(el.dataset.tab);
  $('newGlobal').onclick=$('add').onclick=()=>action('library','new');
  $('library').onclick=()=>action('library','skills');
  let savingKey='';
  function autoSave(){
    if(creating||globalSettings||!model?.projects.length||$('projectEditor').hidden||$('libraryPage').hidden)return;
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
    $('deleteMessage').textContent='确认删除「'+current().name+'」？将停止连接并移除项目记录和授权。磁盘文件、Muse 旁聊和全局配置会保留。';
    $('deleteBox').scrollIntoView({block:'nearest'});
  };
  $('deleteNo').onclick=()=>{$('deleteBox').hidden=true};
  $('deleteYes').onclick=()=>action('remove',model.active);
  $('resetProject').onclick=()=>creating?action('done'):tab('project');
  $('useDetected').onclick=()=>{$('endpoint').value=detected};
  $('copyEndpoint').onclick=()=>action('copyEndpoint',$('endpoint').value.trim());
  $('saveConnection').onclick=()=>action('saveConnection',{endpoint:$('endpoint').value.trim(),autoConnect:$('autoConnect').checked});
  function logRow(data){
    const row=document.createElement('li');
    row.textContent=(data.project?data.project+' · ':'')+new Date(data.t).toLocaleString()+' · '+(toolLabels[data.reason]||data.reason||data.path||'请求')+' · HTTP '+data.status+' · '+data.ms+' ms';
    return row;
  }
  const fillConfig=c=>{
    $('editor').open=true;$('config').value=JSON.stringify(c,null,2);
    $('config').focus();
  };
  $('demoConfig').onclick=()=>fillConfig(demo);
  $('stdioConfig').onclick=()=>fillConfig({id:'local',type:'stdio',command:demo.command,args:['C:/path/to/server.mjs','{project}'],env:[]});
  $('httpConfig').onclick=()=>fillConfig({id:'remote',type:'http',url:'http://127.0.0.1:3000/mcp'});
  $('mcpSave').onclick=()=>{
    try{JSON.parse($('config').value)}catch{$('libMessage').textContent='配置不是有效的 JSON，请检查双引号和路径。';return}
    $('mcpSave').disabled=true;
    action('mcpSave',$('config').value);
  };
  function renderServers(list){
    const opened=new Set([...$('serverList').querySelectorAll('details[open]')].map(el=>el.dataset.id));
    $('mcpCount').textContent=globalSettings?'全局服务 · '+list.length:list.length+' 个服务 · 已授权 '+list.reduce((n,s)=>n+s.allowed.length,0)+' 个工具';
    $('serverList').replaceChildren(...list.map(({config,tools,allowed})=>{
      const {id,type}=config;
      const box=document.createElement('details'),title=document.createElement('summary');
      box.dataset.id=id;box.open=opened.has(id)||!globalSettings&&!allowed.length;
      title.textContent=globalSettings?id+' · '+type+' · '+tools.length+' 个工具':id+' · '+type+' · '+allowed.length+' / '+tools.length+' 已授权';
      const endpoint=document.createElement('p');
      endpoint.className='serverPath';endpoint.textContent=config.command||config.url;
      const edit=button('配置 / 刷新');edit.onclick=()=>fillConfig(config);
      const remove=button('移除');remove.onclick=()=>{
        remove.textContent='确认移除配置';
        remove.onclick=()=>action('mcpDelete',{id});
      };
      box.append(title,endpoint);
      if(globalSettings)box.append(edit,remove);else box.append(button(allowed.length?'停用服务':'启用已列出的全部工具',allowed.length?'mcpDisable':'mcpEnable',{id}));
      for(const t of tools){
        const label=document.createElement('label'),input=document.createElement('input');
        const text=document.createElement('div'),desc=document.createElement('small');
        text.textContent=t.name;desc.textContent=t.description;text.append(desc);
        label.title=t.description+'\n'+JSON.stringify(t.inputSchema);
        input.type='checkbox';input.checked=allowed.includes(t.name);
        input.onchange=()=>{input.checked=!input.checked;action('mcpTool',{id,tool:t.name})};
        label.append(text);if(!globalSettings)label.append(input);box.append(label);
      }
      return box;
    }));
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
  $('revokeDiagnosis').onclick=()=>action('revokeDiagnosis');
  $('revokePython').onclick=()=>{ $('revokePython').disabled=true; action('revokePython') };
  $('rememberTerminal').onclick=()=>action('rememberTerminal',reviewId);
  $('stopTerminal').onclick=()=>{
    $('stopTerminal').disabled=true;
    action('cancelTerminal',reviewId);
  };
  $('expandReview').onclick=()=>action('expandReview',reviewId);
  $('later').onclick=()=>action('deferReview',reviewId);
  $('reviewPage').oncancel=e=>{e.preventDefault();$('later').click()};
  const help={
    scan:'展开 Muse 旁聊，按标题关联到当前项目。关联不会隔离旁聊权限。',
    toggle:'启动时自动连接。所有旁聊共享当前项目和审批模式，断开会撤销本次授权。',
    library:'管理项目、Skills、MCP、Tailscale 连接偏好与日志。',
    add:'自定义项目名称，选择 1 至 10 个文件夹，保存后关联旁聊。',
    projects:'选择 Muse 使用的项目目录。切换项目会停止原项目任务。',
    review:'打开队首请求，稍后处理会保留请求，十分钟后过期。',
    revokePython:'结束当前 Python 内核，撤销连接授权并清除内存变量。',
    folder:'用文件资源管理器打开当前项目。',reload:'重新加载 Muse 网页。',browser:'在默认浏览器中打开 Muse。'
  };
  for(const [id,text] of Object.entries(help))$(id).dataset.help=text;
  const hint=target=>{
    const text=target?.closest?.('[data-help]')?.dataset.help||target?.closest?.('aside [title]')?.title;
    $('hint').classList.toggle('active',!!text);
    $('hint').textContent=text||'悬停或聚焦左侧控件查看说明';
  };
  for(const event of ['mouseover','focusin'])document.addEventListener(event,e=>hint(e.target));
  for(const event of ['mouseout','focusout'])document.addEventListener(event,e=>hint(e.relatedTarget));
  function filter(){
    const q=$('filter').value.trim().toLowerCase();
    for(const id of ['skills']){
      for(const el of $(id).children)el.style.display=el.title.toLowerCase().includes(q)?'flex':'none';
    }
  }
  $('filter').oninput=filter;
  document.addEventListener('keydown',e=>{if(e.key==='Escape'){if($('reviewPage').open)$('later').click();else if(!$('libraryPage').hidden)action('done')}});

  ipcRenderer.on('update',(_, {kind,data})=>{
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
        row.querySelector('summary').textContent=(data.state==='queued'?'排队中':'执行中')+' · '+data.name+' · '+data.id.slice(0,6);
      }else row?.remove();

      $('taskCount').textContent=list.childElementCount?list.childElementCount+' 项进行中':'空闲';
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
    if(kind==='mcpDone')$('mcpSave').disabled=false;
    if(kind==='pythonAccess'){
      $('revokePython').disabled=false;
      $('revokePython').textContent=data?'撤销本次 Python 授权并结束会话':'结束 Python 会话';
      if(!data)$('note').textContent='本次 Python 授权已清除，计算会话已结束。';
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
        $('rememberTerminal').textContent=data.grant==='python'?'本次连接允许 Python 执行':'允许本次连接的所有终端命令';
        if(data.grant==='diagnosis')$('rememberTerminal').textContent='本任务允许上述只读范围';
        if(data.grant==='python')$('scope').textContent+=' 授权覆盖本次连接的所有旁聊，后续 Python 代码可直接以当前用户权限运行。可从侧栏撤销。安装和卸载工具仍会询问。';
        if(data.grant==='connection')$('scope').textContent+=' 若允许整个连接，所有共享此连接的 Muse 对话都可继续运行其他宿主命令。';
      }
      if(data.folder)$('reviewLabel').textContent='目录 '+data.folder+' · '+$('reviewLabel').textContent;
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
      if(data.kind&&data.state==='saved'){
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
    if(kind==='picked'){
      const next=[...new Set([...folders,...data])];
      if(next.length>10){$('libMessage').textContent='每个项目最多 10 个文件夹，请减少选择数量。';return}
      folders=next;drawFolders();$('libMessage').textContent='';autoSave();
    }
    if(kind==='network'){
      detected=data.url||'';$('useDetected').disabled=!detected;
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
      $('libraryPage').hidden=!data;
      if(data){globalSettings=!['project','new'].includes(data);tab(data)}
    }
    if(kind==='threadNotice')$('feedback').textContent=data;
    if(kind==='threads'){
      $('feedback').textContent=data.length?'选择旁聊，再点保存到本项目。':'未找到旁聊，请在右侧展开「动态 → 旁聊」后重试。';
      $('choices').replaceChildren(...data.map(name=>Object.assign(document.createElement('option'),{textContent:name,value:name})));
      $('choices').hidden=!data.length;
    }
    if(kind==='model'){
      model=data;
      const p=current();
      const key=JSON.stringify([data.active,p.name,p.folders]);
      if(editingKey!==key){editingKey=key;editProject(false)}
      $('events').replaceChildren(...(p.events||[]).slice(0,40).map(logRow));
      $('empty').hidden=!!p.events?.length;
      const logs=data.projects.flatMap(item=>(item.events||[]).map(event=>({...event,project:item.name}))).sort((a,b)=>Date.parse(b.t)-Date.parse(a.t)).slice(0,100);
      $('logList').replaceChildren(...logs.map(logRow));
      if(!logs.length)$('logList').textContent='暂无请求';
      const labels=[...data.available.filter(s=>p.enabled.includes(s.name)).map(s=>'Skill · '+s.label),...(p.servers||[]).filter(s=>s.allowed.length).map(s=>'MCP · '+s.config.id+' · '+s.allowed.length+' 项工具')];
      $('enabledList').replaceChildren(...labels.map(text=>Object.assign(document.createElement('span'),{textContent:text})));
      if(!labels.length)$('enabledList').textContent='暂无启用项';
      const recent=(p.history||[]).filter(x=>x.kind==='terminal').slice(0,5);
      const historyBox=$('lastJobs');
      if(!recent.length)historyBox.textContent='暂无记录 · 运行任务时可查看输出或停止';
      else{
        const group=document.createElement('details'),title=document.createElement('summary');
        group.open=!!historyBox.querySelector('details[open]');
        title.textContent='最近任务 · '+recent.length+' 条';
        group.append(title);
        for(const job of recent){
          const line=document.createElement('p');
          line.textContent=new Date(job.at).toLocaleTimeString()+' · '+job.name+' · '+(states[job.state]||job.state);
          group.append(line);
        }
        historyBox.replaceChildren(group);
      }
      $('mode').value=$('mode').dataset.mode=p.mode;
      $('mode').dataset.help=tips[p.mode];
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
      $('picker').hidden=true;
      $('projects').replaceChildren(...data.projects.map((item,i)=>{
        const el=button((i===data.active?'▣  ':'□  ')+item.name+'　· '+item.folders.length+' 个目录','select',i);
        el.title=item.root;el.className=i===data.active?'project chosen':'project';
        if(i===data.active)el.onclick=()=>action('library','project');
        return el;
      }));
      $('path').textContent=p.root;
      $('projectIndex').replaceChildren(...data.projects.map((item,i)=>buttonLocal(item.name+' · '+item.folders.length+' 个目录',()=>i===data.active?action('library','project'):action('select',i))));
      if(!data.projects.length)$('projects').textContent='暂无项目';
      for(const id of ['toggle','scan','mode'])$(id).disabled=!data.projects.length;
      $('pinned').replaceChildren(...p.threads.map(name=>{
        const row=document.createElement('div');row.className='row';
        row.append(button(name,'openThread',name),button('×','unpin',name));return row;
      }));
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
      $('revokeDiagnosis').hidden=!on||$('mode').value!=='smart';
      $('revokePython').hidden=!on||$('mode').value==='read';
      $('revokePython').disabled=false;
      $('revokePython').textContent='结束 Python 会话';
      if(on)$('note').textContent='';
      if(!on){undoId=null;$('undo').hidden=true}
      $('state').textContent=on?'工具已连接':data==='connecting'?'连接中…':data==='failed'?'工具连接失败':'工具未启动';
      $('state').className=on?'active':'';
      $('toggle').disabled=!model?.projects.length||data==='connecting';
      $('toggle').textContent=on?'断开本机工具':'连接本机工具';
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




