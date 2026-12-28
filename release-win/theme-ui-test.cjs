'use strict'
const {app, BrowserWindow, ipcMain, nativeTheme, session}=require('electron')
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const runtime=path.resolve(__dirname,'../runtime')
app.setPath('userData',fs.mkdtempSync(path.join(require('node:os').tmpdir(),'mc-theme-')))
app.whenReady().then(async()=>{
  const profile=session.fromPartition('theme-test')
  const cookies=profile.cookies
  await cookies.set({url:'https://muse.ai/',name:'theme',value:encodeURIComponent('{"mode":"light","accent":"blue"}'),secure:true})
  await require('../runtime/muse-theme.cjs').followSystem(cookies)
  assert.equal(decodeURIComponent((await cookies.get({name:'theme'}))[0].value),'{"accent":"blue"}')
  const panel=new BrowserWindow({show:false,webPreferences:{preload:path.join(runtime,'panel.cjs'),sandbox:true,contextIsolation:true}})
  const web=new BrowserWindow({show:false,webPreferences:{session:profile,sandbox:true}})
  ipcMain.on('action',(e,name,value)=>{if(e.sender===panel.webContents&&name==='appearance')nativeTheme.themeSource=value})
  await web.loadURL('data:text/html,<p>offline</p>')
  await panel.loadFile(path.join(runtime,'panel.html'))
  for(const mode of ['dark','light','system']){
    await panel.webContents.executeJavaScript('document.querySelector("input[value='+mode+'][name=theme]").click()')
    await new Promise(r=>setTimeout(r,500))
    assert.equal(nativeTheme.themeSource,mode)
    const dark=await web.webContents.executeJavaScript('matchMedia("(prefers-color-scheme: dark)").matches')
    assert.equal(dark,nativeTheme.shouldUseDarkColors)
    const color=await panel.webContents.executeJavaScript('getComputedStyle(document.querySelector(".brandMark")).backgroundColor')
    assert.equal(color,dark?'rgb(255, 255, 255)':'rgb(17, 17, 17)')
  }
  console.log('PASS three native theme modes, icon color and cookie')
  app.exit(0)
}).catch(e=>{console.error(e);app.exit(1)})
