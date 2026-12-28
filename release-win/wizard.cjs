const {BrowserWindow,ipcMain,shell,dialog,app}=require('electron')
const fs=require('fs'),p=require('path'),crypto=require('crypto')
const {check,exec,sys,ts,key,data}=require('./checks.cjs')
module.exports=async function(){
 const inbox=p.join(app.getPath('userData'),'Muse-Inbox')
 fs.mkdirSync(inbox,{recursive:true})
 const done=p.join(data,'setup.done')
 if(fs.existsSync(done)&&!process.argv.includes('--configure')){
  const s=await check()
  if(s.port==='可用'&&s.token==='已保存'&&s.network==='在线'&&s.serve.startsWith('已配置'))return true
 }
 const win=new BrowserWindow({icon:p.join(__dirname,'runtime/muse.ico'),width:680,height:720,minWidth:590,minHeight:600,autoHideMenuBar:true,webPreferences:{preload:p.join(__dirname,'preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false}})
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}))
 win.webContents.on('will-navigate',e=>e.preventDefault())
 let secret,busy=false,started=false
 let finish;const result=new Promise(resolve=>{finish=resolve;win.once('closed',()=>{ipcMain.removeHandler('setup');resolve(started)})})
 ipcMain.handle('setup',async(e,action)=>{
  if(e.senderFrame!==win.webContents.mainFrame||busy)return
  busy=true
  try{
   if(action==='generate'&&!fs.existsSync(key))return {secret:secret??=crypto.randomBytes(32).toString('hex')}
   if(action==='save'&&secret){
    fs.mkdirSync(data,{recursive:true})
    fs.writeFileSync(key,crypto.createHash('sha256').update(secret).digest('hex'),{flag:'wx'})
    secret=null
   }
   if(action==='download')await shell.openExternal('https://tailscale.com/download/windows')
   if(action==='serve'){
    const answer=await dialog.showMessageBox(win,{message:'允许通过 Tailscale Serve 将本机 4097 提供给私网中有访问权的设备？',buttons:['取消','允许'],cancelId:0,defaultId:0})
    if(answer.response===1){
     const s=await check()
     if(s.serve!=='未配置'||s.port!=='可用')return {error:'网络或端口状态已变，未更改转发'}
     await exec(ts,['serve','--bg','http://127.0.0.1:4097'],30000)
    }
   }
   if(action==='python'){
    await exec(p.join(sys,'WindowsPowerShell/v1.0/powershell.exe'),['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',p.join(__dirname,'runtime/setup-python.ps1')],900000)
    fs.writeFileSync(p.join(data,'python/installed.ok'),'ok')
   }
   const s=await check()
   if(action==='start'&&s.port==='可用'&&s.token==='已保存'){
    fs.writeFileSync(done,'1')
    started=true;win.hide();finish(true)
    app.once('browser-window-created',()=>setImmediate(()=>win.destroy()))
    return {started:true}
   }
   return {s}
  }catch{return {error:action==='python'?'Python 安装失败，请检查网络、磁盘空间后重试。':'操作未完成，请检查权限与网络后重新检测。'}}
  finally{busy=false}
 })
 await win.loadFile(p.join(__dirname,'wizard.html'))
 return result
}

