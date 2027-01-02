'use strict'
const path=require('node:path')
module.exports=function attachTray({app,Menu,Tray},win,preferences,exit){
  let tray,quitting=false,connection='未连接',pending=0
  function tooltip(){
    tray?.setToolTip('Muse Connector · '+connection+(pending?' · '+pending+' 项待审批':'')+' · 点击打开')
  }
  const restore=()=>{
    if(quitting||win.isDestroyed())return
    if(win.isMinimized())win.restore()
    win.show()
    win.focus()
  }
  function hide(key){
    if(quitting||win.museInstallingUpdate||!preferences()?.[key])return
    if(!tray){
      try{
        tray=new Tray(path.join(__dirname,'muse.ico'))
        tooltip()
        tray.on('click',restore)
        tray.setContextMenu(Menu.buildFromTemplate([
          {label:'打开 Muse Connector',click:restore},
          {type:'separator'},
          {label:'断开并退出',click:()=>{quitting=true;exit()}}
        ]))
      }catch{
        tray?.destroy()
        tray=null
        return
      }
    }
    win.hide()
    return true
  }
  const quit=()=>{quitting=true}
  app.on('before-quit',quit)
  app.on('second-instance',restore)
  win.on('query-session-end',quit)
  win.on('minimize',()=>hide('minimizeToTray'))
  win.once('closed',()=>{
    app.off('second-instance',restore)
    app.off('before-quit',quit)
    tray?.destroy()
  })
  const onClose=(key='closeToTray')=>hide(key)
  onClose.update=(kind,data)=>{
    if(kind==='state')connection=({online:'已连接',connecting:'连接中',failed:'连接失败',off:'未连接'})[data]||'未连接'
    else if(kind==='queue')pending=data.filter(row=>!row.running).length
    else return
    if(!win.isDestroyed())tooltip()
  }
  return onClose
}
