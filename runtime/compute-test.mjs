import assert from 'node:assert/strict';
import {connect} from './bridge.mjs';
import {compute} from './compute.mjs';
import {tmpdir} from 'node:os';
import {mkdtempSync,rmdirSync} from 'node:fs';
import {join} from 'node:path';
const root=mkdtempSync(join(tmpdir(),'MuseCompute-'));
process.env.MUSE_PROJECT=root;
const events=[];
async function start(enabled,notify){
  process.env.MUSE_ENABLED=JSON.stringify(enabled);
  return connect(true,notify);
}
let b;
async function call(name,args,expected=200){
  const [status,result]=await b.route('POST','/v1/call',[JSON.stringify({name,arguments:args})]);
  assert.equal(status,expected,JSON.stringify(result));
  if(status===200)return JSON.parse(result.content[0].text);
}
const notify=r=>events.push(r);
try{
  for(const [tools,cb] of [[[],notify],[['js_propose'],null]]){
    b=await start(tools,cb);
    await call('js_propose',{code:'1'},400);
    await b.close();
  }
  b=await start(['js_propose'],notify);
  const [,catalog]=await b.route('GET','/v1/catalog');
  assert.deepEqual(catalog.tools.map(t=>t.name),['js_propose','js_result']);
  await call('js_propose',{code:'1',approve:true},400);
  await call('js_propose',{code:'1\u202e'},422);
  const no=await call('js_propose',{code:'2'});
  b.decide({...no,approve:false});
  assert.equal((await call('js_result',{id:no.id})).state,'rejected');
  const args={code:'6*7'};
  const job=await call('js_propose',args);
  assert.deepEqual(await call('js_propose',args),job);
  await call('js_propose',{code:'3'},422);
  b.decide({...job,approve:true,sha256:'changed'});
  const result=()=>call('js_result',{id:job.id});
  assert.equal((await result()).state,'pending');
  const work=b.decide({...job,approve:true});
  assert.equal(b.decide({...job,approve:true}),undefined);
  assert.equal((await result()).state,'running');
  await work;
  assert.equal((await result()).output,'42');
  assert.equal(events.filter(r=>r.state==='completed').length,1);
  assert.equal((await compute('[typeof process,typeof require,typeof fetch,typeof WebSocket,typeof console,typeof std,typeof os].join()')).output,Array(7).fill('undefined').join());
  for(const [code,state] of [['while(true){}','timeout'],['"a".repeat(8193)','tooLarge'],['({})','invalidResult'],['new ArrayBuffer(20000000)','error'],['throw Error()','error']]){
    assert.equal((await compute(code)).state,state,code);
  }
  assert.equal((await compute('true')).output,'true');
  console.log('PASS compute permissions, single use, denial, isolation, timeout, heap, output, recovery');
}finally{await b?.close();rmdirSync(root)}
