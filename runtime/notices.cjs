const {randomBytes}=require('node:crypto');
const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
module.exports=function notices(Notification,focus,decide,fail){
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
    complete(project){
      close(done);
      done=show('Muse · 任务已完成',project+' · 点击打开连接器',[]);
    },
    sync(r){
      if(review&&review.request===r&&!r.running)return;
      close(review);review=null;
      if(!r||r.running||r.state!=='pending')return;
      const project=r.projectName||'当前项目';
      let file;
      if(r.kind==='read'&&r.name==='read_file'){
        try{const {files}=JSON.parse(r.body);if(files.length===1)file=files[0]}catch{}
      }
      const scope=project+' / '+(r.folder||1)+' / '+file;
      const quick=!!file&&scope.length<=42&&!/[\p{C}\p{Zl}\p{Zp}]/u.test(scope);
      const buttons=[['查看详情',null],['拒绝','reject']];
      if(quick)buttons.push(['允许读取一次','accept']);
      review=show('Muse · 等待审批',quick?'读取 '+scope:project+' · '+({terminal:'终端',compute:'计算',edit:'文件修改',read:'读取',mcp:'外部工具'}[r.kind]||'本机操作'),buttons);
      if(review){
        const item=review;
        item.request=r;item.expires=Date.now()+120000;
        item.timer=setTimeout(()=>{if(review===item){review=null;close(item)}},120000);
        item.timer.unref();
      }
    }
  };
};
