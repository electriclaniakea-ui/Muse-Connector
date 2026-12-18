import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname,basename} from 'node:path';
import {fileURLToPath} from 'node:url';
import {pythonDirectory} from './project-python.mjs';
import {connect} from './bridge.mjs';

const project=await fs.mkdtemp(join(tmpdir(),'MuseProjectPython-'));
process.env.MUSE_PROJECT=project;
let bridge;
async function use(mode){
  await bridge?.close();
  bridge=await connect(true,()=>{},[],{mode});
  return (await bridge.route('GET','/v1/catalog'))[1];
}
async function call(name,args,expected=200){
  const [code,result]=await bridge.route('POST','/v1/call',[JSON.stringify({name,arguments:args})]);
  assert.equal(code,expected,JSON.stringify(result));
  if(code===200)return JSON.parse(result.content[0].text);
}
const python=(args,expected)=>call('project_python',args,expected);
async function finish(task,approve=false){
  if(approve){
    assert.equal(task.state,'pending',JSON.stringify(task));
    void bridge.decide({...task,approve:true});
  }
  const deadline=Date.now()+120000;
  while(Date.now()<deadline){
    const result=await call('task_status',{id:task.id});
    if(!['pending','preparing','running'].includes(result.state)){
      assert.equal(result.output?.exitCode,0,JSON.stringify(result));
      return result.output.stdout;
    }
    await new Promise(resolve=>setTimeout(resolve,200));
  }
  assert.fail('Project Python execution exceeded 120 seconds');
}
try{
  const read=await use('read');
  assert(!read.tools.some(tool=>tool.name==='project_python'));
  await python({action:'list'},403);
  const smart=await use('smart');
  assert(smart.tools.some(tool=>tool.name==='project_python'));
  const listing=await python({action:'list'});
  assert.equal(listing.state,'running',JSON.stringify(listing));
  assert.match(await finish(listing),/pandas/i);
  const code=[
    'import sys, pandas, matplotlib, docx, pptx, openpyxl',
    'from pathlib import Path',
    "Path('fixture.txt').write_text('中文测试', encoding='utf-8')",
    "print(Path('fixture.txt').read_text(encoding='utf-8'))",
    'print(sys.executable)'
  ].join('\n');
  const first=await finish(await python({action:'run',code}),true);
  assert.match(first,/中文测试/);
  assert.equal(await fs.readFile(join(project,'fixture.txt'),'utf8'),'中文测试');
  await use('smart');
  const second=await finish(await python({action:'run',code:'import sys; print(sys.executable)'}),true);
  assert.equal(second.trim(),first.trim().split(/\r?\n/).at(-1));
  await python({action:'install',packages:['--index-url=https://example.invalid']},400);
  for(const action of ['install','remove']){
    const task=await python({action,packages:['pandas']});
    assert.equal(task.state,'pending');
    await bridge.decide({...task,approve:false});
    assert.equal((await call('task_status',{id:task.id})).state,'rejected');
  }
  const start=await python({action:'run',code:'import os; shared=42; print(os.getpid())'});
  assert.equal(start.state,'pending');
  await bridge.decide({...start,approve:true,remember:'python'});
  const meta=(await call('task_status',{id:start.id})).output;
  const pid=Number(meta.stdout.trim()),session_id=meta.session_id;
  assert.ok(pid>0&&session_id,JSON.stringify(meta));
  const continued=await python({action:'run',session_id,code:'shared+1'});
  assert.equal(continued.automatic,true);
  assert.equal((await finish(continued)).trim(),'43');
  const other=await python({action:'run',code:"import os; print(os.getpid(), 'shared' in globals())"});
  const [secondPid,seen]=(await finish(other)).trim().split(' ');
  assert.equal(seen,'False');
  assert.notEqual(Number(secondPid),pid);
  const secondId=(await call('task_status',{id:other.id})).output.session_id;
  await finish(await python({action:'close',session_id:secondId}));
  const alive=id=>{try{process.kill(id,0);return true}catch(e){if(e.code==='ESRCH')return false;throw e}};
  assert.equal(alive(Number(secondPid)),false);
  const draw=await python({action:'run',session_id,code:"import matplotlib.pyplot as plt, warnings, io\nwith warnings.catch_warnings():\n    warnings.filterwarnings('error',message='Glyph .* missing.*')\n    plt.title('中文数据测试')\n    plt.savefig(io.BytesIO(),format='png')\nprint('font OK')"});
  assert.match(await finish(draw),/font OK/);
  const boom=await python({action:'run',session_id,code:'raise ValueError("测试异常")'});
  for(let i=0;i<100&&(await call('task_status',{id:boom.id})).state==='running';i++)await new Promise(r=>setTimeout(r,50));
  const failure=await call('task_status',{id:boom.id});
  assert.equal(failure.state,'error');
  assert.match(failure.output.stderr,/测试异常/);
  assert.equal((await finish(await python({action:'run',session_id,code:'shared'}))).trim(),'42');
  const rawRun=await call('run_terminal',{command:'python -c "print(42)"'});
  assert.equal(rawRun.state,'pending');
  await bridge.decide({...rawRun,approve:false});
  await python({action:'run',code:'1',remember:'python'},400);
  for(const action of ['install','remove']){
    const req=await python({action,packages:['pandas']});
    assert.equal(req.state,'pending');
    await bridge.decide({...req,approve:false});
  }
  const sleep=await python({action:'run',session_id,code:'import time; time.sleep(45)'});
  await new Promise(resolve=>setTimeout(resolve,400));
  await bridge.decide({revokePython:true});
  assert.equal(alive(pid),false);
  assert.equal((await call('task_status',{id:sleep.id})).state,'cancelled');
  const stale=await python({action:'run',session_id,code:'shared'});
  assert.equal(stale.state,'pending');
  await bridge.decide({...stale,approve:true});
  assert.equal((await call('task_status',{id:stale.id})).state,'error');
  const renew=await python({action:'run',code:'import os; print(os.getpid())'});
  assert.equal(renew.state,'pending');
  await bridge.decide({...renew,approve:true,remember:'python'});
  const fresh=Number((await finish(renew)).trim());
  assert.ok(fresh>0);
  await use('smart');
  assert.equal(alive(fresh),false);
  assert.equal((await python({action:'run',code:'1'})).state,'pending');
  console.log('PASS grant, persistent variables, session isolation, fonts, package and terminal separation, live revocation, PID shutdown, reconnect');
  console.log('PASS project Python dependencies, Chinese file IO, environment reuse and package approval');
}finally{
  await bridge?.close();
  await fs.unlink(join(project,'fixture.txt')).catch(error=>{
    if(error.code!=='ENOENT')throw error;
  });
  const dir=pythonDirectory(project);
  assert.equal(dirname(dir),fileURLToPath(new URL('./.python-local/projects',import.meta.url)));
  assert.match(basename(dir),/^[0-9a-f]{32}$/);
  assert.equal(await fs.realpath(dir),dir);
  await fs.rm(dir,{recursive:true,force:true});
  await fs.rmdir(project);
}
