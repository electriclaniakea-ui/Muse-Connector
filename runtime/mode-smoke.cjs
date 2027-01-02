const assert=require('node:assert/strict');
module.exports=async(ui,token,base,root,revoke,prefix)=>{
 const headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
 const call=async(name,args={})=>{
   const r=await fetch(base+'call',{headers,method:'POST',body:JSON.stringify({name:prefix+name,arguments:args})});
   assert.equal(r.status,200);
   return JSON.parse((await r.json()).content[0].text);
 };
 async function select(mode){
   await ui('document.getElementById("mode").value='+JSON.stringify(mode)+';document.getElementById("mode").dispatchEvent(new Event("change"))');
   for(let i=0;i<120;i++){
     await new Promise(r=>setTimeout(r,75));
     try{
       const catalog=await (await fetch(base+'catalog',{headers})).json();
       if(catalog.projects.find(p=>p.prefix===prefix)?.mode===mode&&await ui('document.getElementById("mode").value==='+JSON.stringify(mode)))return catalog;
     }catch{}
   }
   throw Error('mode '+mode);
 }
 assert.equal(await ui('document.getElementById("mode").value'),'smart');
 assert.ok(await ui('document.getElementById("state").classList.contains("active")'));
 assert.ok(await ui('scan.dispatchEvent(new MouseEvent("mouseover",{bubbles:true}));hint.textContent.includes("按标题")'));
 await ui('scan.dispatchEvent(new MouseEvent("mouseout",{bubbles:true}))');
 assert.ok(await ui('taskBox.hidden&&!document.querySelector("aside #jobs")&&!!document.querySelector("aside #queueBox")'));
 await ui('library.click()');
 for(let i=0;i<100&&await ui('libraryPage.hidden');i++)await new Promise(r=>setTimeout(r,30));
 await ui('document.querySelector("#tabs [data-tab=skills]").click()');
 assert.ok(await ui('skills.textContent.includes("scripts/outline.py")&&skills.querySelector(".files summary").offsetHeight>0'));
 await ui('skills.querySelector(".files summary").click()');
 assert.ok(await ui('skills.querySelector(".files[open] div").offsetHeight>0'));
 await ui('document.getElementById("done").click()');
 console.log('PASS visible idle task center, expandable skill files, automatic connection and hover help');
 assert.equal((await call('run_javascript',{code:'3+4'})).output,'7');
 const inspect=await call('run_terminal',{command:'Get-Service -Name Spooler'});
 assert.equal(inspect.state,'pending');
 for(let i=0;i<100&&!await ui('reviewPage.open');i++)await new Promise(r=>setTimeout(r,40));
 assert.ok(await ui('riskSummary.offsetHeight>0 && riskSummary.textContent.includes("本机诊断只读")'));
 assert.ok(await ui('!rememberTerminal.hidden && rememberTerminal.textContent.includes("本任务")'));
 await ui('rememberTerminal.click()');
 await terminalOutcome(inspect.id);
 const repeat=await call('run_terminal',{command:'Get-Service -Name Spooler',task_token:inspect.task_token});
 assert.equal(repeat.automatic,true);
 await terminalOutcome(repeat.id);
 await revoke('revokeDiagnosis');
 const retry=await call('run_terminal',{command:'Get-Service -Name Spooler',task_token:inspect.task_token});
 assert.equal(retry.state,'pending');
 await ui('reject.click()');
 assert.equal((await terminalOutcome(retry.id)).state,'rejected');
 const risky=await call('run_terminal',{command:'Get-Date; Set-ItemProperty -Path HKCU:\\Software\\Example -Name x -Value 1'});
 assert.equal(risky.state,'pending');
 for(let i=0;i<100&&!await ui('riskSummary.textContent.includes("修改注册表")');i++)await new Promise(r=>setTimeout(r,40));
 assert.ok(await ui('reviewPage.open && riskSummary.offsetHeight>0 && riskSummary.textContent.includes("修改注册表") && rememberTerminal.hidden'));
 await ui('reject.click()');
 assert.equal((await terminalOutcome(risky.id)).state,'rejected');
 console.log('PASS visible risk, scope grant, reuse, revoke and registry rejection');
 const py=await call('project_python',{action:'run',code:'# long preview\n'.repeat(200)+'print(6*7)'});
 assert.equal(py.state,'pending');
 const queued=await call('project_python',{action:'run',code:'print(98765)'});
 assert.equal(queued.state,'pending');
 for(let i=0;i<100&&!await ui('reviewLabel.textContent.includes("项目 Python")');i++)await new Promise(r=>setTimeout(r,50));
 assert.ok(await ui('reviewLabel.textContent.includes("项目 Python")'));
 assert.equal(await ui('rememberTerminal.hidden'),false);
 assert.match(await ui('rememberTerminal.textContent'),/Python/);
 assert.ok(await ui('reviewPage.open && previewScroll.scrollHeight>previewScroll.clientHeight'));
 assert.ok(await ui('(()=>{const b=rememberTerminal.getBoundingClientRect();return b.bottom<=innerHeight&&b.top>0&&document.elementFromPoint(b.x+10,b.y+10)===rememberTerminal})()'));
 assert.equal(await ui('queueList.children.length'),2);
 await ui('later.click()');
 for(let i=0;i<100&&await ui('reviewPage.open');i++)await new Promise(r=>setTimeout(r,30));
 assert.ok(await ui('!reviewPage.open&&!review.hidden'));
 await ui('review.click()');
 for(let i=0;i<100&&!await ui('reviewPage.open');i++)await new Promise(r=>setTimeout(r,30));
 await ui('reject.click()');
 for(let i=0;i<100&&!await ui('bodyPreview.textContent.includes("98765")');i++)await new Promise(r=>setTimeout(r,30));
 assert.ok(await ui('reviewPage.open&&bodyPreview.textContent.includes("98765")'));
 await ui('reject.click()');
 for(let i=0;i<100&&(await call('task_status',{id:queued.id})).state==='pending';i++)await new Promise(r=>setTimeout(r,30));
 assert.equal((await call('task_status',{id:queued.id})).state,'rejected');
 console.log('PASS automatic popup, long preview, visible Python grant, defer, queue');
 for(let i=0;i<100&&(await call('task_status',{id:py.id})).state==='pending';i++)await new Promise(r=>setTimeout(r,50));
 assert.equal((await call('task_status',{id:py.id})).state,'rejected');
 console.log('PASS desktop project Python preview and rejection');
 const grant=await call('project_python',{action:'run',code:'shared=40'});
 await ui('review.click()');
 for(let i=0;i<100&&await ui('rememberTerminal.hidden');i++)await new Promise(r=>setTimeout(r,50));
 const batch=[];
 for(let i=1;i<=7;i++)batch.push(await call('project_python',{action:'run',code:'print('+i+')'}));
 assert.ok(await ui('queueList.children.length===8&&reviewPage.offsetHeight<=Math.max(164,Math.ceil(innerHeight/4))'));
 await ui('expandReview.click()');
 for(let i=0;i<100&&!await ui('reviewPage.offsetHeight>innerHeight/2');i++)await new Promise(r=>setTimeout(r,30));
 assert.ok(await ui('reviewPage.offsetHeight>innerHeight/2'));
 await ui('rememberTerminal.click()');
 for(let i=0;i<100&&await ui('reviewPage.open');i++)await new Promise(r=>setTimeout(r,30));
 for(let i=0;i<120&&!await ui('jobs.children.length===8');i++)await new Promise(r=>setTimeout(r,25));
 assert.ok(await ui('!reviewPage.open&&jobs.textContent.includes("执行中")'));
 const resultPy=await terminalOutcome(grant.id);
 assert.equal(resultPy.state,'completed',JSON.stringify(resultPy));
 const session_id=resultPy.output.session_id;
 assert.ok(session_id);
 for(const [i,job] of batch.entries()){
   const done=await terminalOutcome(job.id);
   assert.equal(done.automatic,true);
   assert.equal(done.output.stdout.trim(),String(i+1));
   if(i>=3)assert.equal(done.output.temporary,true);
   assert.equal(await ui('reviewPage.open'),false);
 }
 console.log('PASS compact and expanded dock, eight queued Python tasks, one grant, four temporary kernels');
 const follow=await call('project_python',{action:'run',session_id,code:'shared+2'});
 assert.equal(follow.automatic,true);
 assert.equal((await terminalOutcome(follow.id)).output.stdout.trim(),'42');
 const skill=(action,path,args)=>call('skill_resource',{skill:'study-guide',action,path,args});
 const disabled=await fetch(base+'call',{headers,method:'POST',body:JSON.stringify({name:prefix+'skill_resource',arguments:{skill:'sales-check',action:'list'}})});
 assert.notEqual(disabled.status,200);
 assert.ok((await skill('list')).includes('scripts/outline.py'));
 assert.match(await skill('read','templates/outline.md'),/核心概念/);
 const script=await skill('run','scripts/outline.py',['数学复习']);
 assert.match((await terminalOutcome(script.id)).output.stdout,/数学复习/);
 const copy=await skill('copy','templates/outline.md');
 assert.equal(copy.state,'pending');
 for(let i=0;i<100&&!await ui('reviewPage.open');i++)await new Promise(r=>setTimeout(r,30));
 await ui('accept.click()');
 assert.equal((await terminalOutcome(copy.id)).state,'saved');
 const target=require('node:path').join(root,'Muse-Output','outline.md');
 assert.match(require('node:fs').readFileSync(target,'utf8'),/核心概念/);
 require('node:fs').unlinkSync(target);
 require('node:fs').rmdirSync(require('node:path').dirname(target));
 console.log('PASS skill list, read, Python script, approved copy');
 const long=await call('project_python',{action:'run',session_id,code:'import time; print("started",flush=True); time.sleep(40)'});
 for(let i=0;i<120&&!await ui('jobs.textContent.includes("started")');i++)await new Promise(r=>setTimeout(r,50));
 assert.ok(await ui('jobs.textContent.includes("started")'));
 assert.ok((await call('task_status')).some(t=>t.id===long.id));
 assert.ok((await call('task_status',{id:long.id})).output.stdout.includes('started'));
 const concurrent=await call('run_terminal',{command:'Get-Location'});
 assert.equal((await terminalOutcome(concurrent.id)).state,'completed');
 assert.ok(Array.isArray((await call('list_files')).files));
 await call('task_status',{id:long.id,cancel:true});
 assert.equal((await terminalOutcome(long.id)).state,'cancelled');
 console.log('PASS live output, parallel terminal and file read, task list, cancellation');
 assert.equal(await ui('document.querySelectorAll("#revokePython,#revokeDiagnosis").length'),0);
 await revoke('revokePython');
 const revoked=await call('project_python',{action:'run',code:'42'});
 assert.equal(revoked.state,'pending');
 await select('read');await select('smart');
 console.log('PASS desktop grant, reuse and revoke');
 const sample=require('node:path').join(root,'测试.txt');
 require('node:fs').writeFileSync(sample,'123');
 for(const command of ['Get-ChildItem -Force | Select-Object Name,Length,LastWriteTime | Format-Table -AutoSize',
   'Get-ChildItem -File | Sort-Object Length -Descending | Select-Object -First 3 Name,Length | ConvertTo-Json -Compress']){
   const q=await call('run_terminal',{command});
   assert.equal(q.automatic,true,JSON.stringify(q));
   const result=await terminalOutcome(q.id);
   assert.equal(result.state,'completed',JSON.stringify(result));
   assert.match(result.output.stdout,/测试/);
   assert.equal(result.output.stderr,'');
 }
 require('node:fs').unlinkSync(sample);
 console.log('PASS automatic PowerShell listing, table and top 3 JSON over desktop HTTP');
 for(const [command,expected] of [
   ["Set-Content 新建.txt '测试' -Encoding UTF8; Get-Content 新建.txt",/测试/],
   ["Add-Content 新建.txt '追加'; Rename-Item 新建.txt 归档.txt; Get-Content 归档.txt",/追加/],
   ["Write-Error '测试'; exit 7",null]
 ]){
   const q=await call('run_terminal',{command});
   assert.equal(q.state,'pending');
   for(let i=0;i<100&&!await ui('reviewPage.open');i++)await new Promise(r=>setTimeout(r,40));
   assert.ok(await ui('riskSummary.offsetHeight>0 && riskSummary.textContent.includes("第 1 行")'));
   await ui('accept.click()');
   const result=await terminalOutcome(q.id);
   if(expected)assert.match(result.output.stdout,expected);
   else assert.equal(result.output.exitCode,7);
 }
 require('node:fs').unlinkSync(require('node:path').join(root,'归档.txt'));
 const inline=await call('run_terminal',{command:'python -c "print(6*7)"'});
 assert.equal(inline.state,'pending');
 assert.match(inline.approvalReason,/inline-interpreter/);
 console.log('PASS desktop Cherry policy text operations, inline Python approval and exit 7');
 const read=await select('read');
 assert(!read.tools.some(t=>t.name===prefix+'edit_files'||t.name===prefix+'run_python'||t.name===prefix+'project_python'));
 await select('ask');
 const pending=await call('list_files');
 assert.equal(pending.state,'pending');
 await select('all');
 assert.equal((await call('task_status',{id:pending.id})).state,'unknown');
 assert.equal((await call('run_python',{code:'print(3)'})).output,'3\n');
 const terminal=await call('run_terminal',{command:'Write-Output "connection grant"'});
 assert.equal(terminal.state,'pending');
 await ui('review.click()');
 for(let i=0;i<100&&await ui('rememberTerminal.hidden');i++)await new Promise(r=>setTimeout(r,50));
 assert.match(await ui('rememberTerminal.textContent'),/所有终端命令/);
 await ui('rememberTerminal.click()');
 async function terminalOutcome(id){
   for(let i=0;i<2000;i++){
     const result=await call('task_status',{id});
     if(!['pending','queued','running'].includes(result.state))return result;
     await new Promise(r=>setTimeout(r,50));
   }
   throw Error('terminal approval did not complete');
 }
 assert.match((await terminalOutcome(terminal.id)).output.stdout,/connection grant/);
 const automatic=await call('run_terminal',{command:'Write-Output "automatic terminal"'});
 assert.equal(automatic.state,'running');
 assert.match((await terminalOutcome(automatic.id)).output.stdout,/automatic terminal/);
 await select('ask');
 assert.equal((await call('task_status',{id:automatic.id})).state,'unknown');
 console.log('PASS desktop terminal connection grant and revocation');
 await select('smart');
 const variable=await call('run_terminal',{command:'$n=6; $n*7'});
 assert.equal(variable.state,'pending');
 for(let i=0;i<100&&!await ui('reviewPage.open');i++)await new Promise(r=>setTimeout(r,40));
 await ui('accept.click()');
 assert.equal((await terminalOutcome(variable.id)).output.stdout.trim(),'42');
 await select('ask');
 console.log('PASS desktop raw PowerShell variables after approval');
 console.log('PASS four modes and stale approval');
};
