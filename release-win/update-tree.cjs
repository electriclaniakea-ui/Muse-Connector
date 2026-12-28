'use strict'
const fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto')
const join=path.join
function hash(file){
  const h=crypto.createHash('sha256'),buf=Buffer.allocUnsafe(256*1024)
  const fd=fs.openSync(file,'r')
  try{let n;while((n=fs.readSync(fd,buf)))h.update(buf.subarray(0,n))}
  finally{fs.closeSync(fd)}
  return h.digest('hex')
}
function scan(root,dir='',map=new Map()){
  const base=join(root,dir)
  if(fs.lstatSync(base).isSymbolicLink())throw Error('Unexpected link')
  for(const item of fs.readdirSync(base,{withFileTypes:true})){
    const key=dir?dir+'/'+item.name:item.name
    if(item.isDirectory())scan(root,key,map)
    else if(item.isFile())map.set(key,hash(join(root,key)))
    else throw Error('Unexpected link or special file: '+key)
  }
  return map
}
function digest(map){
  return crypto.createHash('sha256').update(JSON.stringify([...map.keys()].sort().map(k=>[k,map.get(k)]))).digest('hex')
}
function version(dir){
  return JSON.parse(fs.readFileSync(join(dir,'resources/app/package.json'),'utf8')).version
}
function plan(base,target,out){
  const from=version(base),to=version(target)
  const old=scan(base),next=scan(target)
  fs.mkdirSync(out)
  const delta=join(out,'changed')
  fs.mkdirSync(delta)
  let count=0
  for(const [key,h] of next){
    if(old.get(key)===h)continue
    const dest=join(delta,key)
    fs.mkdirSync(path.dirname(dest),{recursive:true})
    fs.copyFileSync(join(target,key),dest)
    count++
  }
  const info={from,to,base:digest(old),target:digest(next),files:[...next.keys()]}
  fs.writeFileSync(join(out,'plan.json'),JSON.stringify(info))
  console.log({from,to,count,total:next.size,removed:[...old.keys()].filter(k=>!next.has(k)).length})
  return info
}
function prepare(root,payload){
  const info=JSON.parse(fs.readFileSync(join(payload,'plan.json'),'utf8'))
  const src=join(root,'bin'),dest=join(root,'incoming')
  if(version(src)!==info.from)throw Error('Wrong base version')
  const old=scan(src)
  if(digest(old)!==info.base)throw Error('Base files differ')
  fs.mkdirSync(dest)
  try{
    for(const key of info.files){
      if(!key||key.includes(':')||key.includes('\\')||key.split('/').some(s=>!s||s==='.'||s==='..'))throw Error('Invalid path')
      const changed=join(payload,'changed',key),file=join(dest,key)
      fs.mkdirSync(path.dirname(file),{recursive:true})
      fs.copyFileSync(fs.existsSync(changed)?changed:join(src,key),file,fs.constants.COPYFILE_EXCL)
    }
    if(version(dest)!==info.to||digest(scan(dest))!==info.target)throw Error('Target verification failed')
  }catch(e){fs.rmSync(dest,{recursive:true,force:true});throw e}
}
module.exports={hash,scan,digest,plan,prepare,version}
if(require.main===module){if(process.argv[2]==='--digest')console.log(digest(scan(process.argv[3])));else prepare(process.argv[2],__dirname)}
