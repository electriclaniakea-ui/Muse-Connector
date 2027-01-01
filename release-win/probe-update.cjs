'use strict'
const {app,net}=require('electron')
const {requestRelease,select}=require(process.argv[2])
const assert=require('node:assert/strict')
app.disableHardwareAcceleration()
app.whenReady().then(async()=>{
  const r=await requestRelease(net,'https://github.com/electriclaniakea-ui/Muse-Connector/releases/latest/download/latest.json',{signal:AbortSignal.timeout(30000)})
  assert.equal(r.status,200)
  const chunks=[]
  for await(const b of r.body)chunks.push(b)
  const data=JSON.parse(Buffer.concat(chunks).toString())
  const {previous,version}=require('./release.json')
  const offer=select(data,previous)
  assert.equal(offer?.version,version)
  assert.equal(offer.patch?.from,previous)
  console.log('Selected '+offer.patch.name+' ('+offer.patch.size+' bytes)')
  assert.equal(select(data,version),null)
  console.log('Electron checked the live GitHub manifest: HTTP 200, version '+data.version)
  app.exit(0)
}).catch(e=>{console.error(e.message.split('?')[0]);app.exit(1)})
setTimeout(()=>app.exit(2),45000)

