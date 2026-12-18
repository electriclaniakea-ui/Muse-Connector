import assert from 'node:assert/strict';
import {compute} from './compute.mjs';
import {connect} from './bridge.mjs';
import {tmpdir} from 'node:os';
import {mkdtempSync,rmdirSync} from 'node:fs';
import {join} from 'node:path';
const root=process.env.MUSE_PROJECT=mkdtempSync(join(tmpdir(),'MusePython-'));
process.env.MUSE_ENABLED='["python_propose"]';
const b=await connect(true,()=>{});
async function call(name,args){
  const [status,r]=await b.route('POST','/v1/call',[JSON.stringify({name,arguments:args})]);
  assert.equal(status,200);
  return JSON.parse(r.content[0].text);
}
try{
  const [,catalog]=await b.route('GET','/v1/catalog');
  assert.deepEqual(catalog.tools.map(t=>t.name),['python_propose','python_result']);
  const denied=await call('python_propose',{code:'print(42)'});
  b.decide({...denied,approve:false});
  assert.equal((await call('python_result',{id:denied.id})).state,'rejected');
  const args={code:'import statistics, json, csv, math\nprint("均值",statistics.mean([3,4,8]))'};
  const job=await call('python_propose',args);
  assert.equal(job.state,'pending');
  assert.deepEqual(await call('python_propose',args),job);
  const done=b.decide({...job,approve:true});
  assert.equal(b.decide({...job,approve:true}),undefined);
  await done;
  const result=await call('python_result',{id:job.id});
  assert.equal(result.output,'均值 5\n');
  const libs=await compute("from mpmath import mp;from tabulate import tabulate;mp.dps=40;print(tabulate([['sqrt2',str(mp.sqrt(2))]],disable_numparse=True))",'python');
  assert.match(libs.output,/1\.414213562373095048801688724209698/);
  for(const [code,state] of [['open("package.json")','error'],['open("sample.txt","w")','error'],['import socket; socket.socket()','error'],['print("x"*9000)','tooLarge'],['bytearray(180000000)','error'],['while True: pass','timeout'],['print(1)','completed']]){
    assert.equal((await compute(code,'python')).state,state,code);
  }
  console.log('PASS Python approval, stdlib, unicode, files, sockets, output, memory, timeout, recovery');
}finally{await b.close();rmdirSync(root)}
