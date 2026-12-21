const path=require('node:path')
const configs=['background','light','rdp'].map(id=>({
 id,type:'stdio',command:path.resolve(process.env.ProgramFiles,'nodejs','node.exe'),
 args:[path.join(__dirname,id,'server.mjs')],env:['SystemRoot']
}))
const optional=path.join(__dirname,'windows-mcp')
const python=path.join(optional,'.venv','Scripts','python.exe')
if(require('node:fs').existsSync(python))configs.push({
 id:'windows_mcp',type:'stdio',command:python,args:['-I',path.join(optional,'serve.py')]
})
// Import once. Removed entries stay removed. Never grant a project access here.
async function install(model,discover,root){
 const seen=new Set(model.localDesktopImports||[])
 const errors=[]
 for(const config of configs){
  if(seen.has(config.id))continue
  if(model.catalog.some(s=>s.config.id===config.id)){
   seen.add(config.id);errors.push(config.id);continue
  }
  if(model.catalog.length>=64){errors.push(config.id);continue}
  try{
   const {tools}=await discover(config,root)
   if(config.id==='windows_mcp'&&tools.map(t=>t.name).sort().join(',')!=='Click,Screenshot,Snapshot')throw Error('Unexpected tool set')
   for(const p of model.projects)delete p.grants[config.id]
   model.catalog.push({config,tools})
   seen.add(config.id)
  }catch{errors.push(config.id)}
 }
 model.localDesktopImports=[...seen]
 return errors
}
module.exports={configs,install}
