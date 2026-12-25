import assert from 'node:assert/strict';
import {connect} from './bridge.mjs';
import notices from './notices.cjs';
import {EventEmitter} from 'node:events';
let latest,activate;
class Toast extends EventEmitter{
  static handleActivation(fn){activate=fn}
  constructor(o){super();latest=o.toastXml}
  show(){}
  close(){}
}
const decisions=[],events=[];
const ui=notices(Toast,()=>{},(r,a)=>decisions.push([r.id,a]),assert.fail);
const request={id:1,kind:'read',state:'pending',name:'read_file',body:JSON.stringify({files:['test.txt']})};
ui.sync(request);
const action=i=>({type:'action',actionIndex:i,arguments:latest.match(/tag=([a-f0-9]+)/)[0]});
const old=action(2);
assert.match(latest,/允许读取一次/);
ui.sync({...request,id:2,kind:'terminal'});
assert.doesNotMatch(latest,/允许读取一次/);
activate(old);
activate(action(2));
assert.deepEqual(decisions,[]);
activate(action(1));
ui.sync(request);
const accept=action(2);
activate(accept);activate(accept);
assert.deepEqual(decisions,[[2,'reject'],[1,'accept']]);
ui.sync({...request,id:3});
const now=Date.now;
try{
  Date.now=()=>now()+121000;
  activate(action(2));
  assert.equal(decisions.length,2);
}finally{Date.now=now;ui.sync()}
const service=await connect(true,e=>events.push(e),[],{mode:'ask',root:process.cwd(),enabled:[]});
try{
  const [,catalog]=await service.route('GET','/v1/catalog');
  assert(catalog.tools.some(t=>t.name==='notify_complete'));
  const call=args=>service.route('POST','/v1/call',[JSON.stringify({name:'notify_complete',arguments:args})]);
  assert.equal((await call({approve:true}))[0],400);
  assert.equal((await call({}))[0],200);
  assert.equal((await call({}))[0],429);
  assert.deepEqual(events,[{state:'completeNotice'}]);
  console.log('notification tests passed');
}finally{await service.close()}
