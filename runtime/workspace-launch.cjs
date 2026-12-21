const fs=require('node:fs')
const path=require('node:path')
const {execFileSync}=require('node:child_process')
const source=path.resolve(__dirname,'../workspace-lab/v7')
const files='Desktop Background Lab Tests Light TrayHost DeskFit LightMetrics LightWindow Workbench SessionStats ReuseTests'.split(' ').map(n=>path.join(source,n+'.cs'))
function build(exe){
  const fx=path.join(process.env.SystemRoot,'Microsoft.NET/Framework64/v4.0.30319')
  fs.mkdirSync(path.dirname(exe),{recursive:true})
  execFileSync(path.join(fx,'csc.exe'),['/nologo','/target:winexe','/platform:x64','/out:'+path.resolve(exe),'/r:System.Windows.Forms.dll','/r:System.Drawing.dll','/r:Microsoft.CSharp.dll',...['UIAutomationClient','UIAutomationTypes','WindowsBase'].map(x=>'/r:'+path.join(fx,'WPF',x+'.dll')),...files],{windowsHide:true})
  return exe
}
function resolveWorkspace(packaged){
  if(packaged)return path.resolve(__dirname,'../workspace/Muse-Workspace.exe')
  const exe=path.join(source,'Muse-Workspace-Lab-v7.exe')
  if(!fs.existsSync(exe)||files.some(f=>fs.statSync(f).mtimeMs>fs.statSync(exe).mtimeMs))build(exe)
  return exe
}
module.exports={build,resolveWorkspace}
