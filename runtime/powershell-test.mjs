import assert from 'node:assert/strict';
import fs from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {connect} from './bridge.mjs';
const root=process.env.MUSE_PROJECT=fs.mkdtempSync(join(tmpdir(),'Muse [test] & 中文 '));
const file=join(root,'pyproject.toml');
fs.writeFileSync(file,'private text');
let b;
const reviews=[];
async function call(name,args,status=200){
  const [s,r]=await b.route('POST','/v1/call',[JSON.stringify({name,arguments:args})]);
  assert.equal(s,status);
  if(s===200)return JSON.parse(r.content[0].text);
}
try{
  process.env.MUSE_ENABLED='[]';
  b=await connect(true,r=>reviews.push(r));
  await call('ps_propose',{operation:'version'},400);
  await b.close();
  process.env.MUSE_ENABLED='["ps_propose","python_propose"]';
  b=await connect(true,r=>reviews.push(r));
  for(const args of [{operation:'other'},{operation:'version',code:'1'},{operation:'project_markers',path:'other'}])await call('ps_propose',args,400);
  assert.equal(reviews.length,0);
  const denied=await call('ps_propose',{operation:'version'});
  b.decide({...denied,approve:false});
  assert.equal((await call('ps_result',{id:denied.id})).state,'rejected');
  const job=await call('ps_propose',{operation:'project_markers'});
  assert.equal((await call('python_result',{id:job.id})).state,'unknown');
  assert.equal(job.state,'pending');
  assert(!reviews.at(-1).body.includes(root));
  const done=b.decide({...job,approve:true});
  assert.equal(b.decide({...job,approve:true}),undefined);
  await done;
  const result=await call('ps_result',{id:job.id});
  assert.equal(result.output,'pyproject.toml');
  assert.equal(fs.readFileSync(file,'utf8'),'private text');
  await b.close();
  const docs=join(root,'资料');
  fs.mkdirSync(docs);
  fs.mkdirSync(join(docs,'子目录'));
  fs.writeFileSync(join(docs,'小表.csv'),'a');
  fs.writeFileSync(join(docs,'子目录','大表.csv'),'12345');
  fs.writeFileSync(join(docs,'credentials.csv'),'not exposed');
  try{
    b=await connect(true,r=>reviews.push(r),[],{mode:'smart'});
    const search={operation:'project_files',directory:'资料',depth:1,extensions:['csv'],sort:'largest',limit:1};
    const pendingCount=reviews.filter(item=>item.state==='pending').length;
    const report=JSON.parse((await call('inspect_environment',search)).output);
    assert.equal(report.count,2);
    assert.equal(report.total_bytes,6);
    assert.equal(report.scan_truncated,false);
    assert.deepEqual(report.files.map(f=>f.path),['资料/子目录/大表.csv']);
    const second=JSON.parse((await call('inspect_environment',{...search,offset:1})).output);
    assert.deepEqual(second.files.map(f=>f.path),['资料/小表.csv']);
    const empty=JSON.parse((await call('inspect_environment',{...search,min_bytes:100})).output);
    assert.deepEqual(empty.files,[]);
    assert.equal((await call('inspect_environment',{...search,directory:'..'})).state,'failed');
    await call('inspect_environment',{...search,command:'Write-Output blocked'},400);
    assert.equal(reviews.filter(item=>item.state==='pending').length,pendingCount);
    await b.close();
    b=await connect(true,r=>reviews.push(r),[],{mode:'read'});
    assert.equal((await call('inspect_environment',search)).state,'completed');
  }finally{
    fs.unlinkSync(join(docs,'小表.csv'));
    fs.unlinkSync(join(docs,'子目录','大表.csv'));
    fs.unlinkSync(join(docs,'credentials.csv'));
    fs.rmdirSync(join(docs,'子目录'));
    fs.rmdirSync(docs);
  }
  console.log('PASS PowerShell permissions, query composition, pagination and read-only policy');
}finally{await b?.close();fs.unlinkSync(file);fs.rmdirSync(root)}
