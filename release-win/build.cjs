const fs=require('fs'),p=require('path'),{execFileSync:run}=require('child_process')
process.chdir(p.dirname(__dirname))
const bin='release-win/stage-110',app=bin+'/resources/app/',rt=app+'runtime/'
const copy=(s,d,filter)=>fs.cpSync(s,d,{recursive:true,filter})
const read=f=>fs.readFileSync(f,'utf8'),write=(f,s)=>fs.writeFileSync(f,s)
if(fs.existsSync(bin))throw Error('Use an empty stage')
copy('runtime/node_modules/electron/dist',bin)
fs.renameSync(bin+'/electron.exe',bin+'/Muse Connector.exe')
for(const f of run('git',['-c','core.quotePath=false','ls-files','-z','runtime','gateway/gateway.js','docs/MUSE-SETUP.md','README.md'],{encoding:'utf8'}).split('\0').filter(Boolean))copy(f,app+f)
for(const d of ['node_modules','cherry-policy/node_modules'])copy('runtime/'+d,rt+d,f=>!['electron','.bin','.cache'].includes(p.basename(f))&&!fs.lstatSync(f).isSymbolicLink())
copy(process.execPath,app+'node.exe')
copy('runtime/.python-local/uv.exe',rt+'uv.exe')
write(app+'package.json',JSON.stringify({name:'muse-connector-release',productName:'Muse Connector Release',version:'1.1.0',main:'main.cjs'}))
const edit=(f,a,b)=>{const s=read(app+f);if(!s.includes(a))throw Error(a);write(app+f,s.replaceAll(a,b))}
const desktop='runtime/desktop.cjs',proj='runtime/projects.cjs',gw='gateway/gateway.js'
for(const f of [desktop,gw,'runtime/project-model/index.cjs'])edit(f,"'MuseConnector","'MuseConnectorRelease")
edit(desktop,"execPath:'node.exe'","execPath:path.join(__dirname,'../node.exe')")
edit(proj,"path.join(process.env.ProgramFiles,'nodejs','node.exe')","path.join(__dirname,'../node.exe')")
edit(proj,"path.join(__dirname,'../Muse-Inbox')","path.join(app.getPath('userData'),'Muse-Inbox')")
const data="path.join(process.env.LOCALAPPDATA,'MuseConnectorRelease',"
edit(gw,"path.join(ROOT, 'logs')",data+"'logs')")
edit(desktop,"path.join(__dirname,'../gateway/logs')",data+"'logs')")
edit('runtime/project-python.mjs',"fileURLToPath(new URL('./.python-local/',import.meta.url))",data+"'python')")
edit('runtime/kernel-pool.mjs',"fileURLToPath(new URL('.python-local/base/Scripts/python.exe',import.meta.url))","requirePath()")
edit('runtime/kernel-pool.mjs',"const manager=requirePath()", "const manager="+data+"'python/base/Scripts/python.exe')")
edit('runtime/setup-python.ps1',"Join-Path $PSScriptRoot '.python-local'","Join-Path $env:LOCALAPPDATA 'MuseConnectorRelease/python'")
edit('runtime/setup-python.ps1','(Get-Command uv.exe -CommandType Application -ErrorAction Stop).Source',"(Join-Path $PSScriptRoot 'uv.exe')")
for(const f of ['main.cjs','wizard.cjs','wizard.html','preload.cjs','checks.cjs'])copy('release-win/'+f,app+f)


edit('runtime/project-model/index.cjs',"forbidden && isSameOrInside(target, forbidden)","forbidden && [forbidden,path.join(process.env.LOCALAPPDATA,'MuseConnector')].some(dir=>isSameOrInside(target,dir))")

edit(desktop,"app.whenReady().then(async()=>{","app.whenReady().then(async()=>{ if(!test&&!checking){const start=await require('../wizard.cjs')();if(!start){app.quit();return}}")
const ws=app+'workspace/'
fs.mkdirSync(ws)
const source='workspace-lab/v7'
const fx=p.join(process.env.SystemRoot,'Microsoft.NET/Framework64/v4.0.30319')
const names='Desktop Background Lab Tests Light TrayHost DeskFit LightMetrics LightWindow Workbench SessionStats ReuseTests'.split(' ')
run(p.join(fx,'csc.exe'),['/nologo','/target:winexe','/platform:x64','/out:'+p.resolve(ws,'Muse-Workspace.exe'),'/r:System.Windows.Forms.dll','/r:System.Drawing.dll','/r:Microsoft.CSharp.dll',...['UIAutomationClient','UIAutomationTypes','WindowsBase'].map(x=>'/r:'+p.join(fx,'WPF',x+'.dll')),...names.map(x=>p.resolve(source,x+'.cs'))],{stdio:'inherit'})
edit('runtime/panel.html','<section id="taskBox"', '<section><div class="row"><h3>本机桌面</h3><button id="openWorkspace" title="打开工作桌面，默认仅恢复已有登录">工作桌面</button></div></section><section id="taskBox"')
edit(desktop,"if(action==='openLogs')",`if(action==='openWorkspace'){
      const exe=path.join(__dirname,'../workspace/Muse-Workspace.exe')
      if(test){if(fs.existsSync(exe))console.log('PASS workspace local action');return}
      const proc=require('node:child_process').spawn(exe,[],{cwd:path.dirname(exe),windowsHide:false,stdio:'ignore'})
      proc.on('error',()=>send('notice','工作桌面启动失败，请检查安装文件。'))
      proc.on('exit',code=>{if(code)send('notice','工作桌面已在运行或启动失败，请查看系统托盘。')})
      proc.unref()
      return
    }
    if(action==='openLogs')`)
edit(desktop,"console.log('ready event'",`await ui("document.getElementById('openWorkspace').click()")
      console.log('ready event'`)
console.log('staged')
