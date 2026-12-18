import assert from 'node:assert/strict';
import {connect} from './bridge.mjs';
const bridge=await connect();
try {
  const [code,catalog]=await bridge.route('GET','/v1/catalog');
  assert.equal(code,200);
  assert.match(catalog.instructions,/不播报网关/);
  assert.deepEqual(catalog.followUp,{});
  const [,guide]=await bridge.route('GET',catalog.guide);
  assert.match(guide.instructions,/批准|审批/);
  assert.equal((await bridge.route('POST',catalog.guide,[]))[0],403);
  assert.equal(catalog.tools[0].name,'order_stats');
  const [,skill]=await bridge.route('GET',catalog.skills[0].url);
  assert.match(skill.instructions,/settled/);
  const call=(status,name='order_stats')=>bridge.route('POST','/v1/call',[JSON.stringify({name,arguments:{status}})]);
  const [,result]=await call('settled');
  const data=JSON.parse(result.content[0].text);
  assert.equal(data.cents,7369);
  assert.equal(data.count,3);
  assert.equal((await call('unknown'))[0],400);
  assert.equal((await call('settled','other'))[0],400);
  assert.equal((await bridge.route('GET','/session'))[0],403);
  console.log('PASS',data);
} finally {await bridge.close()}

const workspace=await connect(true);
try{
  const [,catalog]=await workspace.route('GET','/v1/catalog');
  assert.equal(catalog.skills.length,2);
  const invoke=(name,args)=>workspace.route('POST','/v1/call',[JSON.stringify({name,arguments:args})]);
  assert.equal((await invoke('inbox_read',{path:'other'}))[0],400);
  const [status,list]=await invoke('inbox_list',{});
  assert.equal(status,200);
  const demo=JSON.parse(list.content[0].text).find(f=>f.name==='读书会示例.md');
  if(demo){
    const [ok,result]=await invoke('inbox_read',{id:demo.id});
    assert.equal(ok,200);
    assert.match(result.content[0].text,/BR-7284/);
  }
  console.log('PASS inbox');
}finally{await workspace.close()}
