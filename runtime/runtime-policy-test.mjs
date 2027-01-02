import {connect} from './bridge.mjs';
import fs from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import sample from './report-fixture.cjs';
import {discover} from './mcp.mjs';
const base=fs.mkdtempSync(join(tmpdir(),'MuseModes-'));
const root=process.env.MUSE_PROJECT=join(base,'test');
fs.mkdirSync(root);
const backup=join(base,'history');
const f=name=>join(root,name);
const messages=[];
const demo=await discover({type:'stdio',id:'sample',command:process.execPath,args:['mcp-demo.mjs']},root);
demo.allowed=['count'];
let b;
async function start(mode){
 await b?.close();
 messages.length=0;
 b=await connect(true,m=>messages.push(m),[demo],{mode,backup});
 return (await b.route('GET','/v1/catalog'))[1].tools.map(t=>t.name);
}
async function call(name,args={},expected=200){
 const [code,r]=await b.route('POST','/v1/call',[JSON.stringify({name,arguments:args})]);
 assert.equal(code,expected,name+JSON.stringify(r).slice(0,200));
 if(code===200)return JSON.parse(r.content[0].text);
}
const list=async()=>Object.fromEntries((await call('list_files')).files.map(x=>[x.name,x.id]));
const change=id=>({id,changes:[{before:'原文',after:'修改'}]});
const original='这是用于核对文件编辑内容的原文，末尾不需要任何变化。\n';
try{
 fs.writeFileSync(f('例.xlsx'),sample());
 for(const name of ['甲.md','乙.txt','薪资.txt'])fs.writeFileSync(f(name),original);
 const names=await start('smart');
 assert(names.includes('transfer_file')&&names.includes('transfer_list'));
 const expected=['list_files','search_files','read_many','edit_files','create_document',
   'inspect_environment','run_python','run_javascript','read_file','analyze_table',
   'skill_resource','project_python','mcp_sample__count','task_status','transfer_list','transfer_file'];
 if(process.platform==='win32')expected.push('run_terminal','notify_complete');
 assert.deepEqual([...names].sort(),expected.sort());
 assert(!names.includes('word_status'));
 const anchor='很短的说明';
 fs.writeFileSync(f('文档.md'),anchor);
 const ids=await list();
 const append=await call('edit_files',{id:ids['文档.md'],changes:[{before:anchor,after:anchor+'\n'+ '追加说明'.repeat(80)}]});
 assert.equal(append.state,'saved');
 assert.equal(append.automatic,true);
 assert.equal(append.recoverable,true);
 assert.ok(fs.readFileSync(f('文档.md'),'utf8').endsWith('追加说明'));
 assert.equal((await call('read_file',{id:ids['甲.md']})).text,original);
 assert.equal((await call('read_many',{ids:[ids['甲.md'],ids['乙.txt']]})).length,2);
 const source={id:ids['例.xlsx'],page:1,labelColumn:'A',valueColumn:'C'};
 const a=await call('analyze_table',{source});
 assert.equal(JSON.parse(a.output).total,'3827.25');
 const doc=await call('create_document',{title:'报告',analysisId:a.id});
 assert.equal(doc.state,'saved');
 assert(fs.existsSync(f(doc.name)));
 assert.equal((await call('run_python',{code:'print(7)'})).output,'7\n');
 assert.equal((await call('inspect_environment',{operation:'version'})).state,'completed');
 const edit=await call('edit_files',{files:[change(ids['甲.md']),change(ids['乙.txt'])]});
 assert.equal(edit.state,'saved');
 assert(edit.recoverable);
 assert.equal(messages.filter(m=>m.state==='pending').length,0);
 console.log('PASS smart Excel → Python → Word, batch edit, no pending prompts');
 await start('smart');
 b.decide({undo:edit.id});
 const reverse=messages.at(-1);
 assert.equal(reverse.kind,'undo');
 assert.equal(b.decide({...reverse,approve:true}).state,'saved');
 for(const n of ['甲.md','乙.txt'])assert.equal(fs.readFileSync(f(n),'utf8'),original);
 const fresh=await list();
 const ask=await call('read_many',{ids:[fresh['甲.md'],fresh['薪资.txt']]});
 assert.equal(ask.state,'pending');
 b.decide({...ask,approve:false});
 assert.equal((await call('task_status',{id:ask.id})).state,'rejected');
 const ext=await call('mcp_sample__count',{text:'abc'});
 assert.equal(ext.state,'pending');
 b.decide({...ext,approve:false});
 const bulk=await call('edit_files',{files:['甲.md','乙.txt'].map(n=>({id:fresh[n],changes:[{before:original,after:'新内容'}]}))});
 assert.equal(bulk.state,'pending');
 fs.writeFileSync(f('乙.txt'),'保留本地修改');
 assert.equal(b.decide({...bulk,approve:true}).state,'conflict');
 assert.equal(fs.readFileSync(f('甲.md'),'utf8'),original);
 console.log('PASS restore across connections, sensitive batch, external prompt, conflict');
 const ro=await start('read');
 assert(!ro.includes('mcp_sample__count'));
 for(const [n,v] of [['ps_propose',{operation:'version'}],['analyze_table',{source}]]){
  assert.equal((await call(n,v)).state,'completed');
 }
 for(const n of ['run_python','python_propose','word_draft','edit_files','text_edit','create_document','mcp_sample__count','run_javascript']){
   await call(n,{code:'print(0)'},403);
 }
 await call('inbox_read',{id:fresh['薪资.txt']},403);
 await call('analyze_table',{source,code:'print(5)'},400);
 assert.equal(messages.filter(m=>m.state==='pending').length,0);
 await start('ask');
 const q=await call('list_files');
 assert.equal(q.state,'pending');
 await b.decide({...q,approve:true});
 assert(JSON.parse((await call('task_status',{id:q.id})).output).files.length);
 const old=await call('word_draft',{title:'取消',body:'示例'});
 const previous=b;
 await start('all');
 assert(!previous.decide({...old,approve:true}));
 assert.equal((await call('task_status',{id:old.id})).state,'unknown');
 assert.equal((await call('mcp_sample__count',{text:'abc'})).state,'completed');
 await call('mcp_sample__upper',{text:'abc'},403);
 await call('run_python',{code:'print(0)',auto:true},400);
 await call('read_file',{id:'0000000000000000'},403);
 assert(!fs.existsSync(f('Muse-Output/取消.docx')));
 console.log('PASS read-only, legacy aliases, ask, all, stale actions and hard limits');
}finally{
 await b?.close();
 if(base.startsWith(join(tmpdir(),'MuseModes-')))fs.rmSync(base,{recursive:true,force:true});
}
