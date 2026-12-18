import assert from 'node:assert/strict';
import fs from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {connect} from './bridge.mjs';
const root=fs.mkdtempSync(join(tmpdir(),'MuseEdit-'));
const dir=join(root,'资料'),file=join(dir,'a.txt');
fs.mkdirSync(dir);
process.env.MUSE_PROJECT=root;
const events=[];
async function start(enabled){
  process.env.MUSE_ENABLED=JSON.stringify(enabled);
  return connect(true,r=>events.push(r));
}
let b=await start(['project_find','inbox_read','word_draft']);
async function call(name,args={},code=200){
  const [status,result]=await b.route('POST','/v1/call',[JSON.stringify({name,arguments:args})]);
  assert.equal(status,code,JSON.stringify(result));
  if(code===200)return JSON.parse(result.content[0].text);
}
const getId=async()=>(await call('project_find')).files[0].id;
const send=(id,changes,code)=>call('text_edit',{id,changes},code);
const edits=[{before:'甲',after:'第一'},{before:'乙',after:''}];
const read=()=>fs.readFileSync(file,'utf8');
try{
  fs.writeFileSync(file,'甲乙丙丙');
  const id=await getId();
  await send(id,edits,400);
  await b.close();
  b=await start(['text_edit']);
  await send(id,edits,422);
  await b.close();
  b=await start(['text_edit','project_find','word_draft']);
  await call('text_edit',{id,changes:edits,path:'../a.txt'},400);
  await send(id,[{before:'丙',after:'x'}],422);
  await send(id,[...edits,{before:'甲乙',after:'z'}],422);
  await send(id,[{before:'甲',after:'x'.repeat(65536)}],422);
  const first=await send(id,edits);
  assert.deepEqual(first,await send(id,edits));
  assert.equal(events.length,1);
  await call('word_draft',{title:'test',body:'x'},422);
  b.decide({...first,sha256:'wrong',approve:true});
  assert.equal(read(),'甲乙丙丙');
  assert.equal(b.decide({...first,approve:false}).state,'rejected');
  const second=await send(id,[edits[0]]);
  fs.writeFileSync(file,'外部内容');
  assert.equal(b.decide({...second,approve:true}).state,'conflict');
  assert.equal(read(),'外部内容');
  const third=await send(await getId(),[{before:'外部',after:'更新'},{before:'内容',after:''}]);
  assert.equal(b.decide({...third,approve:true}).state,'saved');
  assert.equal(read(),'更新');
  fs.writeFileSync(file,'后续修改');
  const undo=b.decide({undo:third.id});
  assert.equal(b.decide({...undo,approve:true}).state,'conflict');
  assert.equal(read(),'后续修改');
  fs.writeFileSync(file,'');
  const empty=await send(await getId(),[{before:'',after:'插入'}]);
  b.decide({...empty,approve:true});
  assert.equal(read(),'插入');
  const reverse=b.decide({undo:empty.id});
  b.decide({...reverse,approve:true});
  assert.equal(read(),'');
  assert.equal((await call('edit_status',{id:empty.id})).state,'undone');
  assert.deepEqual(fs.readdirSync(dir),['a.txt']);
  console.log('PASS permissions, duplicate, overlap, size, refusal, queue, edit and undo conflicts');
}finally{
  await b.close();
  fs.unlinkSync(file);fs.rmdirSync(dir);fs.rmdirSync(root);
}
