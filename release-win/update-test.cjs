'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const {plan,scan,digest,prepare}=require('./update-tree.cjs')
const {download,select}=require('./updater.cjs')
const temp=t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'muse-fixture-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  return dir
}
function fixture(t){
  const root=temp(t),src=path.join(root,'bin'),dst=path.join(root,'new'),patch=path.join(root,'patch')
  for(const [d,version] of [[src,'2.1.0'],[dst,'2.2.0']]){
    fs.mkdirSync(path.join(d,'resources/app'),{recursive:true})
    fs.writeFileSync(path.join(d,'resources/app/package.json'),JSON.stringify({version}))
    fs.writeFileSync(path.join(d,'unchanged'),'same')
    fs.writeFileSync(path.join(d,d===src?'old':'新增.txt'),version)
  }
  plan(src,dst,patch)
  return {root,src,dst,patch,incoming:path.join(root,'incoming')}
}
test('add, delete, replace, keep and verify entire tree',t=>{
  const {root,src,dst,patch,incoming}=fixture(t)
  prepare(root,patch)
  assert.equal(digest(scan(incoming)),digest(scan(dst)))
  assert.ok(fs.existsSync(path.join(src,'old')))
  assert.ok(!fs.existsSync(path.join(patch,'changed','unchanged')))
})
test('changed base cannot be patched',t=>{
  const {root,src,patch,incoming}=fixture(t)
  fs.writeFileSync(path.join(src,'old'),'local')
  assert.throws(()=>prepare(root,patch),/Base files/)
  assert.ok(!fs.existsSync(incoming))
})
test('broken patch never replaces installed content',t=>{
  const {root,src,patch,incoming}=fixture(t),before=digest(scan(src))
  fs.writeFileSync(path.join(patch,'changed','新增.txt'),'bad')
  assert.throws(()=>prepare(root,patch),/verification failed/)
  assert.equal(before,digest(scan(src)))
  assert.ok(!fs.existsSync(incoming))
})
const sum='a'.repeat(64)
const full={name:'Muse-Connector-Setup-2.10.0-x64.exe',size:9,sha256:sum}
const patch={name:'Muse-Connector-Update-2.9.0-to-2.10.0-x64.exe',from:'2.9.0',size:3,base:sum,sha256:sum}
const release={schema:1,version:'2.10.0',full,patch}
test('numeric version, patch eligibility, fallback, no downgrade',()=>{
  assert.equal(select(release,'2.9.0').patch,patch)
  assert.equal(select(release,'2.8.0').patch,null)
  assert.equal(select(release,'2.11.0'),null)
  assert.equal(select({...release,patch:null},'2.9.0').patch,null)
  assert.throws(()=>select({...release,full:{...full,name:'../bad.exe'}},'2.9.0'))
})
test('download rejects wrong hash, truncated and oversized data',async t=>{
  for(const data of ['bad','ba','badd']){
    const fetcher=async url=>({ok:true,url,body:[Buffer.from(data)]})
    await assert.rejects(download(fetcher,release.version,patch,temp(t),()=>{}))
  }
})
test('verified download matches requested asset',async t=>{
  const fetcher=async url=>({ok:true,url,body:[Buffer.from('a'),Buffer.from('bc')]})
  const file=await download(fetcher,release.version,{...patch,sha256:require('node:crypto').createHash('sha256').update('abc').digest('hex')},temp(t),()=>{})
  assert.equal(fs.readFileSync(file,'utf8'),'abc')
})

const {create,requestRelease}=require('./updater.cjs')
const {EventEmitter}=require('node:events')
const {Readable}=require('node:stream')
const root='https://github.com/electriclaniakea-ui/Muse-Connector/releases/'
const cdn='https://release-assets.githubusercontent.com/github-production-release-asset/test?private=value'
function fakeNet({body=JSON.stringify(release),redirect=cdn,status=200,error}={}){
  return {request(opts){
    assert.equal(opts.redirect,'manual')
    assert.equal(opts.credentials,'omit')
    const req=new EventEmitter()
    let aborted=false,followed=false
    req.abort=()=>{aborted=true}
    req.followRedirect=()=>{followed=true}
    req.end=()=>queueMicrotask(()=>{
      if(error)return req.emit('error',error)
      for(const url of [root+'download/v2.10.0/latest.json',redirect]){
        followed=false
        req.emit('redirect',302,'GET',url,{})
        if(aborted)return
        assert(followed)
      }
      const res=Readable.from([Buffer.from(body)])
      res.statusCode=status
      // Electron's response stream provides no final URL.
      req.emit('response',res)
    })
    return req
  }}
}
async function check(options,current='2.8.0'){
  const states=[]
  const update=create({getVersion:()=>current,getPath:()=>os.tmpdir()},{},(_,s)=>states.push(s),{net:fakeNet(options)})
  await update('check')
  return states.at(-1)
}
test('Electron response without URL: GitHub redirects, newer and current versions',async()=>{
  assert.equal(new Response('{}').url,'')
  assert.equal((await check()).available,true)
  assert.equal((await check({},release.version)).message,'已是最新版本')
})
test('unsafe redirects and error pages are distinguished without exposing signed URLs',async()=>{
  for(const redirect of ['http://github.com/a','https://example.org/x','https://github.com.evil.test/x']){
    assert.match((await check({redirect})).message,/跳转地址无效/)
  }
  assert.match((await check({status:403})).message,/HTTP 403/)
  assert.match((await check({body:'<html>'})).message,/JSON/)
  const result=await check({error:Error('net::ERR_PROXY_CONNECTION_FAILED '+cdn)})
  assert.match(result.message,/ERR_PROXY_CONNECTION_FAILED/)
  assert(!result.message.includes('private'))
})
test('redirected installer stream retains length and digest checks',async t=>{
  const net=fakeNet({body:'abc'})
  const file=await download((url,options)=>requestRelease(net,url,options),release.version,
    {...patch,sha256:require('node:crypto').createHash('sha256').update('abc').digest('hex')},temp(t),()=>{})
  assert.equal(fs.readFileSync(file,'utf8'),'abc')
})
