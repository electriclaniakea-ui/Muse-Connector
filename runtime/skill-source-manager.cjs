const fs=require('node:fs'),path=require('node:path')
const {randomUUID}=require('node:crypto')
const {key,sourceTag,merge,background,ignored}=require('./skill-sources.cjs')
const actions=['addSkillSources','removeSkillSource','toggleSkillSource','rescanSkillSource','refreshSkills','autoSkillSource']
function manager(model,onChange){
 let sources=Array.isArray(model.skillSources)?model.skillSources:[]
 let cache=new Map(),visible=[],statuses=[]
 const watchers=new Map()
 function unwatch(id){
  const w=watchers.get(id)
  if(w){clearTimeout(w.timer);w.handle.close();watchers.delete(id)}
 }
 function watch(src){
  if(watchers.has(src.id))return
  const w={}
  const schedule=()=>{
   clearTimeout(w.timer)
   w.timer=setTimeout(()=>onChange(src.id),600)
  }
  try{
   w.handle=fs.watch(src.root,{recursive:true,persistent:false},(event,file)=>{
    if(file&&file.split(/[\\/]/).some(ignored))return
    if(!file||event==='rename'||path.basename(file).toLowerCase()==='skill.md')schedule()
   })
   w.handle.on('error',()=>{unwatch(src.id);onChange(src.id)})
   watchers.set(src.id,w)
  }catch{
   const status=statuses.find(s=>s.id===src.id)
   if(status&&!status.error)status.error='自动监测不可用，请手动刷新'
  }
 }
 async function update(action,id,folders=[]){
  const next=sources.map(s=>({...s}))
  const selected=next.find(s=>s.id===id)
  if(action==='addSkillSources'){
   for(const folder of folders){
    const root=fs.realpathSync(folder)
    if(path.parse(root).root===root||!fs.statSync(root).isDirectory())throw Error('请选择具体技能目录。')
    if(!next.some(s=>key(s.root)===key(root)))next.push({root,id:randomUUID(),enabled:true})
   }
   if(next.length>32)throw Error('最多添加 32 个技能来源。')
  }else if(action!=='refreshSkills'){
   if(!selected)return
   if(action==='toggleSkillSource')selected.enabled=!selected.enabled
   if(action==='removeSkillSource')next.splice(next.indexOf(selected),1)
  }
  const enabled=next.filter(s=>s.enabled)
  const pending=enabled.filter(s=>action==='refreshSkills'||s.id===id||!cache.has(s.id))
  const changes=new Map(await background(pending))
  cache=new Map(enabled.map(s=>[s.id,changes.get(s.id)||cache.get(s.id)]))
  if(action==='removeSkillSource'){
   const tag=sourceTag(id)
   for(const p of model.projects)p.enabled=p.enabled.filter(k=>!(k.startsWith('custom-')&&k.slice(-26,-14)===tag))
  }
  sources=model.skillSources=next
 }
 function combine(defaults){
  const all=defaults.slice()
  statuses=merge(all,sources,cache)
  visible=all.filter(s=>s.sourceId)
  for(const id of watchers.keys())if(!statuses.some(s=>s.id===id&&s.enabled&&!s.error.includes('ENOENT')))unwatch(id)
  for(const s of sources)if(s.enabled&&!statuses.find(x=>x.id===s.id).error?.includes('ENOENT'))watch(s)
  return {available:all.map(({root,body,...rest})=>rest),skillSourceStatus:statuses}
 }
 function approved(project=model.projects[model.active]){
  const enabled=new Set(project?.enabled)
  return visible.filter(s=>enabled.has(s.name)).map(({root,name,description,body})=>({root,name,description,body}))
 }
 function folder(id){
  const s=sources.find(s=>s.id===id)
  if(!s||key(fs.realpathSync(s.root))!==key(s.root)||!fs.lstatSync(s.root).isDirectory())throw Error('目录不可用')
  return s.root
 }
 return {update,combine,approved,folder,close(){for(const id of watchers.keys())unwatch(id)}}
}
module.exports={manager,actions}
