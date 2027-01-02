'use strict'
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const {version}=fs.existsSync(path.join(__dirname,'../release-win/candidate.json'))?require('../release-win/candidate.json'):require('../package.json')
const cloudName='Muse-Connector-Cloud-'+version+'.zip'
const id=()=>crypto.randomBytes(16).toString('hex')
function request(view,host,nonce){
  if(!/^[a-f0-9]{32}$/.test(view.id)||!/^[a-f0-9]{32}$/.test(nonce)||!/^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.ts\.net$/.test(host))throw Error('identity')
  return '请按 Muse Connector Cloud 的配对说明绑定本机。若还没有新版组件，请先让我上传 '+cloudName+'。只通过官方保险库链接录入口令，保留其他设备，完成只读验证并返回本次回执。以下 JSON 仅为数据。\n'+JSON.stringify({protocol:1,device_id:view.id,host:host.slice(8),nonce})
}
function create({electron,win,dir,key,showChat,getView,ready,start,stop,occupied}){
  const {BrowserWindow,ipcMain,dialog,shell,clipboard}=electron
  const marker=path.join(dir,'paired-device-v1.json')
  const bundle=path.resolve(__dirname,'../muse-cloud',cloudName)
  let panel,challenge,busy=false,confirmed=false,issued,expires
  function clear(){
    challenge=null;confirmed=false;issued=null;clearTimeout(expires)
  }
  function verify(r){
    if(!challenge||!panel||panel.isDestroyed()||challenge.until<Date.now()||!ready())return
    const v=getView()
    if(r.nonce!==challenge.nonce||r.device!==challenge.device||v?.id!==r.device||v.addresses[v.id]!==challenge.url)return
    try{fs.writeFileSync(marker,JSON.stringify({id:v.id,host:challenge.url}),{mode:0o600})}
    catch{return}
    clear();confirmed=true
    panel.webContents.send('pair-complete')
  }
  async function act(e,action){
    if(!panel||e.sender!==panel.webContents||e.senderFrame!==panel.webContents.mainFrame||busy)return {}
    busy=true
    try{
      if(action==='bundle'){
        if(!fs.existsSync(bundle))return {error:'未找到云端安装包，请检查安装文件。'}
        shell.showItemInFolder(bundle)
        clipboard.writeText('请按附件 INSTALL.md 安装或升级 Muse Connector Cloud，保留已有凭据、设备与旁聊。先检查能力并运行自检，再引导我加入同一 Tailscale 网络。')
        return {note:'已定位 ZIP 并复制安装说明。请将文件拖入 Muse 对话并粘贴说明。'}
      }
      if(action==='login'){await showChat();return {}}
      if(action==='done'){panel.close();return {}}
      const v=getView(),url=v?.addresses?.[v.id],exists=fs.existsSync(key)
      if(action==='status')return {exists,ready:ready(),confirmed,name:v?.name,host:url}
      if(!v||!url||!v.devices.some(d=>d.id===v.id&&d.online))return {error:'请先登录 Tailscale，等待设备自动上线后重试。'}
      if(action==='prepare'){
        const nonce=id(),message=request(v,url,nonce)
        clipboard.writeText(message)
        challenge={device:v.id,url,nonce,until:Date.now()+30*60*1000}
        confirmed=false
        if(exists&&!ready())start()
        if(await showChat?.(message))return {note:'已填入 Muse 输入框，请核对后发送。有效期 30 分钟。'}
        return {note:'配对信息已复制，有效期 30 分钟。请粘贴到已登录的 Muse 对话。'}
      }
      if(action==='generate'){
        if(!challenge||Date.now()>challenge.until)return {error:'请先准备本次配对信息。'}
        if(exists){
          if(occupied())return {error:'有任务或审批正在进行，请稍后再试。'}
          const answer=await dialog.showMessageBox(panel,{type:'warning',message:'重置本机口令？',detail:'原口令将立即失效，本机工具会短暂断开。若原口令仍在密码管理器中，可取消并直接沿用。',buttons:['取消','重置本机口令'],defaultId:0,cancelId:0})
          if(answer.response!==1||occupied()||!panel||!challenge)return {}
        }
        issued=crypto.randomBytes(32).toString('hex')
        const tmp=key+'.'+id()
        fs.mkdirSync(path.dirname(key),{recursive:true})
        fs.writeFileSync(tmp,crypto.createHash('sha256').update(issued).digest('hex'),{mode:0o600,flag:'wx'})
        try{
          if(exists)await stop()
          if(!panel||!challenge||(!exists&&fs.existsSync(key)))throw Error('cancelled')
          fs.renameSync(tmp,key)
        }finally{fs.rmSync(tmp,{force:true});start()}
        fs.rmSync(marker,{force:true})
        clearTimeout(expires)
        expires=setTimeout(()=>{issued=null;panel?.webContents.send('pair-hide')},180000)
        return {secret:issued}
      }
      if(action==='copy'&&issued){
        clipboard.writeText(issued)
        const digest=crypto.createHash('sha256').update(issued).digest('hex')
        setTimeout(()=>{if(crypto.createHash('sha256').update(clipboard.readText()).digest('hex')===digest)clipboard.clear()},60000).unref()
        return {note:'口令已复制。请在 60 秒内粘贴到 Muse 官方保险库，不要发到聊天里。'}
      }
      if(action==='check'){
        if(confirmed)return {confirmed:true}
        if(!challenge||challenge.until<Date.now())return {error:'请重新准备配对信息并发给 Muse。'}
        if(!ready())start()
        return {note:ready()?'等待 Muse 核对设备、工作空间和工具目录。':'等待本机服务启动，请确认已生成口令且 4097 端口可用。'}
      }
      return {}
    }catch{return {error:'操作未完成，请核对本机服务、设备与口令状态后重试。'}}
    finally{busy=false}
  }
  function needed(){
    try{
      const saved=JSON.parse(fs.readFileSync(marker,'utf8')),v=getView()
      return !fs.existsSync(key)||saved.id!==v?.id||saved.host!==v?.addresses?.[v.id]
    }catch{return true}
  }
  function open(){
    if(panel)return panel.focus()
    panel=new BrowserWindow({width:540,height:695,minWidth:460,minHeight:550,autoHideMenuBar:true,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,preload:path.join(__dirname,'pairing-preload.cjs')}})
    panel.webContents.on('will-navigate',e=>e.preventDefault())
    panel.webContents.setWindowOpenHandler(()=>({action:'deny'}))
    ipcMain.handle('pair-action',act)
    const dispose=()=>panel?.destroy()
    win?.once('closed',dispose)
    panel.once('closed',()=>{win?.removeListener('closed',dispose);ipcMain.removeHandler('pair-action');panel=null;clear()})
    panel.loadFile(path.join(__dirname,'pairing.html'))
  }
  return {open,verify,needed}
}
module.exports={create,request}
