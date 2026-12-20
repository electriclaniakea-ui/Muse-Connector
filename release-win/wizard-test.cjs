const {app,BrowserWindow}=require('electron'),p=require('path'),fs=require('fs'),assert=require('assert/strict')
fs.mkdirSync(p.join(__dirname,'profile-next'),{recursive:true})
const profile=fs.mkdtempSync(p.join(__dirname,'profile-next','case-'))
app.setPath('userData',profile)
process.env.LOCALAPPDATA=profile
const base=p.join(__dirname,'verify-next/bin/resources/app')
const checks=require(p.join(base,'checks.cjs'))
assert.match(checks.portState(' TCP    0.0.0.0:4097  0.0.0.0:0 LISTENING 231'),/231/)
assert.equal(checks.portState(' TCP 127.0.0.1:40970 0.0.0.0:0 LISTENING 421'),'可用')
assert.equal(checks.route('No serve config.'),'未配置')
assert.match(checks.route('http://127.0.0.1:40970'),/其他/)
assert.match(checks.route('http://127.0.0.1:4097'),/已配置/)
let port='已占用，PID 123'
checks.check=async()=>({port,network:'未安装，请下载安装',serve:'等待网络',token:fs.existsSync(checks.key)?'已保存':'待创建',python:'可选'})
const Original=BrowserWindow
const file=p.join(base,'wizard.cjs')
const mod=new (require('module').Module)(file)
mod.filename=file
mod._compile(fs.readFileSync(file,'utf8').replace('new BrowserWindow({','new BrowserWindow({show:false,'),file)
app.on('window-all-closed',()=>{})
setTimeout(()=>app.exit(2),20000)
app.whenReady().then(async()=>{
 const result=mod.exports()
 const win=Original.getAllWindows()[0]
 await new Promise(r=>win.webContents.once('did-finish-load',r))
 const ui=js=>win.webContents.executeJavaScript(js)
 const wait=async js=>{for(let i=0;i<100;i++){if(await ui(js))return;await new Promise(r=>setTimeout(r,40))}throw Error(js)}
 await wait("!$('refresh').disabled")
 await ui("$('generate').click()")
 await wait("document.querySelector('input').value.length===64")
 assert(!fs.existsSync(checks.key))
 await ui("$('save').click()")
 await wait("$('token').textContent==='已保存'")
 assert.equal(fs.readFileSync(checks.key,'utf8').length,64)
 assert(await ui("$('start').disabled && document.querySelector('input').value===''"))
 port='可用'
 await ui("$('refresh').click()")
 await wait("!$('start').disabled")
 await ui("$('start').click()")
 assert(await result)
 console.log('PASS hidden wizard, isolated token, busy port, start, route parsing')
 app.exit(0)
}).catch(e=>{console.error(e);app.exit(1)})
