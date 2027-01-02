'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs'),os=require('node:os'),{join}=require('node:path')
const {run,confirm,installed}=require('./update-agent.cjs')
const {hash}=require('./update-tree.cjs')
function fixture(t){
  const dir=fs.mkdtempSync(join(os.tmpdir(),'mc-agent-test-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const bin=join(dir,'bin'),file=join(dir,'payload')
  function write(version){
    const app=join(bin,'resources/app')
    fs.mkdirSync(app,{recursive:true})
    fs.writeFileSync(join(app,'package.json'),JSON.stringify({version}))
    fs.writeFileSync(join(app,'main.cjs'),'')
    fs.writeFileSync(join(bin,'Muse Connector.exe'),'fixture')
  }
  write('2.2.4')
  fs.writeFileSync(file,'test')
  const calls=[]
  const job={dir,bin,file,old:'2.2.4',target:'2.3.0',sha256:hash(file)}
  const ops={running:()=>'',install(){
    fs.renameSync(bin,join(dir,'previous'))
    write(job.target)
    return 0
  },launch(){
    calls.push(installed(bin))
    confirm(dir,installed(bin))
    return {}
  }}
  return {job,ops,calls,bin,dir,file}
}
test('wait for process release, verify running version before clearing backup',async t=>{
  const {job,ops,calls,dir}=fixture(t)
  let first=true
  ops.running=()=>{if(first){first=false;return '1234 test/node.exe'}return ''}
  await run(job,ops)
  assert.deepEqual(calls,['2.3.0'])
  assert.match(fs.readFileSync(join(dir,'updates.log'),'utf8'),/1234 test\/node.exe/)
  assert.match(confirm(dir,'2.3.0'),/已启动新版本/)
  assert(!fs.existsSync(join(dir,'previous')))
})
test('installer failure reopens old version with actionable status',async t=>{
  const {job,ops,calls,dir}=fixture(t)
  ops.install=()=>42
  await run(job,ops)
  assert.deepEqual(calls,['2.2.4'])
  assert.match(confirm(dir,'2.2.4'),/完整包/)
})
test('payload changed after handoff never runs',async t=>{
  const {job,ops,calls,file}=fixture(t)
  fs.appendFileSync(file,'changed')
  await run(job,ops)
  assert.deepEqual(calls,['2.2.4'])
})
test('early startup exit restores old tree and relaunches',async t=>{
  const {job,ops,calls,bin,dir}=fixture(t)
  ops.launch=()=>{calls.push(installed(bin));return {exitCode:1}}
  await run(job,ops)
  assert.deepEqual(calls,['2.3.0','2.2.4'])
  assert.equal(installed(bin),'2.2.4')
  assert.match(confirm(dir,'2.2.4'),/回滚/)
})
test('wrong installed version rolls back before launch',async t=>{
  const {job,ops,calls,bin}=fixture(t)
  const install=ops.install
  ops.install=()=>{install();fs.writeFileSync(join(bin,'resources/app/package.json'),'{"version":"2.2.5"}');return 0}
  await run(job,ops)
  assert.deepEqual(calls,['2.2.4'])
})
