'use strict'
// Run outside the installation tree. Never terminate processes by name.
const fs=require('node:fs'),path=require('node:path')
const {spawn,execFileSync}=require('node:child_process')
const {setTimeout:delay}=require('node:timers/promises')
const {hash,version}=require('./update-tree.cjs')
const join=path.join
function running(bin){
  const command="$ErrorActionPreference='Stop';[Console]::OutputEncoding=[Text.Encoding]::UTF8;Get-CimInstance Win32_Process | Where-Object {$_.ExecutablePath -and $_.ExecutablePath.StartsWith($env:MC_BIN,[StringComparison]::OrdinalIgnoreCase)} | ForEach-Object {Write-Output ($_.ProcessId.ToString()+' '+$_.ExecutablePath)}"
  return execFileSync(join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile','-NonInteractive','-Command',command],{windowsHide:true,encoding:'utf8',timeout:12000,env:{...process.env,MC_BIN:bin+path.sep}}).trim()
}
function installed(bin){
  try{
    if(fs.lstatSync(bin).isSymbolicLink()||!fs.statSync(join(bin,'Muse Connector.exe')).isFile()||
      !fs.statSync(join(bin,'resources/app/main.cjs')).isFile())return ''
    return version(bin)
  }catch{return ''}
}
function rollback(bin,old){
  const previous=join(path.dirname(bin),'previous')
  if(installed(previous)!==old)throw Error('未找到匹配的备份，已保留现场')
  const failed=join(path.dirname(bin),'recovery-'+Date.now()+'-failed')
  const exists=fs.existsSync(bin)
  if(exists)fs.renameSync(bin,failed)
  try{fs.renameSync(previous,bin)}
  catch(e){if(exists)fs.renameSync(failed,bin);throw e}
}
function launch(bin){
  const child=spawn(join(bin,'Muse Connector.exe'),['--after-update'],{cwd:bin,detached:true,stdio:'ignore'})
  return new Promise((resolve,reject)=>{
    child.once('error',reject)
    child.once('spawn',()=>{child.unref();resolve(child)})
  })
}
function record(dir,message){
  fs.appendFileSync(join(dir,'updates.log'),new Date().toISOString()+' '+message+'\n')
}
function status(dir,info){
  const file=join(dir,'update-result.json')
  fs.writeFileSync(file+'.tmp',JSON.stringify(info))
  fs.renameSync(file+'.tmp',file)
  record(dir,info.message)
}
function confirm(dir,current){
  const file=join(dir,'update-result.json')
  if(!fs.existsSync(file))return ''
  const info=JSON.parse(fs.readFileSync(file,'utf8'))
  if(info.phase==='installing'&&current!==info.target){
    return '上次升级到 '+info.target+' 尚未确认完成。当前版本 '+current+'，请查看更新记录。'
  }
  if(info.phase==='starting'||info.phase==='installing'){
    info.phase=current===info.target?'ready':'failed'
    info.message=info.phase==='ready'?'已启动新版本 '+current:'更新未完成，当前版本 '+current+'，目标 '+info.target
    status(dir,info)
  }
  return info.message
}
async function run(job,ops={}){
  const {bin,dir,old,target,file,sha256}=job
  const scan=ops.running||running,start=ops.launch||launch
  const report=(phase,message)=>status(dir,{phase,message,target,old})
  let activated=false,started=false
  try{
    const deadline=Date.now()+90000
    let last=''
    for(;;){
      let locks
      try{locks=scan(bin)}catch{throw Error('无法检查本机进程，请检查 Windows 管理服务或手动更新')}
      if(!locks)break
      if(last!==locks)record(dir,'等待进程 PID 和路径：'+locks)
      last=locks
      if(Date.now()>deadline)throw Error('仍有进程占用，请关闭后重试：'+locks)
      await delay(900)
    }
    if(installed(bin)!==old)throw Error('本机版本已变化，已停止安装')
    if(hash(file)!==sha256)throw Error('安装前文件校验失败')
    const code=await (ops.install||(()=>new Promise((resolve,reject)=>{
      const child=spawn(file,['/S','/MANAGED'],{cwd:path.dirname(file),stdio:'ignore',windowsHide:true})
      child.once('error',reject);child.once('exit',resolve)
    })))()
    record(dir,'安装器退出码 '+code)
    activated=code===0
    if(code!==0)throw Error(code===42?'增量校验失败，请改用完整包':'安装器退出码 '+code+'，请检查占用或安装目录')
    if(installed(bin)!==target)throw Error('安装版本核对失败')
    report('starting','正在确认 '+target+' 启动结果')
    const child=await start(bin)
    started=true
    for(let n=0;n<240;n++){
      const state=JSON.parse(fs.readFileSync(join(dir,'update-result.json'),'utf8'))
      if(state.phase==='ready'&&state.target===target){
        const previous=join(path.dirname(bin),'previous')
        if(installed(previous)===old&&installed(bin)===target){
          try{fs.rmSync(previous,{recursive:true,maxRetries:2})}catch{record(dir,'旧版备份仍占用，已保留')}
        }
        return
      }
      if(child.exitCode!=null||child.signalCode){started=false;throw Error('新版在完成启动前退出')}
      await delay(500)
    }
    record(dir,'启动确认超时，保留备份，不强制结束程序')
  }catch(e){
    let reason=e.code||e.message
    try{
      if(activated&&!started&&!scan(bin)){
        rollback(bin,old)
        reason+='，已回滚至 '+old
        if(!ops.install){
          try{execFileSync(join(process.env.SystemRoot,'System32/reg.exe'),['add','HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\MuseConnectorRelease','/v','DisplayVersion','/d',old,'/f'],{windowsHide:true})}
          catch{record(dir,'系统版本登记未恢复')}
        }
      }
    }catch(err){reason+='，恢复失败 '+(err.code||err.message)}
    report('failed','更新到 '+target+' 未完成。'+reason)
    if(!started&&installed(bin)===old)await start(bin)
  }
}
module.exports={run,confirm,record,status,installed,rollback}
if(require.main===module){
  const job=JSON.parse(process.argv[2])
  process.once('message',msg=>{
    if(msg!=='install')return process.exit(1)
    process.disconnect()
    run(job).catch(e=>{
      try{record(job.dir,'升级程序异常 '+(e.code||e.message))}catch{}
    }).finally(()=>{
      try{fs.unlinkSync(job.file)}catch{}
      try{fs.rmdirSync(path.dirname(job.file))}catch{}
    })
  })
  process.send('ready')
}
