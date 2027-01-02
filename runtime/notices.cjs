const {randomBytes}=require('node:crypto');
const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
function preview(value,limit){
  const clean=String(value||'').replace(/[\p{C}\s]+/gu,' ').trim();
  if(/password|passwd|secret|token|api[_-]?key|authorization|bearer |cookie|private key|密码|密钥|口令|sk-[\w-]{12}|:\/\/[^ /]+@/i.test(clean))return '敏感内容已隐藏';
  const chars=Array.from(clean);
  return chars.length>limit?chars.slice(0,limit).join('')+'…':clean;
}
function approval(r){
  const kind={terminal:'终端',compute:'计算',edit:'修改',read:'读取',mcp:'MCP',undo:'撤销',transfer:'传输',resource:'复制'}[r.kind]||'本机操作';
  let detail=r.body||r.target;
  if(r.kind==='read'){
    try{const {files}=JSON.parse(r.body);if(Array.isArray(files))detail=files.join('、')}catch{}
  }
  const scope=r.kind==='mcp'&&r.grant==='mcpTool'?'此工具 30 分钟（跨旁聊）':
    r.kind==='terminal'?({python:'本连接 Python（跨旁聊）',connection:'本连接所有终端命令（跨旁聊）',diagnosis:'本任务只读 30 分钟'}[r.grant]):null;
  const buttons=[['批准一次','accept']];
  if(typeof scope==='string')buttons.push([{python:'允许本连接 Python',connection:'允许本连接终端',diagnosis:'本任务只读 30 分钟',mcpTool:'此工具 30 分钟'}[r.grant],'rememberTerminal']);
  buttons.push(['拒绝','reject']);
  const header=[preview(r.projectName||'当前项目',16),kind,preview(r.name,32)].filter(Boolean).join(' · ');
  return {buttons,body:[header,typeof scope==='string'?'持续授权：'+scope:'',preview(detail,64)].filter(Boolean).join('\n')};
}
module.exports=function notices(Notification,focus,decide,fail,preferences=()=>({})){
  let review,done;
  function close(item){
    if(!item)return;
    clearTimeout(item.timer);
    try{item.toast.close()}catch{}
  }
  function show(title,body,buttons){
    const token=randomBytes(16).toString('hex');
    const args=i=>'type=action&amp;action='+i+'&amp;tag='+token;
    const actions=buttons.map(([label],i)=>'<action content="'+label+'" arguments="'+args(i)+'" activationType="foreground"/>').join('');
    const xml='<toast launch="type=click&amp;tag='+token+'"><visual><binding template="ToastGeneric"><text>'+title+'</text><text>'+escape(body)+'</text></binding></visual>'+(actions?'<actions>'+actions+'</actions>':'')+'</toast>';
    try{
      const toast=new Notification({title,body,toastXml:xml});
      toast.on('failed',fail);
      toast.show();
      return {toast,token,buttons};
    }catch{fail()}
  }
  Notification.handleActivation(event=>{
    const tag=new URLSearchParams(event.arguments).get('tag');
    if(done?.token===tag)return focus(false);
    if(review?.token!==tag)return;
    const item=review;
    const action=event.type==='action'&&item.buttons[event.actionIndex]?.[1];
    if(!action||Date.now()>=item.expires)return focus(true);
    review=null;
    close(item);
    if(!decide(item.request,action))focus(true);
  });
  return {
    test(){return !!show('Muse · 测试通知','Windows 通知已就绪。',[])},
    reset(){close(review);close(done);review=done=null},
    complete(project,summary){
      close(done);done=null;
      const p=preferences();
      if(p.notifyDone===false||p.muted)return;
      if(p.notifyPreview===false){done=show('Muse · 任务已完成','点击打开连接器查看。',[]);return}
      done=show('Muse · 任务已完成',preview(project,20)+' · '+(preview(summary,72)||'点击打开连接器'),[]);
    },
    sync(r){
      if(review&&review.request===r&&!r.running)return;
      close(review);review=null;
      if(!r||r.running||r.state!=='pending')return;
      const p=preferences();
      if(p.notifyReview===false||p.muted)return;
      const {body,buttons}=p.notifyPreview===false?{body:'点击打开连接器查看并审批。',buttons:[]}:approval(r);
      review=show('Muse · 等待审批',body,buttons);
      if(review){
        const item=review;
        item.request=r;item.expires=Date.now()+120000;
        item.timer=setTimeout(()=>{if(review===item){review=null;close(item)}},120000);
        item.timer.unref();
      }
    }
  };
};
