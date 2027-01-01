const fs=require('node:fs'), path=require('node:path'),assert=require('node:assert/strict');
module.exports=async(ui,token,root,base,prefix)=>{
  const draft=require('../evaluation/course-draft.json');
  async function call(name,args={}){
    const r=await fetch(base+'call',{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({name:prefix+name,arguments:args})});
    assert.equal(r.status,200);
    const data=JSON.parse((await r.json()).content[0].text);
    if(name==='inbox_list'){
      assert.equal(data.state,'pending');
      await wait('!review.hidden');
      await ui('review.click()');
      await wait('!reviewPage.hidden && reviewLabel.textContent.includes("读取")');
      await ui('document.getElementById("accept").click()');
      await wait('reviewPage.hidden && review.hidden');
      return JSON.parse((await call('task_status',{id:data.id})).output);
    }
    return data;
  }
  async function wait(expr){
    for(let i=0;i<80;i++){
      if(await ui(expr))return;
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    throw Error(expr);
  }
  for(const action of ['reject','accept']){
    const request=await call('word_draft',{...draft,title:action==='reject'?'拒绝测试':draft.title});
    assert.equal(request.state,'pending');
    await wait('!review.hidden');
    await ui('review.click()');
    await wait('!reviewPage.hidden');
    assert.equal(await ui('bodyPreview.textContent'),draft.body);
    assert.deepEqual(fs.readdirSync(root),[]);
    await ui('document.getElementById("'+action+'").click()');
    await wait('reviewPage.hidden && review.hidden');
    const result=await call('word_status',{id:request.id});
    assert.equal(result.state,action==='reject'?'rejected':'saved');
    if(action==='accept'){
      const file=path.join(root,request.name);
      assert.equal(require('node:crypto').createHash('sha256').update(fs.readFileSync(file)).digest('hex'),request.sha256);
      console.log('WORD',file);
      fs.unlinkSync(file);
    }
  }
  fs.rmdirSync(path.join(root,'Muse-Output'));
  const file=path.join(root,'测试.md'),source='\ufeff原文\r\n第二行\r\n';
  fs.writeFileSync(file,source);
  const [{id}]=await call('inbox_list',{});
  const edit=await call('text_edit',{id,changes:[{before:'原文',after:'修改\n新增'}]});
  for(const undo of [false,true]){
    if(undo){
      await wait('!document.getElementById("undo").hidden');
      await ui('document.getElementById("undo").click()');
    }
    await wait('!review.hidden');
    await ui('review.click()');
    await wait('!reviewPage.hidden && !!document.querySelector("#diff .plus")');
    assert((await ui('document.querySelector("#diff .minus").textContent')).includes(undo?'修改':'原文'));
    await ui('document.getElementById("accept").click()');
    await wait('reviewPage.hidden && review.hidden');
    assert.equal(fs.readFileSync(file,'utf8'),undo?source:'\ufeff修改\r\n新增\r\n第二行\r\n');
    if(!undo)assert.equal((await call('edit_status',{id:edit.id})).state,'saved');
  }
  fs.unlinkSync(file);
  // Edit backups live outside the temporary project.
  console.log('PASS edit diff approval undo');
  const code='[3, 5, 7].reduce((a,b)=>a+b,0)';
  const job=await call('js_propose',{code});
  assert.equal(job.state,'pending');
  await wait('!review.hidden');
  await ui('review.click()');
  await wait('!reviewPage.hidden && bodyPreview.classList.contains("code")');
  assert.equal(await ui('bodyPreview.textContent'),code);
  assert.equal(await ui('document.getElementById("accept").textContent'),'批准运行一次');
  await ui('document.getElementById("accept").click()');
  await wait('reviewPage.hidden && review.hidden');
  assert.equal((await call('js_result',{id:job.id})).output,'15');
  console.log('PASS compute approval and result');
  const py=await call('python_propose',{code:'print(sum(range(10)))'});
  await wait('!review.hidden');
  await ui('review.click()');
  await wait('!reviewPage.hidden && reviewLabel.textContent.includes("Python")');
  assert.equal(await ui('bodyPreview.textContent'),'print(sum(range(10)))');
  await ui('document.getElementById("accept").click()');
  await wait('reviewPage.hidden && review.hidden');
  assert.equal((await call('python_result',{id:py.id})).output,'45\n');
  console.log('PASS Python approval and result');
  const check=await call('ps_propose',{operation:'version'});
  await wait('!review.hidden');
  await ui('review.click()');
  await wait('!reviewPage.hidden && reviewLabel.textContent.includes("PowerShell")');
  assert.equal(await ui('bodyPreview.textContent'),'$PSVersionTable.PSVersion.ToString()');
  await ui('document.getElementById("accept").click()');
  await wait('reviewPage.hidden && review.hidden');
  assert.equal((await call('ps_result',{id:check.id})).state,'completed');
  console.log('PASS PowerShell fixed check');
  const terminalCommand='Write-Output "本机终端"; exit 7';
  const terminal=await call('run_terminal',{command:terminalCommand,cwd:'.'});
  assert.equal(terminal.state,'pending');
  await wait('!review.hidden');
  await ui('review.click()');
  await wait('!reviewPage.hidden && reviewLabel.textContent.includes("当前 Windows 用户权限")');
  assert.equal(await ui('bodyPreview.textContent'),terminalCommand);
  assert.match(await ui('document.getElementById("scope").textContent'),/其他文件、进程和网络/);
  await ui('document.getElementById("accept").click()');
  await wait('reviewPage.hidden && review.hidden');
  await wait('!jobs.children.length');
  const received=await call('task_status',{id:terminal.id});
  assert.equal(received.output.exitCode,7);
  assert.match(received.output.stdout,/本机终端/);
  console.log('PASS host terminal approval and exit code');
  const sheet=path.join(root,'样表.xlsx');
  fs.writeFileSync(sheet,require('./report-fixture.cjs')());
  const sheetSource={id:(await call('inbox_list'))[0].id,page:1,labelColumn:'A',valueColumn:'C'};
  const fileJob=await call('run_python',{
    inputs:[{id:sheetSource.id,name:'样表.xlsx'}],
    outputs:['核对.csv'],
    code:[
      'from openpyxl import load_workbook',
      'book = load_workbook("/inputs/样表.xlsx", read_only=True, data_only=True)',
      'total = round(sum(row[2] for row in list(book.active.values)[1:]), 2)',
      'with open("/outputs/核对.csv", "w", encoding="utf-8") as f:',
      '    f.write(f"合计,{total}\\n")'
    ].join('\n')
  });
  assert.equal(fileJob.state,'pending');
  await wait('!review.hidden');
  await ui('review.click()');
  await wait('!reviewPage.hidden && document.getElementById("scope").textContent.includes("核对.csv")');
  assert.match(await ui('document.getElementById("scope").textContent'),/样表.xlsx/);
  await ui('document.getElementById("accept").click()');
  await wait('reviewPage.hidden && review.hidden');
  const files=await call('task_status',{id:fileJob.id});
  assert.equal(files.state,'completed');
  const artifact=files.artifacts[0];
  assert.equal(fs.readFileSync(path.join(root,artifact),'utf8'),'合计,3827.25\n');
  assert.match(await ui('document.getElementById("history").textContent'),/核对.csv/);
  fs.unlinkSync(path.join(root,artifact));
  fs.rmdirSync(path.dirname(path.join(root,artifact)));
  console.log('PASS Python file approval and delivery history');
  const analysis=await call('python_propose',{source:sheetSource});
  await wait('!review.hidden');
  await ui('review.click()');
  await wait('!reviewPage.hidden && document.getElementById("scope").textContent.includes("60 行")');
  await ui('document.getElementById("accept").click()');
  await wait('reviewPage.hidden && review.hidden');
  const draftReport=await call('word_draft',{title:'测试报告',analysisId:analysis.id});
  await wait('!review.hidden');
  await ui('review.click()');
  await wait('!reviewPage.hidden && !chart.hidden && chart.naturalWidth===1080');
  assert.match(await ui('bodyPreview.textContent'),/3827.25/);
  await ui('document.getElementById("accept").click()');
  await wait('reviewPage.hidden && review.hidden');
  assert.equal((await call('word_status',{id:draftReport.id})).state,'saved');
  fs.unlinkSync(path.join(root,'Muse-Output','测试报告.docx'));
  fs.rmdirSync(path.join(root,'Muse-Output'));
  fs.unlinkSync(sheet);
  console.log('PASS spreadsheet Python preview chart Word');
  console.log('PASS review reject accept verify');
};
