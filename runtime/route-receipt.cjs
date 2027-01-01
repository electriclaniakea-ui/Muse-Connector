'use strict';
const {randomBytes}=require('node:crypto');
const {pageId}=require('./thread-registry.cjs');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));

// Runs in an isolated world. No page data leaves it except these status codes.
async function page(action,id,nonce,message){
  const target=()=>location.origin==='https://muse.ai'&&location.pathname.replace(/\/$/,'').toLowerCase()==='/thread/'+id;
  const thread=()=>document.querySelector('#hatch-chat-scroll');
  const buttons=()=>Array.from(document.querySelectorAll('button')).filter(b=>b.getClientRects().length);
  const label=b=>(b.getAttribute('aria-label')||b.getAttribute('title')||b.innerText||'').trim();
  const busy=()=>buttons().some(b=>/^(Stop|Stop generating|停止|停止生成)$/i.test(label(b)));
  if(!target())return 'wrong';
  const history=thread();
  if(!history)return 'loading';
  if(action==='check'){
    const text=history.innerText||'';
    const lines=text.split(/\r?\n/).map(line=>line.trim());
    if(lines.includes('MC_SAVED_'+nonce))return 'saved';
    if(lines.includes('MC_FAILED_'+nonce))return 'failed';
    return text.includes(nonce)?'sent':'unknown';
  }
  const editors=Array.from(document.querySelectorAll('textarea')).filter(el=>el.getClientRects().length);
  if(editors.length!==1||editors[0].disabled||editors[0].readOnly)return 'loading';
  const box=editors[0];
  if(busy()||box.value!=='')return 'busy';
  if(action==='ready')return 'ready';
  if(action!=='submit'||history.innerText.includes(nonce))return 'unknown';
  const set=value=>{
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(box,value);
    box.dispatchEvent(new Event('input',{bubbles:true}));
  };
  let submitted=false;
  set(message);
  try{
    for(let i=0;i<20;i++){
      await new Promise(resolve=>setTimeout(resolve,80));
      if(!target()||thread()!==history||!box.isConnected||box.value!==message||busy())return 'busy';
      const send=buttons().filter(b=>/^(Send|Send message|发送|发送消息)$/i.test(label(b))&&!b.disabled);
      if(!send.length&&box.form){
        const submit=buttons().filter(b=>b.form===box.form&&b.type==='submit'&&!b.disabled);
        if(submit.length===1)send.push(submit[0]);
      }
      if(send.length===1){submitted=true;send[0].click();return 'unknown'}
    }
    return 'unavailable';
  }finally{
    if(!submitted&&target()&&box.isConnected&&box.value===message)set('');
  }
}

function create({deviceId,open,find,persist,notify,resolveTitle}){
  let tail=Promise.resolve(),closed=false,current;
  function enqueue(key,link,checkOnly=false,upgrade=false){
    const {connectorId,id,title}=link;
    if(!/^c[a-f0-9]{16}$/.test(connectorId)||!/^p[a-f0-9]{12}$/.test(key))return;
    const nonce=checkOnly?link.receipt?.nonce:randomBytes(12).toString('hex');
    if(!nonce)return;
    const valid=()=>!closed&&find(key)?.threadLinks?.some(t=>t===link&&t.id===id&&t.connectorId===connectorId&&t.receipt?.nonce===nonce);
    function mark(state,detail){
      if(!valid()||(checkOnly&&['queued','unavailable'].includes(state)))return;
      link.receipt.state=state;
      link.receipt.detail=detail;
      persist();notify();
    }
    if(!checkOnly){
      const old=link.receipt;
      if(old&&['queued','unknown','sent','saved'].includes(old.state)&&
        !(upgrade&&old.state==='saved'&&(old.version||0)<3))return;
      link.receipt={state:'queued',nonce,version:3};
      if(id.startsWith('local:')&&old?.target)link.receipt.target=old.target;
      mark('queued');
    }
    async function run(){
      if(!valid())return;
      let view,deadline,stage='opening';
      try{
        view=current=open();
        const web=view.webContents;
        deadline=setTimeout(()=>{if(!web.isDestroyed())web.close()},170000);
        let uuid=link.receipt.target||id;
        if(id.startsWith('local:')&&!link.receipt.target){
          stage='locating';
          mark('queued',stage);
          await web.loadURL('https://muse.ai/');
          if(!valid()||!await resolveTitle(web,title))return mark('unavailable',stage);
          uuid=pageId(web.getURL());
        }
        if(!uuid||pageId('https://muse.ai/thread/'+uuid)!==uuid)return mark('unavailable');
        stage='opening';
        if(!checkOnly)mark('queued',stage);
        await web.loadURL('https://muse.ai/thread/'+uuid);
        if(!valid()||pageId(web.getURL())!==uuid)return mark('unavailable');
        link.receipt.target=uuid;
        const invoke=(action,msg='')=>web.executeJavaScriptInIsolatedWorld(1001,[{
          code:'('+page.toString()+')(...'+JSON.stringify([action,uuid,nonce,msg])+')'
        }]);
        if(!checkOnly){
          stage='editor';
          mark('queued',stage);
          let ready='loading';
          for(let i=0;i<30&&valid()&&ready==='loading';i++){
            await sleep(400);
            ready=await invoke('ready');
          }
          if(!valid())return;
          if(ready!=='ready')return mark(ready==='busy'?'busy':'unavailable',stage);
          const msg='Muse Connector 关联登记。请用 local_muse_connector 的 bin/multi_device.py register-thread 登记本旁聊，参数为 thread_id='+uuid+'、connector_id='+connectorId+'、项目 prefix='+key+'__'+(deviceId?.()?'，首次登记使用 --device '+deviceId():'')+'。已有相同关联保留原执行设备。仅允许只读核对已绑定设备的实时 catalog 和更新旁聊路由，保留其他关联和旧任务回执，不执行电脑任务。无唯一匹配时不得猜测设备或覆盖原值。请确认登记结果，成功仅回复 MC_SAVED_ 拼接下列回执码，失败回复 MC_FAILED_ 拼接回执码。回执码 '+nonce;
          // Persist uncertainty before clicking. Restarting must never replay a send.
          mark('unknown');
          const result=await invoke('submit',msg);
          if(result!=='unknown')return mark(result==='busy'?'busy':'unavailable','send');
        }
        for(let i=0;i<(checkOnly?6:60)&&valid();i++){
          await sleep(1500);
          const result=await invoke('check');
          if(result==='saved'||result==='failed')return mark(result);
          if(result==='sent'&&link.receipt.state!=='sent')mark('sent');
          if(result==='wrong')return;
        }
      }catch{
        if(valid()&&link.receipt.state==='queued')mark('unavailable',stage);
      }finally{
        clearTimeout(deadline);
        if(view&&!view.webContents.isDestroyed())view.webContents.close();
        current=null;
      }
    }
    tail=tail.then(run,run);
    return tail;
  }
  function recover(projects){
    for(const p of projects)for(const link of p.threadLinks||[]){
      const r=link.receipt;
      // Only migrate pre-v2 attempts that stopped before finding a destination.
      if(r?.state==='unavailable'&&!r.version&&!r.target&&link.id.startsWith('local:'))enqueue(p.key,link);
    }
  }
  return {enqueue,recover,close(){closed=true;if(current&&!current.webContents.isDestroyed())current.webContents.close()}};
}
module.exports={create,page};
