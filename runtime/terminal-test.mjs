import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {connect} from './bridge.mjs';

const fixture=await fs.mkdtemp(join(tmpdir(),'MuseTerminal-'));
const project=join(fixture,'project');
const directory=join(project,'资料');
process.env.MUSE_PROJECT=project;
process.env.MUSE_TERMINAL_TEST_SECRET='synthetic';
await fs.mkdir(directory,{recursive:true});
await fs.writeFile(join(fixture,'outside.txt'),'宿主可读');
let bridge;
const events=[];
async function use(mode){
  await bridge?.close();
  bridge=await connect(true,event=>events.push(event),[],{mode,backup:join(fixture,'grants')});
  return (await bridge.route('GET','/v1/catalog'))[1];
}
async function call(name,args,expected=200){
  const [status,response]=await bridge.route('POST','/v1/call',[JSON.stringify({name,arguments:args})]);
  assert.equal(status,expected,JSON.stringify(response));
  if(status===200)return JSON.parse(response.content[0].text);
}
const status=id=>call('task_status',{id});
async function outcome(id){
  for(let i=0;i<150;i++){
    const result=await status(id);
    if(result.state!=='running')return result;
    await new Promise(resolve=>setTimeout(resolve,40));
  }
  throw Error('terminal did not finish');
}
try{
  const catalog=await use('all');
  assert(catalog.tools.some(tool=>tool.name==='run_terminal'));
  const job=await call('run_terminal',{
    cwd:'资料',
    command:[
      'Write-Output (Get-Location).Path',
      '[Console]::Error.WriteLine("错误流示例")',
      'if (Test-Path Env:MUSE_TERMINAL_TEST_SECRET) { throw "inherited secret" }',
      'Get-Content -LiteralPath ../../outside.txt -Encoding UTF8',
      'Set-Content -LiteralPath 成果.txt -Value 已写入 -Encoding UTF8'
    ].join('\n')
  });
  assert.equal(job.state,'pending');
  await assert.rejects(fs.access(join(directory,'成果.txt')));
  assert.equal(events.at(-1).target,directory);
  bridge.decide({...job,sha256:'changed',approve:true});
  assert.equal((await status(job.id)).state,'pending');
  await bridge.decide({...job,approve:true});
  const result=await status(job.id);
  assert.equal(result.state,'completed',JSON.stringify(result));
  assert.equal(result.output.exitCode,0);
  assert.match(result.output.stdout,/宿主可读/);
  assert.match(result.output.stderr,/错误流示例/);
  assert.match(await fs.readFile(join(directory,'成果.txt'),'utf8'),/已写入/);

  await call('run_terminal',{cwd:'..',command:'Write-Output unwritten'},422);
  await call('run_terminal',{command:'Write-Output unwritten',approve:true},400);
  const rejected=await call('run_terminal',{command:'Set-Content rejected.txt unexpected'});
  await bridge.decide({...rejected,approve:false});
  assert.equal((await status(rejected.id)).state,'rejected');
  await assert.rejects(fs.access(join(project,'rejected.txt')));

  const failing=await call('run_terminal',{command:'Write-Output "测试"; exit 19'});
  await bridge.decide({...failing,approve:true});
  const failure=await status(failing.id);
  assert.equal(failure.state,'error');
  assert.equal(failure.output.exitCode,19);
  assert.match(failure.output.stdout,/测试/);
  const noisy=await call('run_terminal',{command:'Write-Output ("x" * 70000)'});
  await bridge.decide({...noisy,approve:true});
  const clipped=(await status(noisy.id)).output;
  assert.equal(clipped.truncated,true);
  assert.equal(Buffer.byteLength(clipped.stdout)+Buffer.byteLength(clipped.stderr),65536);

  const timeout=await call('run_terminal',{command:'Start-Sleep -Seconds 30',timeout_seconds:1});
  await bridge.decide({...timeout,approve:true});
  assert.equal((await status(timeout.id)).state,'timeout');
  const cancelled=await call('run_terminal',{command:'Start-Sleep -Seconds 30'});
  const running=bridge.decide({...cancelled,approve:true});
  assert.equal((await status(cancelled.id)).state,'running');
  bridge.decide({cancel:cancelled.id});
  await running;
  assert.equal((await status(cancelled.id)).state,'cancelled');

  const broad=await call('run_terminal',{command:'Write-Output "授权宿主终端"'});
  assert.equal(broad.state,'pending');
  assert.equal(events.at(-1).grant,'connection');
  await bridge.decide({...broad,approve:true,remember:'connection'});
  const next=await call('run_terminal',{command:'Write-Output "本连接无额外弹窗"'});
  assert.equal(next.state,'running');
  assert.match((await outcome(next.id)).output.stdout,/本连接无额外弹窗/);
  await use('all');
  const expired=await call('run_terminal',{command:'Write-Output "重新授权"'});
  assert.equal(expired.state,'pending');

  await fs.writeFile(join(project,'package.json'),JSON.stringify({scripts:{test:'node test.cjs'}}));
  const testPath=join(project,'test.cjs');
  await fs.writeFile(testPath,"console.log('fixture failed');process.exitCode=1");
  await use('smart');
  const inspect=await call('run_terminal',{command:'Get-Location'});
  assert.equal(inspect.state,'running');
  assert.equal((await outcome(inspect.id)).state,'completed');
  await fs.writeFile(join(directory,'样例.md'),'中文测试');
  for(const [command,expected] of [
    ["ls '资料' -File | Sort-Object Length -Descending | Select-Object -First 2",/样例/],
    ["Get-Content -LiteralPath '资料/样例.md' -Raw",/中文测试/]
  ]){
    const q=await call('run_terminal',{command});
    assert.equal(q.state,'running',command);
    assert.match((await outcome(q.id)).output.stdout,expected);
  }
  const {assess}=await import('./cherry-policy/index.mjs');
  for(const [command,expected] of [
    ['$n=6; $n*7',/42/],
    ['foreach($i in 1..3){Write-Output $i}',/1\s+2\s+3/],
    ['Get-ChildItem -File | Where-Object {$_.Length -gt 0} | Measure-Object',/Count/],
    ['Get-Content ../outside.txt -Encoding UTF8',/宿主可读/],
    ['Get-Date -Format yyyy',/\d{4}/],
    ['Set-Content -Encoding UTF8 file.dat abc; Get-Content file.dat',/abc/]
  ]){
    const raw=await assess(command);
    assert.equal(raw.effect,'allow',command);
    const q=await call('run_terminal',{command});
    assert.equal(q.automatic,true,JSON.stringify(q));
    assert.ok(q.approvalReason.includes(raw.revision+' · allow'));
    assert.match((await outcome(q.id)).output.stdout,expected);
  }
  for(const [command,expected] of [
    ["Set-Content -Path 新建.txt -Value '中文' -Encoding UTF8; Get-Content 新建.txt",/中文/],
    ["Add-Content 新建.txt '追加'; Rename-Item 新建.txt 归档.txt; Get-Content 归档.txt -Raw",/追加/]
  ]){
    const q=await call('run_terminal',{command});
    assert.equal(q.automatic,true,JSON.stringify(q));
    assert.match((await outcome(q.id)).output.stdout,expected);
  }
  const intentional=await call('run_terminal',{command:"Write-Error '测试'; exit 7"});
  assert.equal(intentional.automatic,true,JSON.stringify(intentional));
  assert.equal((await outcome(intentional.id)).output.exitCode,7);
  await fs.mkdir(join(project,'empty'));
  for(const command of ['Remove-Item empty','python -c 42','ls |','./verify.ps1']){
    const raw=await assess(command);
    assert.equal(raw.effect,'ask',command);
    const q=await call('run_terminal',{command});
    assert.equal(q.state,'pending',command);
    assert.equal(q.automatic,false);
    assert.equal(events.at(-1).grant,undefined);
    assert.ok(q.approvalReason.includes(raw.rules[0]??'分析不完整'));
    await bridge.decide({...q,approve:false});
  }
  await fs.access(join(project,'empty'));
  const first=await call('run_terminal',{command:'npm.cmd test'});
  assert.equal(first.automatic,true);
  assert.match((await outcome(first.id)).output.stdout,/fixture failed/);
  await fs.writeFile(testPath,"console.log('fixture passed')");
  const rerun=await call('run_terminal',{command:'npm.cmd test'});
  assert.match((await outcome(rerun.id)).output.stdout,/fixture passed/);
  console.log('PASS direct Cherry decision parity, raw scripts, no task grants or directory override');
  await use('ask');
  assert.equal((await call('run_terminal',{command:'Get-Location'})).state,'pending');
  const read=await use('read');
  assert(!read.tools.some(tool=>tool.name==='run_terminal'));
  await call('run_terminal',{command:'Write-Output unwritten'},403);
  console.log('PASS terminal modes, Cherry-approved test reruns, scope changes, host access, error and cancellation');
}finally{
  await bridge?.close();
  await fs.rm(fixture,{recursive:true,force:true});
}
