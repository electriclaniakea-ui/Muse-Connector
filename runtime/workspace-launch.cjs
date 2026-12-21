const fs=require('node:fs')
const path=require('node:path')
const {execFileSync}=require('node:child_process')
const source=path.resolve(__dirname,'../workspace-lab/v7')
const files='Desktop Background Lab Tests Light TrayHost DeskFit LightMetrics LightWindow Workbench SessionStats ReuseTests'.split(' ').map(n=>path.join(source,n+'.cs'))
function build(exe,extra=[],sources=files){
  const fx=path.join(process.env.SystemRoot,'Microsoft.NET/Framework64/v4.0.30319')
  fs.mkdirSync(path.dirname(exe),{recursive:true})
  execFileSync(path.join(fx,'csc.exe'),['/nologo','/codepage:65001','/target:winexe','/platform:x64','/out:'+path.resolve(exe),'/r:System.Windows.Forms.dll','/r:System.Drawing.dll','/r:Microsoft.CSharp.dll',...['UIAutomationClient','UIAutomationTypes','WindowsBase'].map(x=>'/r:'+path.join(fx,'WPF',x+'.dll')),...sources,...extra],{windowsHide:true})
  return exe
}
function resolveWorkspace(packaged){
  if(packaged)return path.resolve(__dirname,'../workspace/Muse-Workspace.exe')
  const exe=path.join(source,'Muse-Workspace-Lab-v7.exe')
  if(!fs.existsSync(exe)||files.some(f=>fs.statSync(f).mtimeMs>fs.statSync(exe).mtimeMs))build(exe)
  return exe
}
function rpc(mode,destination){
  if(!['background','light','rdp'].includes(mode))throw Error('mode')
  const exe=destination||path.resolve(__dirname,'../MCP',mode,'Muse-'+mode+'.exe')
  const units={background:['Background','BackgroundRpc'],light:['Light','DeskFit','LightRpc'],rdp:['Desktop','SessionStats','Workbench','RdpFrame','RdpRpc']}
  const extra=['Rpc',...units[mode]].map(n=>path.join(source,n+'.cs'))
  if(destination||!fs.existsSync(exe)||[...extra,__filename].some(f=>fs.statSync(f).mtimeMs>fs.statSync(exe).mtimeMs))
    build(exe,['/main:Rpc','/r:System.Web.Extensions.dll','/define:RPC_'+mode.toUpperCase()],extra)
  return exe
}
module.exports={build,resolveWorkspace,rpc}
