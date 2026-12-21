import assert from 'node:assert/strict'
import {connect} from './bridge.mjs'
import local from '../MCP/catalog.cjs'
import {discover} from './mcp.mjs'
import {mkdtempSync,mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
const base=mkdtempSync(join(tmpdir(),'MuseDesktop-'))
const project=process.env.MUSE_PROJECT=join(base,'project')
mkdirSync(project)
process.env.MUSE_ENABLED='[]'
const model={catalog:[],projects:[{grants:{}}]}
assert.deepEqual(await local.install(model,discover,project),[])
assert.deepEqual(model.catalog.map(s=>s.tools.length),local.configs.length===4?[5,4,6,3]:[5,4,6])
assert.deepEqual(model.projects[0].grants,{})
const servers=model.catalog.filter(s=>s.config.id!=='windows_mcp').map(s=>({...s,allowed:s.tools.map(t=>t.name)}))
model.catalog.pop()
await local.install(model,discover,project)
assert.equal(model.catalog.length,local.configs.length-1)
console.log('PASS 3 stdio servers, no default grants, removal persists')
for(const mode of ['read','smart','all','ask']){
 const b=await connect(true,()=>{},servers,{mode,backup:join(base,'history')})
 const call=(name,args={})=>b.route('POST','/v1/call',[JSON.stringify({name,arguments:args})])
 try{
  const tools=(await b.route('GET','/v1/catalog'))[1].tools.filter(t=>/^mcp_(background|light|rdp)__/.test(t.name))
  assert.equal(tools.length,mode==='read'?0:15)
  assert.notEqual((await call('mcp_rdp__start',{mode:'invalid'}))[0],200)
  assert.notEqual((await call('mcp_rdp__click',{frame:'a',x:-1,y:1}))[0],200)
  assert.notEqual((await call('mcp_light__start',{cmd:'bad'}))[0],200)
  if(mode==='read'){assert.notEqual((await call('mcp_light__start'))[0],200);continue}
  if(mode==='all'){
   const task=JSON.parse((await call('mcp_light__read'))[1].content[0].text)
   assert.equal(task.automatic,true)
   assert.equal(task.state,'error') // no start, no UI
   continue
  }
  for(const t of tools){
   const args=Object.fromEntries(Object.keys(t.inputSchema.properties).map(k=>[k,k==='mode'?'reuse':['x','y'].includes(k)?1:'fixture']))
   const [code,r]=await call(t.name,args)
   assert.equal(code,200,t.name)
   const task=JSON.parse(r.content[0].text)
   assert.equal(task.state,'pending')
   await b.decide({...task,approve:false})
  }
  if(process.argv.includes('--preview')&&mode==='smart'){
   for(const [action,args] of [['start',{}],['set',{text:'Muse fixture 123 中文'}],['read',{}],['again',{}],['stop',{}]]){
    const task=JSON.parse((await call('mcp_light__'+(action==='again'?'read':action),args))[1].content[0].text)
    if(action==='again')assert.equal(task.automatic,true)
    else{
     assert.equal(task.state,'pending')
     await b.decide({...task,approve:true,remember:action==='read'?'mcpTool':undefined})
    }
    const result=JSON.parse((await call('task_status',{id:task.id}))[1].content[0].text)
    assert.equal(result.state,'completed',result.output)
    if(action==='read')assert.ok(result.output.includes('Muse fixture 123 中文'),result.output)
   }
   console.log('PASS light desktop roundtrip')
  }
 }finally{await b.close()}
 console.log('PASS approval',mode)
}
