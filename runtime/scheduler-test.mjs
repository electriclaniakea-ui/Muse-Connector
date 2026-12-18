import assert from 'node:assert/strict';
import {delivery} from './delivery.mjs';
const docs=delivery(process.cwd(),()=>{},true,{mode:'smart'});
const ran=[];
function enqueue(i){
 return docs.external({name:'test',body:String(i),terminal:{effect:'allow'},execute:signal=>new Promise(resolve=>{
  ran.push(i);
  signal.addEventListener('abort',()=>resolve({state:'cancelled'}));
 })},{},'terminal');
}
const jobs=Array.from({length:5},(_,i)=>enqueue(i));
assert.deepEqual(ran,[0,1,2]);
assert.equal(jobs[3].state,'queued');
docs.decide({cancel:jobs[3].id});
assert.equal(docs.query(jobs[3].id).state,'cancelled');
docs.decide({cancel:jobs[0].id});
await new Promise(resolve=>setTimeout(resolve,40));
assert.deepEqual(ran,[0,1,2,4]);
await docs.close();
console.log('PASS shell concurrency, queued cancel, running cancel and next task');
