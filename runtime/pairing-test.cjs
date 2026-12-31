const test=require('node:test'),assert=require('node:assert/strict')
const {EventEmitter}=require('node:events'),fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const {create,request}=require('./pairing.cjs')
test('pairing verifies target, expires, preserves tokens on cancellation, never sends secrets to chat',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mc-pair-'))
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
 const key=path.join(dir,'token.sha256'),id='b'.repeat(32),url='https://pc.test.ts.net'
 let panel,handler,confirmed=0,clipboard,reset=false,running=false
 const view={id,name:'pc',devices:[{id,online:true}],addresses:{[id]:url}}
 assert.throws(()=>request(view,'https://pc.test.ts.net.example.org',id))
 class Window extends EventEmitter{
   constructor(){super();panel=this;this.webContents={on(){},mainFrame:{},setWindowOpenHandler(){},send(k){if(k==='pair-complete')confirmed++}}}
   loadFile(){} isDestroyed(){return false} close(){this.emit('closed')}
 }
 const electron={BrowserWindow:Window,ipcMain:{handle(k,h){handler=h},removeHandler(){}},
   dialog:{showMessageBox:async()=>({response:reset?1:0})},clipboard:{writeText(x){clipboard=x}}}
 const controller=create({electron,dir,key,getView:()=>view,ready:()=>running,start:()=>{running=fs.existsSync(key)},stop:async()=>{running=false},occupied:()=>false})
 const act=a=>handler({sender:panel.webContents,senderFrame:panel.webContents.mainFrame},a)
 assert(controller.needed())
 controller.open()
 assert((await act('generate')).error)
 await act('prepare')
 const challenge=JSON.parse(clipboard.split('\n').pop())
 assert.deepEqual(Object.keys(challenge),['protocol','device_id','host','nonce'])
 const {secret}=await act('generate')
 assert.equal(secret.length,64)
 const hash=fs.readFileSync(key,'utf8')
 assert(!clipboard.includes(secret)&&hash!==secret)
 await act('generate')
 assert.equal(fs.readFileSync(key,'utf8'),hash)
 controller.verify({device:'wrong',nonce:challenge.nonce})
 const real=Date.now
 try{Date.now=()=>real()+31*60000;controller.verify({device:id,nonce:challenge.nonce})}finally{Date.now=real}
 assert.equal(confirmed,0)
 controller.verify({device:id,nonce:challenge.nonce})
 assert.equal(confirmed,1)
 assert(!controller.needed())
 panel.close()
 controller.open()
 await act('prepare')
 reset=true
 await act('generate')
 assert.notEqual(fs.readFileSync(key,'utf8'),hash)
 assert(controller.needed())
 panel.close()
})
