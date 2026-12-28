const test=require('node:test'),assert=require('node:assert/strict');
const {create}=require('./route-receipt.cjs');
test('registration binds the verified thread URL even for local-only links',async()=>{
  const uuid='12345678-1234-4123-a123-123456789abc',connectorId='c0123456789abcdef';
  const link={title:'fixture',id:'local:'+connectorId,connectorId};
  let url,message;
  const web={loadURL:async u=>{url=u},getURL:()=>url,isDestroyed:()=>false,close(){},
    executeJavaScriptInIsolatedWorld:async(_,scripts)=>{
      const code=scripts[0].code;
      const [action,,,msg]=JSON.parse(code.slice(code.lastIndexOf('(...')+4,-1));
      if(action==='submit')message=msg;
      return {ready:'ready',submit:'unknown',check:'saved'}[action];
    }};
  const agent=create({open:()=>({webContents:web}),find:()=>({threadLinks:[link]}),
    persist(){},notify(){},resolveTitle:async()=>{url='https://muse.ai/thread/'+uuid;return true}});
  await agent.enqueue('p0123456789ab',link);
  assert.equal(link.receipt.state,'saved');
  assert.ok(message.includes('register-thread'));assert.ok(message.includes('thread_id='+uuid));
  assert.ok(message.includes('connector_id='+connectorId));
  assert.ok(message.includes('prefix=p0123456789ab__'));
  link.receipt.version=2;
  message=null;
  await agent.enqueue('p0123456789ab',link);
  assert.equal(message,null);
  await agent.enqueue('p0123456789ab',link,false,true);
  assert.equal(link.receipt.version,3);
  assert.equal(link.receipt.state,'saved');
  assert.ok(message.includes('thread_id='+uuid));
  agent.close();
});
