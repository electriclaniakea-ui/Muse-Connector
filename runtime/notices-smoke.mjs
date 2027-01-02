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
let options={notifyPreview:false}
const privateNotices=notices(Toast,()=>{},()=>{},assert.fail,()=>options)
privateNotices.sync({state:'pending',kind:'terminal',name:'secretName',body:'private text'})
assert.doesNotMatch(latest,/secretName|private text|<action /)
privateNotices.complete('private project','private text')
assert.doesNotMatch(latest,/private project|private text/)
options={notifyDone:false,notifyReview:false}
latest=null
privateNotices.complete('test','test')
privateNotices.sync({state:'pending'})
assert.equal(latest,null)
options={muted:true}
privateNotices.complete('test','test')
assert.equal(latest,null)
assert(privateNotices.test())
privateNotices.reset()
const decisions=[],events=[];
const ui=notices(Toast,()=>events.push("focus"),(r,a)=>decisions.push([r.id,a]),assert.fail);
const request={id:1,kind:'read',state:'pending',name:'read_file',body:JSON.stringify({files:['test.txt']})};
ui.sync(request);
const action=i=>({type:'action',actionIndex:i,arguments:latest.match(/tag=([a-f0-9]+)/)[0]});
const old=action(0);
assert.match(latest,/test.txt/);
assert.match(latest,/批准一次/);
ui.sync({...request,id:2,kind:'terminal',body:'echo <ok> & test'});
assert.match(latest,/echo &lt;ok&gt; &amp; test/);
assert.equal(latest.match(/<action /g).length,2);
activate(old);
activate({...action(0),type:'click'});
assert.equal(events.pop(),'focus');
assert.deepEqual(decisions,[]);
activate(action(1));
ui.sync(request);
const accept=action(0);
activate(accept);activate(accept);
assert.deepEqual(decisions,[[2,'reject'],[1,'accept']]);
for(const grant of ['python','diagnosis','connection','mcpTool']){
  ui.sync({...request,id:grant,grant,kind:grant==='mcpTool'?'mcp':'terminal',body:'token=private'});
  assert.doesNotMatch(latest,/private/);
  assert.equal(latest.match(/<action /g).length,3);
  activate(action(1));
  assert.deepEqual(decisions.at(-1),[grant,'rememberTerminal']);
}
ui.sync({...request,id:3});
const now=Date.now;
try{
  Date.now=()=>now()+121000;
  activate(action(0));
  assert.equal(decisions.length,6);assert.equal(events.pop(),'focus');
}finally{Date.now=now;ui.sync()}
ui.complete('测试','整理报表');
assert.match(latest,/整理报表/);
const service=await connect(true,e=>events.push(e),[],{mode:'ask',root:process.cwd(),enabled:[]});
try{
  const [,catalog]=await service.route('GET','/v1/catalog');
  assert(catalog.tools.some(t=>t.name==='notify_complete'));
  const call=args=>service.route('POST','/v1/call',[JSON.stringify({name:'notify_complete',arguments:args})]);
  assert.equal((await call({approve:true}))[0],400);
  assert.equal((await call({summary:"整理报表"}))[0],200);
  assert.equal((await call({}))[0],429);
  assert.deepEqual(events,[{state:'completeNotice',summary:'整理报表'}]);
  console.log('notification tests passed');
}finally{await service.close()}
