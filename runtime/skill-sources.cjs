'use strict'
const fs=require('node:fs'),path=require('node:path')
const {createHash}=require('node:crypto')
const {parse}=require('yaml')
const {Worker,isMainThread,workerData,parentPort}=require('node:worker_threads')
const key=p=>process.platform==='win32'?p.toLowerCase():p
const sourceTag=id=>createHash('sha256').update(id).digest('hex').slice(0,12)
const skip=new Set(['node_modules','__pycache__','venv','dist','build','vendor'])
function ignored(n){return n.startsWith('.')||skip.has(n.toLowerCase())}
function discover(source){
 const list=[],errors=[]
 let count=0,bytes=0,limited=false
 const fail=why=>{if(errors.length<3)errors.push(why)}
 function visit(dir,depth){
  if(limited)return
  if(++count>4000||list.length>=500||bytes>8*1024*1024){limited=true;fail('达到扫描上限，请选择更小的目录');return}
  const rel=path.relative(source.root,dir)||'.'
  try{
   if(!fs.lstatSync(dir).isDirectory()||key(fs.realpathSync(dir))!==key(dir)){fail(rel+' 目录已变化');return}
   const file=path.join(dir,'SKILL.md')
   const stat=fs.lstatSync(file,{throwIfNoEntry:false})
   if(stat){
    if(!stat.isFile()||stat.size>262144){fail(rel+' 文件类型或大小异常');return}
    bytes+=stat.size
    const m=fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'').match(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/)
    if(!m){fail(rel+' 缺少 YAML 头');return}
    const h=parse(m[1],{maxAliasCount:0})
    if(typeof h?.name!=='string'||!h.name.trim()||typeof h.description!=='string'||!h.description.trim()){fail(rel+' 缺少名称或描述');return}
    const label=h.name.trim().slice(0,100)
    const slug=label.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,30)||'skill'
    const digest=sourceTag(source.id)+createHash('sha256').update(JSON.stringify([key(dir),label])).digest('hex').slice(0,14)
    list.push({root:dir,name:'custom-'+slug+'-'+digest,label,sourceId:source.id,source:'自定义 · '+dir,description:h.description.trim().slice(0,500),body:m[2].trim()})
    return
   }
   if(depth>=5)return
   for(const d of fs.readdirSync(dir,{withFileTypes:true})){
    if(limited)break
    if(d.isDirectory()&&!ignored(d.name))visit(path.join(dir,d.name),depth+1)
   }
  }catch(e){fail(rel+' '+(e.code||'无法解析 SKILL.md'))}
 }
 if(source.enabled)visit(source.root,0)
 return {list,error:errors.join('；')}
}
function merge(base,sources,results){
 const seen=new Set(base.map(s=>key(s.root))),names=new Set(base.map(s=>s.name))
 const statuses=[]
 for(const src of sources){
  const result=results.get(src.id)||{list:[],error:''}
  let count=0
  if(src.enabled)for(const s of result.list){
   if(seen.has(key(s.root))||names.has(s.name))continue
   seen.add(key(s.root));names.add(s.name);base.push(s);count++
  }
  statuses.push({...src,count,error:src.enabled?result.error:''})
 }
 return statuses
}
function scan(base,sources){
 merge(base,sources,new Map(sources.map(s=>[s.id,discover(s)])))
 return base
}
if(!isMainThread&&workerData?.skillSourceScan){
 const {bundle}=require('./skill-bundle/index.mjs')
 const results=workerData.skillSourceScan.map(source=>{
  const result=discover(source)
  for(const s of result.list){
   try{s.resources=bundle(s.root).list()}catch{s.resources=null}
  }
  return [source.id,result]
 })
 parentPort.postMessage(results)
}
function background(sources){
 if(!sources.length)return Promise.resolve([])
 return new Promise((resolve,reject)=>{
  const w=new Worker(__filename,{workerData:{skillSourceScan:sources}})
  const timer=setTimeout(()=>{w.terminate();reject(Error('扫描超时，请检查目录。'))},30000)
  w.once('message',resolve)
  w.once('error',reject)
  w.once('exit',()=>{clearTimeout(timer);reject(Error('技能扫描已停止'))})
 })
}
module.exports={key,sourceTag,scan,merge,background,ignored}
