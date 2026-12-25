const {app,BrowserWindow,ipcMain}=require('electron');
const fs=require('fs'),path=require('path'),assert=require('node:assert/strict');
const tmp=fs.mkdtempSync(path.join(require('os').tmpdir(),'MuseFolderUI-'));
app.setPath('userData',tmp);
app.disableHardwareAcceleration();
const watchdog=setTimeout(()=>app.exit(1),20000);
app.whenReady().then(async()=>{
 const win=new BrowserWindow({show:false,webPreferences:{sandbox:true,preload:path.join(__dirname,'panel.cjs')}});
 const ui=s=>win.webContents.executeJavaScript(s);
 const send=(kind,data)=>win.webContents.send('update',{kind,data});
 const api=require('./projects.cjs')({test:true,send,stop:async()=>{}});
 try{
   const root=path.join(tmp,'sample');fs.mkdirSync(root);
   api.current().root=root;
   fs.writeFileSync(path.join(root,'.mcp.json'),JSON.stringify({mcpServers:{example:{command:'node',args:[path.join(__dirname,'mcp-demo.mjs')]}}}));
   ipcMain.on('action',async(e,a,v)=>{
     if(!['mcpScan','mcpRescan','mcpImport'].includes(a))return;
     await api.change(a,v);send('mcpDone',true);
   });
   win.webContents.on('console-message',(e,...args)=>{if(e.level==='error')console.error(e.message)});
   await win.loadFile(path.join(__dirname,'panel.html'));
   api.sync();send('library','mcp');
   async function wait(s){
     for(let n=0;n<80;n++){if(await ui(s))return;await new Promise(r=>setTimeout(r,70))}
     throw Error(s+' '+await ui('mcpResults.textContent'))
   }
   await wait('mcpScan.offsetWidth>0');
   await ui('mcpScan.click()');
   await wait('mcpCandidates.querySelectorAll("input").length===1 && mcpImport.disabled');
   fs.writeFileSync(path.join(root,'new.js'),'');
   await wait('!mcpChanged.hidden');
   await ui('mcpRescan.click()');
   await wait('!mcpRescan.disabled && mcpChanged.hidden');
   await ui('mcpCandidates.querySelector("input").click();mcpImport.click()');
   await wait('serverList.querySelectorAll("details").length===1 && mcpConfirm.hidden');
   assert.deepEqual(api.servers()[0].allowed,[]);
   console.log('PASS Electron scan, change notice, rescan, select, test and import');
 }finally{api.dispose();win.destroy()}
}).then(()=>{clearTimeout(watchdog);app.exit(0)},e=>{console.error(e);app.exit(1)});
