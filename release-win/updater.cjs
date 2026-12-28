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
async function receive(response,max,write){
  if(!response.ok||!response.url.startsWith('https://'))throw Error('下载失败')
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
function create(app,win,send){
  const {dialog,net,shell}=require('electron')
  const current=app.getVersion(),bin=path.dirname(process.execPath)
  const fetcher=(url,opts)=>net.fetch(url,{...opts,credentials:'omit',cache:'no-store'})
  let busy=false,offer=null,last=0,state={current,message:'尚未检查更新'}
  const show=(message,props={})=>{state={current,message,...props};send('release',state)}
  function ready(reason=''){
    const item=offer.patch||offer.full
    show(reason+'发现 '+offer.version+' · '+(offer.patch?'增量包':'完整包')+' · '+(item.size/1048576).toFixed(2)+' MB',{available:true})
  }
  return async function update(op){
    if(op==='show'||busy||(op==='auto'&&Date.now()-last<3600000))return send('release',state)
    if(op==='notes')return shell.openExternal(root+(offer?'tag/v'+offer.version:'latest'))
    busy=true
    let temp
    try{
      if(op!=='install'||!offer){
        offer=null;last=Date.now();show('正在检查更新…',{busy:true})
        const chunks=[]
        await receive(await fetcher(root+'latest/download/latest.json',{signal:AbortSignal.timeout(20000)}),65536,b=>chunks.push(b))
        offer=select(JSON.parse(Buffer.concat(chunks).toString()),current)
        if(!offer)return show('已是最新版本')
        if(offer.patch){
          show('正在核对本机版本…',{busy:true})
          const digest=await new Promise(resolve=>execFile(path.join(__dirname,'node.exe'),
            [path.join(__dirname,'update-tree.cjs'),'--digest',bin],{windowsHide:true,timeout:180000},
            (err,out)=>resolve(err?'':out.trim())))
          if(digest!==offer.patch.base)offer.patch=null
        }
        return ready()
      }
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
      show('校验通过，正在重启…',{busy:true})
      const child=spawn(file,['/RESTART'],{cwd:temp,detached:true,stdio:'ignore',windowsHide:true})
      await new Promise((resolve,reject)=>child.once('spawn',resolve).once('error',reject))
      child.unref();temp=null;win.close()
    }catch(e){
      if(offer?.patch&&op==='install'){offer.patch=null;ready('增量包下载或校验失败，可改用完整包。')}
      else show('更新失败，请检查网络或前往版本页面下载。')
    }finally{
      busy=false
      if(temp)await fs.promises.rm(temp,{recursive:true,force:true}).catch(()=>{})
    }
  }
}
module.exports={create,select,download}
