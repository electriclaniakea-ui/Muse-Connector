// Offline Electron fixture. A fresh memory partition serves every HTTPS page.
const {app,session,BrowserWindow}=require('electron');
const assert=require('node:assert/strict');
const {create}=require('./route-receipt.cjs');
const path=require('node:path'),os=require('node:os'),fs=require('node:fs');
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'muse-receipt-')));
app.on('window-all-closed',()=>{});
app.whenReady().then(async()=>{
  const isolated=session.fromPartition('offline-receipts');
  let kind='saved',views=0,submissions=0;
  isolated.protocol.handle('https',req=>{
    if(req.url==='https://muse.ai/')return new Response(`<section><h3>Side chats</h3></section>
      <script>setTimeout(()=>{
        if(innerWidth>=1024)document.querySelector('section').insertAdjacentHTML('beforeend','<button onclick="history.pushState(null,null,\\'/thread/01234567-0000-0000-0000-000000000000\\')"><p>Example</p></button>');
      },3900)</script>`,{headers:{'Content-Type':'text/html'}});
    if(req.url.includes('/submit')){
      submissions++;
      return new Response('ok');
    }
    return new Response(`<!doctype html><meta charset="utf-8">
      <div id="hatch-chat-scroll">prior MC_SAVED_old</div>
      <form onsubmit="return false"><textarea>${kind==='draft'?'work in progress':''}</textarea>
      <button aria-label="${kind==='busy'?'Stop':kind==='local'?'':'Send'}">Submit</button></form>
      <script>
      const el=document.querySelector('textarea'),historyBox=document.querySelector('div');
      document.querySelector('button').onclick=async()=>{
        const s=el.value;
        if(!s.includes('thread_id='+location.pathname.split('/').pop())||!s.includes('connector_id=c0123456789abcdef')||!s.includes('prefix=p0123456789ab__'))return;
        await fetch('/submit');
        historyBox.innerText=s+'\\nMC_${kind==='failed'?'FAILED':'SAVED'}_'+s.slice(-24);
        el.value='';
      };
      </script>`,{headers:{'Content-Type':'text/html; charset=utf-8'}});
  });
  const key='p0123456789ab',project={threadLinks:[]};
  const {resolveTitle}=require('./projects.cjs')({test:true,send(){},stop:async()=>{}});
  const agent=create({resolveTitle,
    find:()=>project,persist(){},notify(){},
    open(){
      views++;
      return new BrowserWindow({show:false,width:1440,height:900,webPreferences:{session:isolated,contextIsolation:true,sandbox:true,backgroundThrottling:false}});
    }
  });
  for(const scenario of ['saved','failed','busy','draft']){
    kind=scenario;
    const link={connectorId:'c0123456789abcdef',id:'01234567-0000-0000-0000-000000000000'};
    project.threadLinks=[link];
    await agent.enqueue(key,link);
    assert.equal(link.receipt.state,scenario==='draft'?'busy':scenario);
    if(scenario==='saved'){
      await agent.enqueue(key,link);
      assert.equal(views,1);
      const restored=JSON.parse(JSON.stringify(link));
      project.threadLinks=[restored];
      await agent.enqueue(key,restored);
      assert.equal(views,1);
    }
  }
  kind='local';
  const local={connectorId:'c0123456789abcdef',id:'local:c0123456789abcdef',title:'Example'};
  project.threadLinks=[local];
  local.receipt={state:'unavailable'};
  project.key=key;
  agent.recover([project]);
  assert.equal(local.receipt.state,'queued');
  const limit=Date.now()+20000;
  while(['queued','unknown','sent'].includes(local.receipt.state)&&Date.now()<limit)await new Promise(resolve=>setTimeout(resolve,100));
  agent.recover([project]);
  assert.equal(local.receipt.state,'saved',JSON.stringify(local.receipt));
  assert.equal(submissions,3);
  agent.close();
  console.log('PASS offline receipt, failed save, duplicate suppression, busy and draft');
  app.exit(0);
}).catch(e=>{console.error(e);app.exit(1)});
