const {ipcRenderer:ipc}=require('electron')
window.addEventListener('DOMContentLoaded',()=>{
 const $=id=>document.getElementById(id)
 const hide=()=>{$('secret').value='';$('vault').hidden=true}
 const done=()=>{hide();$('actions').hidden=true;$('success').hidden=false;$('note').textContent=''}
 ipc.on('pair-complete',done)
 ipc.on('pair-hide',hide)
 async function act(action){
  const r=await ipc.invoke('pair-action',action)
  if(r.confirmed)return done()
  if(r.name)$('device').textContent=r.name+' · '+(r.host||'等待网络')
  if(r.exists!==undefined)$('generate').textContent=r.exists?'遗失口令？重置':'生成本机口令'
  if(r.note||r.error){$('note').textContent=r.error||r.note;$('note').className=r.error?'error':''}
  if(r.secret){$('vault').hidden=false;$('secret').value=r.secret;$('generate').textContent='遗失口令？重置';$('note').textContent='请保存口令，3 分钟后隐藏。'}
 }
 for(const b of document.querySelectorAll('button'))b.onclick=()=>act(b.id)
 act('status')
})
