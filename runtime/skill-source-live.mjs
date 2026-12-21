import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {connect} from './bridge.mjs'
import {manager} from './skill-source-manager.cjs'
const base=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'MuseSourceTest-')))
const dir=path.join(base,'技能 样例')
const make=(root,body='first')=>{
 fs.mkdirSync(root,{recursive:true})
 fs.writeFileSync(path.join(root,'SKILL.md'),'---\nname: fixture\ndescription: test skill\n---\n'+body)
}
const model={active:0,projects:[{enabled:[]},{enabled:[]}]}
const events=[]
let sources=manager(model,id=>events.push(id))
let b
const env=process.env
env.MUSE_PROJECT=path.join(base,'project')
fs.mkdirSync(env.MUSE_PROJECT)
env.MUSE_ENABLED='[]'
const custom={items:[]}
const catalog=async()=> (await b.route('GET','/v1/catalog'))[1].skills
const resource=async skill=>b.route('POST','/v1/call',[JSON.stringify({name:'skill_resource',arguments:{action:'list',skill}})])
const update=async (action,id,paths)=>{
 await sources.update(action,id,paths)
 const state=sources.combine([])
 custom.items=sources.approved()
 if(b)await b.refreshSkills(model.projects[model.active].enabled)
 return state
}
try{
 make(dir)
 fs.mkdirSync(path.join(dir,'references'))
 fs.writeFileSync(path.join(dir,'references','test.md'),'data')
 const state=await update('addSkillSources',null,[dir,dir])
 assert.equal(state.skillSourceStatus.length,1)
 const {id}=state.skillSourceStatus[0]
 const key=state.available[0].name
 assert(!JSON.stringify(state.available).includes('first'))
 assert.equal(custom.items.length,0)
 b=await connect(true,()=>{},[],{mode:'smart',backup:path.join(base,'backup')},custom)
 assert.equal((await catalog()).length,0)
 model.projects[0].enabled.push(key)
 await update('rescanSkillSource',id)
 const entry=(await catalog())[0]
 assert.equal(entry.name,key)
 assert.ok(!JSON.stringify(entry).includes(base))
 assert.equal((await resource(key))[0],200)
 make(dir,'second')
 for(let i=0;i<50&&!events.includes(id);i++)await new Promise(r=>setTimeout(r,100))
 assert(events.includes(id))
 await update('autoSkillSource',id)
 assert.equal((await b.route('GET',entry.url))[1].instructions,'second')
 model.active=1
 await update('refreshSkills')
 assert.equal((await catalog()).length,0)
 assert.notEqual((await resource(key))[0],200)
 model.active=0
 sources.close()
 const restored=JSON.parse(JSON.stringify(model))
 sources=manager(restored,()=>{})
 await update('refreshSkills')
 assert.equal((await catalog())[0].name,key)
 await update('toggleSkillSource',id)
 assert.equal((await catalog()).length,0)
 assert.notEqual((await b.route('GET',entry.url))[0],200)
 await update('toggleSkillSource',id)
 assert.equal((await catalog())[0].name,key)
 await update('toggleSkillSource',id)
 await update('removeSkillSource',id)
 assert.deepEqual(restored.projects[0].enabled,[])
 assert.equal((await catalog()).length,0)
 assert(fs.existsSync(path.join(dir,'SKILL.md')))
 assert.notEqual((await update('addSkillSources',null,[dir])).available[0].name,key)
 assert.equal((await catalog()).length,0)
 console.log('PASS direct skill, live watch, resources, isolation, persistence, toggle and removal')
}finally{
 sources.close()
 await b?.close()
 fs.rmSync(base,{recursive:true,force:true})
}
