const {test}=require('node:test')
const assert=require('node:assert/strict')
const {systemPreference,followSystem}=require('../runtime/muse-theme.cjs')
test('legacy mode, system and unrecognized values',()=>{
  for(const m of ['dark','light'])assert.equal(systemPreference(m),'system')
  for(const m of ['system','bad%','{}','{"mode":"system"}','{"mode":"unknown"}'])assert.equal(systemPreference(m),undefined)
})
test('preserve every other theme field and encoding',()=>{
  const prefs={locale:'zh_CN',style:'dense',chatTheme:'night',accent:'orange',extra:{example:1}}
  for(const enc of [String,encodeURIComponent]){
    const value=enc(JSON.stringify({...prefs,mode:'dark'}))
    assert.equal(systemPreference(value),enc(JSON.stringify(prefs)))
  }
})
test('only write eligible Muse preference, preserving cookie scope and lifetime',async()=>{
  const original={name:'theme',value:'dark',domain:'muse.ai',hostOnly:true,secure:true,sameSite:'lax',expirationDate:2000000000,path:'/'}
  const writes=[]
  await followSystem({get:async filter=>{
    assert.deepEqual(filter,{name:'theme',url:'https://muse.ai/'})
    return [original,{...original,httpOnly:true},{...original,domain:'other.test'},{...original,path:'/other'}]
  },set:async data=>writes.push(data)})
  assert.deepEqual(writes,[{name:'theme',value:'system',url:'https://muse.ai/',secure:true,sameSite:'lax',expirationDate:2000000000,path:'/'}])
})
test('panel sends initial preference and all three changes, then follows OS',()=>{
  const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path')
  const src=fs.readFileSync(path.join(__dirname,'../runtime/panel.cjs'),'utf8')
  const appearance={querySelectorAll:()=>[]},status={},events=[],dataset={}
  const media={matches:false,addEventListener:(_,cb)=>{media.change=cb}}
  const window={matchMedia:()=>media,localStorage:{getItem:()=>'dark',setItem(){}}}
  const start=src.indexOf('  const themeKey='),end=src.indexOf('  const action=',start)
  vm.runInNewContext(src.slice(start,end),{window,document:{documentElement:{dataset}},
    $:id=>id==='appearance'?appearance:status,ipcRenderer:{send:(_,action,mode)=>events.push([action,mode])}})
  assert.equal(dataset.palette,'dark')
  for(const value of ['light','dark','system']){
    appearance.onchange({target:{value,checked:true}})
    assert.equal(dataset.palette,value==='system'?'light':value)
  }
  media.matches=true;media.change()
  assert.equal(dataset.palette,'dark')
  assert.deepEqual(events,['dark','light','dark','system'].map(mode=>['appearance',mode]))
})
test('ICO includes all taskbar and desktop sizes and shortcuts use the installed icon',()=>{
  const fs=require('node:fs'),path=require('node:path')
  const ico=fs.readFileSync(path.join(__dirname,'../runtime/muse.ico'))
  const sizes=Array.from({length:ico.readUInt16LE(4)},(_,i)=>ico[6+16*i]||256)
  assert.deepEqual(sizes,[16,24,32,48,64,128,256])
  const shortcuts=fs.readFileSync(path.join(__dirname,'installer.nsi'),'utf8').split('\n').filter(l=>l.includes('CreateShortcut'))
  assert.equal(shortcuts.length,3)
  assert.ok(shortcuts.every(l=>l.includes('runtime\\muse.ico')))
})
