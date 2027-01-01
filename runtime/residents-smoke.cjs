const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
module.exports=async({projects,change,ui,base,token,online})=>{
  const wait=async check=>{
    for(let i=0;i<180;i++){
      if(await check())return;
      await new Promise(r=>setTimeout(r,80));
    }
    throw Error('Timeout '+check);
  };
  const request=async(name,args={},expected=200)=>{
    const response=await fetch(base+(name?'call':'catalog'),{
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      method:name?'POST':'GET',body:name?JSON.stringify({name,arguments:args}):undefined
    });
    assert.equal(response.status,expected,name);
    const data=await response.json();
    return data.content?JSON.parse(data.content[0].text):data;
  };
  const a=projects.current(),second=path.join(a.root,'second');
  fs.mkdirSync(second);
  fs.writeFileSync(path.join(second,'B.txt'),'test');
  fs.writeFileSync(path.join(a.root,'A.txt'),'test');
  await ui('document.getElementById("probeThreads").click()');
  await wait(()=>ui('document.getElementById("probeResult").textContent.includes("观察中")'));
  const spoof={'X-Thread-Id':'synthetic-only','X-Session-Id':'synthetic-only'};
  assert.equal((await fetch(base+'catalog',{headers:spoof})).status,401);
  assert.equal((await fetch(base+'catalog',{headers:{...spoof,Authorization:'Bearer '+token}})).status,200);
  await wait(()=>ui('document.getElementById("probeResult").textContent.includes("目录 1 · 工具 0 · 旁聊字段 1 · 会话字段 1")'));
  const id='00000000-1111-2222-3333-444444444444';
  async function link(p){
    const data={key:p.key,title:'fixture',id,link:'https://muse.ai/thread/'+id};
    await change('previewThread',data);
    await change('registerThread',data);
    return p.threadLinks[0].connectorId;
  }
  const job=await request(a.key+'__run_terminal',{command:'Set-Content -LiteralPath started.txt -Value 1; Start-Sleep -Seconds 5; Set-Content -LiteralPath done.txt -Value 1'});
  assert.equal(job.state,'pending');
  await wait(()=>ui('document.getElementById("reviewLabel").textContent.includes("【")'));
  await ui('document.getElementById("accept").click()');
  await wait(()=>fs.existsSync(path.join(a.root,'started.txt')));
  const cid=await link(a);
  await change('pickFolders');
  await change('saveProject',{create:true,name:'Second',folders:[second]});
  const b=projects.current();
  await change('mode','read');
  assert.deepEqual([...online],[a.key,b.key]);
  assert.equal(await link(b),cid);
  assert.ok(online.has(b.key));
  const call=(name,args={},expected)=>request(name,{...args,connector_id:cid},expected);
  const catalog=await request();
  assert.equal(catalog.projects.length,2);
  assert.ok(catalog.projects.every(p=>p.connectorIds.includes(cid)));
  assert.ok(catalog.projects.every(p=>p.connectorRoutes.length===1&&p.connectorRoutes[0].title==='fixture'&&p.connectorRoutes[0].connectorId===cid));
  assert.ok(!JSON.stringify(catalog).includes(id));
  const A=a.key+'__',B=b.key+'__';
  assert.ok(catalog.tools.some(t=>t.name===A+'run_terminal'));
  assert.ok(!catalog.tools.some(t=>t.name===B+'run_terminal'));
  await call(B+'run_terminal',{command:'Get-Date'},403);
  assert.equal((await call(B+'task_status',{id:job.id})).state,'unknown');
  assert.deepEqual((await call(B+'list_files')).files.map(f=>f.name),['B.txt']);
  await request('list_files',{},403);
  await request(A+'list_files',{connector_id:'invalid'},403);
  assert.ok((await call(A+'list_files')).files.some(f=>f.name==='A.txt'));
  await ui('document.getElementById("projects").children[0].click()');
  await wait(()=>projects.current()===a);
  await ui('document.getElementById("projects").children[1].click()');
  await wait(()=>projects.current()===b);
  await wait(()=>a.history?.some(t=>t.id===job.id&&t.state==='completed'));
  assert.ok(!b.history?.some(t=>t.id===job.id));
  assert.ok(fs.existsSync(path.join(a.root,'done.txt')));
  assert.equal((await call(A+'task_status',{id:job.id})).state,'completed');
  await change('unlinkThread',{key:b.key,id});
  assert.ok(online.has(b.key));
  await call(B+'list_files',{},403);
  assert.equal((await call(A+'task_status',{id:job.id})).state,'completed');
  assert.equal(await link(b),cid);
  await change('select',0);
  await change('unlinkThread',{key:a.key,id});
  await request('list_files',{},403);
  await call(A+'list_files',{},403);
  assert.deepEqual((await call(B+'list_files')).files.map(f=>f.name),['B.txt']);
  console.log('PASS multi-project UI, routing, approval, live terminal, history and selective stop');
};
