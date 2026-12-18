const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const base=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'MuseProjects-'));
const folder=path.join(base,'folder');
fs.mkdirSync(folder);
const config=path.join(base,'projects.json');
const mock={app:{getPath:()=>base},dialog:{showOpenDialog:async()=>({filePaths:[folder]})}};
require.cache[require.resolve('electron')]={exports:mock,loaded:true};
const open=()=>require('./projects.cjs')({test:false,stop:async()=>{},send:()=>{}});
(async()=>{
 try{
  const server={config:{id:'demo',type:'stdio'},tools:[{name:'list'}],allowed:['list']};
  fs.writeFileSync(config,JSON.stringify({active:0,projects:[{name:'A',root:folder,threads:[],enabled:[],servers:[server]}]}));
  let api=open();
  assert.deepEqual(api.servers()[0].allowed,['list']);
  await api.change('pickFolders');
  await api.change('saveProject',{create:true,name:'B',folders:[folder]});
  assert.deepEqual(api.servers()[0].allowed,[]);
  await api.change('remove',1);
  assert.deepEqual(api.servers()[0].allowed,['list']);
  await api.change('remove',0);
  api=open();
  assert.equal(api.current(),undefined);
  assert.ok(fs.existsSync(folder));
  await api.change('pickFolders');
  await api.change('saveProject',{create:true,name:'C',folders:[folder]});
  assert.deepEqual(api.servers()[0].allowed,[]);
  assert.equal(open().current().name,'C');
  console.log('PASS independent project grants, last deletion, empty restart, re-create and catalog retained');
 }finally{fs.unlinkSync(config);fs.rmdirSync(folder);fs.rmdirSync(base)}
})()
