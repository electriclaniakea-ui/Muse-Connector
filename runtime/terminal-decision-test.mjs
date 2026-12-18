import {registerHooks} from 'node:module';
import {mkdtemp,writeFile,unlink,rmdir,access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';

// Replace only the CLI file location within this test process. Production files remain unchanged.
const project=await mkdtemp(join(tmpdir(),'MuseCherryFault-'));
const fixture=join(project,'decision.mjs');
const hook=registerHooks({load(url,context,next){
  const result=next(url,context);
  if(url!==new URL('./cherry-client.mjs',import.meta.url).href)return result;
  return {...result,source:String(result.source).replace('./cherry-policy/cli.mjs',pathToFileURL(fixture).href)};
}});
const {extras}=await import('./extras.mjs');
hook.deregister();
const events=[];
const runtime=await extras(project,new Set(['text_edit']),new Set(),r=>events.push(r),[],{mode:'smart'});
const call=()=>runtime.call('run_terminal',{command:'Set-Content unexpected.txt test'},{check(){}});
try{
  await writeFile(fixture,"process.stdin.resume();console.log(JSON.stringify({effect:'deny',revision:'test',rules:['test-denial']}))");
  const [code,answer]=await call();
  assert.equal(code,403);
  assert.match(answer.error,/test-denial/);
  assert.equal(events.length,0);
  await unlink(fixture);
  const [status,result]=await call();
  assert.equal(status,200);
  const task=JSON.parse(result.content[0].text);
  assert.equal(task.state,'pending');
  assert.match(task.approvalReason,/engine-unavailable/);
  await runtime.decide({...task,approve:false});
  await assert.rejects(access(join(project,'unexpected.txt')));
  console.log('PASS simulated Cherry deny and missing CLI, neither executes');
}finally{
  await runtime.close();
  await unlink(fixture).catch(()=>{});
  await rmdir(project);
}
