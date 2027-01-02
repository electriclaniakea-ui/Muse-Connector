'use strict'
const electron=require('electron')
const {app,BrowserWindow,ipcMain}=electron
const assert=require('node:assert/strict')
const path=require('node:path')
const runtime=path.resolve(__dirname,'../runtime')
app.setPath('userData',require('node:fs').mkdtempSync(path.join(require('node:os').tmpdir(),'mc-general-')))
app.whenReady().then(async()=>{
  const win=new BrowserWindow({show:false,webPreferences:{preload:path.join(runtime,'panel.cjs'),sandbox:true}})
  const ui=code=>win.webContents.executeJavaScript(code)
  const prefs={}
  let icon,menu
  const hide=require('../runtime/tray.cjs')({app,Tray:class extends electron.Tray{
    constructor(file){super(file);icon=this}
  },Menu:{buildFromTemplate:items=>menu=electron.Menu.buildFromTemplate(items)}},win,()=>prefs,()=>win.close())
  win.on('close',e=>{if(hide())e.preventDefault()})
  const send=(kind,data)=>win.webContents.send('update',{kind,data})
  ipcMain.on('action',(_,name,value)=>{
    if(name==='library')send('library',value)
    if(name==='general')prefs[value.key]=value.enabled
  })
  await win.loadFile(path.join(runtime,'panel.html'))
  send('model',{active:0,projects:[{key:'test',name:'Test',root:runtime,folders:[runtime],enabled:[],mode:'ask',links:[]}],catalog:[],available:[]})
  await ui('library.click()')
  await new Promise(r=>setTimeout(r,200))
  assert.equal(await ui('pageTitle.textContent'),'常规')
  assert(await ui('autoConnect.checked&&!closeToTray.checked&&!minimizeToTray.checked&&closeToTray.offsetWidth>0'))
  assert.equal(await ui('[...document.querySelectorAll("#tabs button")].map(b=>b.dataset.tab).join(",")'),'general,appearance,project,devices,network,skills,mcp,logs,guide,about')
  assert(await ui('loginStart.disabled&&!startHidden.checked&&rememberWindow.checked&&rememberRail.checked&&notifyDone.checked&&notifyReview.checked&&notifyPreview.checked&&!quietFocus.checked&&autoUpdate.checked'))
  send('release',{current:'2.3.0',message:'ready',available:true,lastUpdate:'test result'})
  assert(await ui('!generalInstall.hidden&&lastUpdate.textContent==="test result"'))
  assert(!hide())
  await ui('closeToTray.click();minimizeToTray.click();autoConnect.click()')
  await new Promise(r=>setTimeout(r,150))
  assert.deepEqual(prefs,{closeToTray:true,minimizeToTray:true,autoConnect:false})
  prefs.startHidden=true
  assert(hide('startHidden'))
  win.showInactive()
  win.close()
  assert(!win.isDestroyed()&&!win.isVisible())
  hide.update('state','online')
  hide.update('queue',[{running:false}])
  icon.emit('click')
  assert(win.isVisible())
  const minimized=require('node:events').once(win,'minimize')
  win.minimize()
  await minimized
  assert(!win.isVisible())
  app.emit('second-instance')
  assert(win.isVisible())
  win.museInstallingUpdate=true
  assert(!hide())
  win.museInstallingUpdate=false
  const closed=require('node:events').once(win,'closed')
  app.on('window-all-closed',()=>{})
  menu.items.at(-1).click()
  await closed
  assert(win.isDestroyed())
  console.log('PASS general, tray, restore, second instance, update bypass and exit')
  app.exit(0)
}).catch(e=>{console.error(e);app.exit(1)})
