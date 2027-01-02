'use strict'
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const {spawn,execFile}=require('node:child_process')
const root='https://github.com/electriclaniakea-ui/Muse-Connector/releases/'
const semver=/^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/
const number=v=>v.split('.').reduce((a,n)=>a*1000000n+BigInt(n),0n)
function select(data,current){
  if(!semver.test(current)||!semver.test(data.version)||data.schema!==1)throw Error('版本信息无效')
  const v=data.version
  if(number(v)<=number(current))return null
  function valid(a,name){
    return a?.name===name&&Number.isSafeInteger(a.size)&&a.size>0&&a.size<2147483648&&/^[0-9a-f]{64}$/.test(a.sha256)
  }
  if(!valid(data.full,'Muse-Connector-Setup-'+v+'-x64.exe'))throw Error('完整包信息无效')
  const p=data.patch
  const patch=p?.from===current&&/^[0-9a-f]{64}$/.test(p.base)&&p.size<data.full.size&&
    valid(p,'Muse-Connector-Update-'+current+'-to-'+v+'-x64.exe')?p:null
  return {version:v,full:data.full,patch}
}
// Electron net.fetch constructs a Response with an empty url. Track the
// destination ourselves and approve each redirect before following it.
function requestRelease(net,url,{signal}){
  return new Promise((resolve,reject)=>{
    if(!url.startsWith(root))throw Error('更新地址无效')
    signal.throwIfAborted()
    const req=net.request({url,method:'GET',redirect:'manual',credentials:'omit',cache:'no-store'})
    let current=url,hops=0,stream
    const cleanup=()=>signal.removeEventListener('abort',timeout)
    function fail(err){
      cleanup()
      if(stream)stream.destroy(err)
      else reject(err)
    }
    function timeout(){fail(signal.reason);req.abort()}
    signal.addEventListener('abort',timeout,{once:true})
    req.on('error',fail)
    req.on('redirect',(_status,_method,next)=>{
      try{
        const u=new URL(next,current)
        if(++hops>8||u.protocol!=='https:'||u.username||u.password||u.port||
           !(u.href.startsWith(root)||['release-assets.githubusercontent.com','objects.githubusercontent.com','github-releases.githubusercontent.com'].includes(u.hostname))){
          throw Error('更新跳转地址无效')
        }
        current=u.href
        req.followRedirect()
      }catch{fail(Error('更新跳转地址无效'));req.abort()}
    })
    req.once('response',res=>{
      stream=res
      res.once('end',cleanup)
      res.once('close',cleanup)
      res.once('error',cleanup)
      resolve({url:current,ok:res.statusCode===200,status:res.statusCode,body:res})
    })
    req.end()
  })
}
async function receive(response,max,write){
  if(!response.ok||!response.url.startsWith('https://')){
    response.body?.destroy?.()
    throw Error(response.status?'HTTP '+response.status:'下载失败')
  }
  let size=0
  for await(const bytes of response.body){
    size+=bytes.length
    if(size>max)throw Error('文件大小异常')
    await write(bytes,size)
  }
  return size
}
async function download(fetcher,version,asset,dir,progress){
  const file=path.join(dir,asset.name),hash=crypto.createHash('sha256')
  const fd=await fs.promises.open(file,'wx')
  try{
    const response=await fetcher(root+'download/v'+version+'/'+asset.name,{signal:AbortSignal.timeout(900000)})
    const size=await receive(response,asset.size,async(bytes,n)=>{
      hash.update(bytes);await fd.writeFile(bytes);progress(Math.floor(n*100/asset.size))
    })
    if(size!==asset.size||hash.digest('hex')!==asset.sha256)throw Error('安装包校验失败')
  }finally{await fd.close()}
  return file
}
function failure(e,stage){
  const msg=String(e?.message||'')
  const code=msg.match(/net::(ERR_[A-Z0-9_]+)/)?.[1]
  if(e?.name==='TimeoutError'||code==='ERR_TIMED_OUT')return stage+'超时，请稍后重试。'
  if(code)return stage+'失败（'+code+'）。请检查 GitHub 连接或代理设置。'
  if(/^HTTP \d{3}$/.test(msg))return stage+'失败（'+msg+'）。请打开版本页面核对。'
  if(['更新跳转地址无效','更新地址无效','安装包校验失败','文件大小异常','完整包信息无效','版本信息无效'].includes(msg))return stage+'失败：'+msg+'。'
  if(e instanceof SyntaxError)return '更新清单不是有效的 JSON，请检查下载地址是否被拦截。'
  if(['ENOSPC','EPERM','EACCES','ENOENT'].includes(e?.code))return stage+'失败（'+e.code+'）。请检查磁盘空间和文件权限。'
  return stage+'失败，请前往版本页面下载。'
}
function create(app,win,send,electron=require('electron'),occupied=()=>false){
  const agent=require('./update-agent.cjs')
  const dir=app.getPath('userData')
  let lastUpdate='',preferFull=false
  const {dialog,net,shell}=electron
  const current=app.getVersion(),bin=path.dirname(process.execPath)
  const fetcher=(url,opts)=>requestRelease(net,url,opts)
  let busy=false,offer=null,last=0,state={current,message:'尚未检查更新'}
  const show=(message,props={})=>{state={current,message,lastUpdate,...props};send('release',state)}
  function ready(reason=''){
    const item=offer.patch||offer.full
    show(reason+'发现 '+offer.version+' · '+(offer.patch?'增量包':'完整包')+' · '+(item.size/1048576).toFixed(2)+' MB',{available:true})
  }
  return async function update(op){
    if(op==='started'){
      try{
        lastUpdate=agent.confirm(dir,current)
        preferFull=lastUpdate.includes('增量校验失败')
        if(lastUpdate)state.lastUpdate=lastUpdate
        if(process.argv.includes('--after-update')){
          const message=lastUpdate||'已启动版本 '+current
          if(!lastUpdate)agent.record(dir,message)
          send('notice',message)
          if(lastUpdate.includes('未完成'))void dialog.showMessageBox(win,{type:'warning',message:'更新未完成',detail:lastUpdate})
        }
      }catch{send('notice','无法读取更新记录。')}
      return
    }
    if(op==='show'||busy||(op==='auto'&&Date.now()-last<3600000))return send('release',state)
    if(op==='notes')return shell.openExternal(root+(offer?'tag/v'+offer.version:'latest'))
    busy=true
    let temp,stage='读取更新清单'
    try{
      if(op!=='install'||!offer){
        offer=null;last=Date.now();show('正在检查更新…',{busy:true})
        const chunks=[]
        await receive(await fetcher(root+'latest/download/latest.json',{signal:AbortSignal.timeout(20000)}),65536,b=>chunks.push(b))
        offer=select(JSON.parse(Buffer.concat(chunks).toString().replace(/^\uFEFF/,'')),current)
        if(!offer)return show('已是最新版本')
        if(preferFull)offer.patch=null
        if(offer.patch){
          show('正在核对本机版本…',{busy:true})
          const digest=await new Promise(resolve=>execFile(path.join(__dirname,'node.exe'),
            [path.join(__dirname,'update-tree.cjs'),'--digest',bin],{windowsHide:true,timeout:180000},
            (err,out)=>resolve(err?'':out.trim())))
          if(digest!==offer.patch.base)offer.patch=null
        }
        return ready()
      }
      if(occupied())return ready('请先完成任务及审批。')
      stage='下载安装包'
      const item=offer.patch||offer.full
      const {response}=await dialog.showMessageBox(win,{type:'question',buttons:['下载并重启','取消'],defaultId:1,cancelId:1,
        message:'更新到 '+offer.version+'？',detail:'下载完成后将关闭并重启 Connector。请先等待本机任务结束。'})
      if(response!==0||win.isDestroyed())return
      temp=await fs.promises.mkdtemp(path.join(app.getPath('temp'),'MuseUpdate-'))
      let percent=-1
      show('正在下载…',{busy:true})
      const file=await download(fetcher,offer.version,item,temp,n=>{
        if(n!==percent){percent=n;show('正在下载 '+n+'%',{busy:true})}
      })
      if(win.isDestroyed())return
      if(occupied())return ready('有新任务或审批，已暂缓安装。')
      show('校验通过，正在重启…',{busy:true})
      stage='启动安装程序'
      const expected=path.join(process.env.LOCALAPPDATA,'Programs','Muse Connector Release','bin')
      if(expected.toLowerCase()!==bin.toLowerCase())return ready('安装位置不匹配，请手动更新。')
      const helper=path.join(dir,'update-worker')
      fs.mkdirSync(helper,{recursive:true})
      for(const name of ['node.exe','update-agent.cjs','update-tree.cjs']){
        fs.copyFileSync(path.join(__dirname,name),path.join(helper,name))
      }
      const job={bin,dir,old:current,target:offer.version,file,sha256:item.sha256}
      const child=spawn(path.join(helper,'node.exe'),[path.join(helper,'update-agent.cjs'),JSON.stringify(job)],
        {cwd:helper,detached:true,stdio:['ignore','ignore','ignore','ipc'],windowsHide:true})
      try{
        await new Promise((resolve,reject)=>{
          const timer=setTimeout(()=>reject(Error('helper timeout')),15000)
          child.once('message',m=>{clearTimeout(timer);m==='ready'?resolve():reject(Error('helper failed'))})
          child.once('error',reject);child.once('exit',()=>{clearTimeout(timer);reject(Error('helper stopped'))})
        })
        if(win.isDestroyed()||occupied()){child.kill();if(!win.isDestroyed())ready('有任务正在执行，请稍后重试。');return}
        agent.status(dir,{phase:'installing',old:current,target:offer.version,message:'正在从 '+current+' 升级到 '+offer.version})
        await new Promise((resolve,reject)=>child.send('install',err=>err?reject(err):resolve()))
      }catch(e){child.kill();throw e}
      child.unref();child.channel?.unref();temp=null;win.museInstallingUpdate=true;win.close()
    }catch(e){
      if(offer?.patch&&op==='install'&&stage==='下载安装包'){offer.patch=null;ready(failure(e,stage)+'可改用完整包。')}
      else show(failure(e,stage))
      try{agent.record(dir,stage+'失败 '+(e.code||e.name||''))}catch{}
    }finally{
      busy=false
      if(temp)await fs.promises.rm(temp,{recursive:true,force:true}).catch(()=>{})
    }
  }
}
module.exports={create,select,download,requestRelease}
