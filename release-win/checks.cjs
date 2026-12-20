const fs=require('fs'),p=require('path'),{promisify}=require('util')
const run=promisify(require('child_process').execFile)
const sys=p.join(process.env.SystemRoot,'System32')
const ts=p.join(process.env.ProgramFiles,'Tailscale','tailscale.exe')
const data=p.join(process.env.LOCALAPPDATA,'MuseConnectorRelease')
const key=p.join(data,'token.sha256')
const exec=async(f,args,timeout=10000)=>(await run(f,args,{windowsHide:true,timeout,maxBuffer:4194304})).stdout
function portState(list){
 const line=list.split(/\r?\n/).find(l=>/^\s*TCP\s+\S+:4097\s+\S+:0\s+/i.test(l))
 return line?'已占用，PID '+line.trim().split(/\s+/).pop()+'。保留现有连接，稍后再试':'可用'
}
function route(s){
 if(/http:\/\/127\.0\.0\.1:4097(?!\d)/.test(s))return '已配置，需在 Muse 验证'
 return (!s.trim()||/^No serve config\.?$/i.test(s.trim()))?'未配置':'存在其他转发，请手动核对'
}
async function check(){
 let port='无法检查',network='未安装，请下载安装',serve='等待网络',token='待创建'
 try{port=portState(await exec(p.join(sys,'netstat.exe'),['-ano','-p','tcp']))}catch{}
 if(fs.existsSync(key)){try{token=/^[a-f0-9]{64}$/i.test(fs.readFileSync(key,'utf8').trim())?'已保存':'摘要无效，未覆盖'}catch{token='无法读取'}}
 if(fs.existsSync(ts)){
  network='无法读取状态，请检查服务'
  try{let s=JSON.parse(await exec(ts,['status','--json']))
   network=s.BackendState==='Running'&&s.Self?.Online!==false?'在线':'请打开 Tailscale 并登录'
   if(network==='在线'){serve='无法读取转发';serve=route(await exec(ts,['serve','status']))}
  }catch{}
 }
 return {port,token,network,serve,python:fs.existsSync(p.join(data,'python/base/Scripts/python.exe'))&&fs.existsSync(p.join(data,'python/installed.ok'))?'已安装':'可选，需联网安装'}
}
module.exports={check,portState,route,exec,sys,ts,key,data}
