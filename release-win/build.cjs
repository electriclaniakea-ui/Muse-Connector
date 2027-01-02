const fs=require('fs'),p=require('path'),{execFileSync:run}=require('child_process')
process.chdir(p.dirname(__dirname))
const {version,previous}=require('./release.json')
if(![version,previous].every(v=>/^\d+\.\d+\.\d+$/.test(v)))throw Error('Invalid release')
fs.writeFileSync('release-win/release.nsh','!define VERSION "'+version+'"\n!define PREVIOUS "'+previous+'"\n')
const bin='release-win/stage-'+version,app=bin+'/resources/app/',rt=app+'runtime/'
const copy=(s,d,filter)=>fs.cpSync(s,d,{recursive:true,filter})
const read=f=>fs.readFileSync(f,'utf8'),write=(f,s)=>fs.writeFileSync(f,s)
if(fs.existsSync(bin))throw Error('Use an empty stage')
copy('runtime/node_modules/electron/dist',bin)
fs.renameSync(bin+'/electron.exe',bin+'/Muse Connector.exe')
const tracked=run('git',['-c','core.quotePath=false','ls-files','-z','runtime','MCP','gateway/gateway.js','docs/MUSE-SETUP.md','README.md'],{encoding:'utf8'}).split('\0').filter(Boolean)
run('python',['muse-cloud/build.py','--release'],{stdio:'inherit'})
const cloud='muse-cloud/Muse-Connector-Cloud-'+version+'.zip'
copy(cloud,app+cloud)
const modules=['tray.cjs','task-journal.mjs','supervisor.cjs','pairing.cjs','pairing.html','pairing-preload.cjs','muse-theme.cjs','muse.ico','muse.png','device-sync.cjs','mcp-folders.cjs','notices.cjs','residents.mjs','residents-smoke.cjs','route-receipt.cjs','thread-registry.cjs'].map(name=>'runtime/'+name)
for(const f of new Set([...tracked,...modules,'docs/multi-device.md','docs/runtime-refactor-status.md']))if(!/^(runtime\/(?:route-id-smoke\.cjs|\.agents\/|(?:mcp-folders(?:-ui)?|notices|device-sync|device-ui)-smoke\.)|MCP\/\.gitignore|runtime\/skill-source-(check|live)\.|runtime\/(?:desktop-mcp|supervisor|runtime-policy)-test\.)/.test(f))copy(f,app+f)
for(const d of ['node_modules','cherry-policy/node_modules'])copy('runtime/'+d,rt+d,f=>!['electron','.bin','.cache'].includes(p.basename(f))&&!fs.lstatSync(f).isSymbolicLink())
copy(process.execPath,app+'node.exe')
copy('runtime/.python-local/uv.exe',rt+'uv.exe')
write(app+'package.json',JSON.stringify({name:'muse-connector-release',productName:'Muse Connector Release',version,main:'main.cjs'}))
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
for(const f of ['updater.cjs','update-agent.cjs','update-tree.cjs','main.cjs','wizard.cjs','wizard.html','preload.cjs','checks.cjs'])copy('release-win/'+f,app+f)


edit('runtime/project-model/index.cjs',"forbidden && isSameOrInside(target, forbidden)","forbidden && [forbidden,path.join(process.env.LOCALAPPDATA,'MuseConnector')].some(dir=>isSameOrInside(target,dir))")

edit(desktop,"app.whenReady().then(async()=>{","app.whenReady().then(async()=>{ if(!test&&!checking){const start=await require('../wizard.cjs')();if(!start){app.quit();return}}")
const launcher=require('../runtime/workspace-launch.cjs')
for(const mode of ['background','light','rdp'])launcher.rpc(mode,p.join(app,'MCP',mode,'Muse-'+mode+'.exe'))
write(rt+'workspace-launch.cjs',`const path=require('node:path')
exports.rpc=mode=>{
 if(!['background','light','rdp'].includes(mode))throw Error('Invalid MCP')
 return path.join(__dirname,'../MCP',mode,'Muse-'+mode+'.exe')
}
`)
edit('MCP/catalog.cjs',"path.resolve(process.env.ProgramFiles,'nodejs','node.exe')","path.resolve(__dirname,'../node.exe')")
edit('MCP/catalog.cjs',"path.join(optional,'.venv','Scripts','python.exe')","path.join(process.env.LOCALAPPDATA,'MuseConnectorRelease','windows-mcp','Scripts','python.exe')")
copy('release-win/Install-Windows-MCP.cmd',bin+'/Install-Windows-MCP.cmd')
console.log('staged')
