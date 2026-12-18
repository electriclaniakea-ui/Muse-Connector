import assert from 'node:assert/strict';
import fs from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {connect} from './bridge.mjs';
import library from './library.cjs';
const root=fs.mkdtempSync(join(tmpdir(),'Muse v02 '));
process.env.MUSE_PROJECT=root;
process.env.MUSE_ENABLED=JSON.stringify(library.presets['课程提纲']);
const events=[];
const b=await connect(true,r=>events.push(r));
const call=async(name,args={})=>{
 const [status,res]=await b.route('POST','/v1/call',[JSON.stringify({name,arguments:args})]);
 assert.equal(status,200,JSON.stringify(res));
 return JSON.parse(res.content[0].text);
};
const file=name=>join(root,name);
try{
 for(const d of ['甲','乙']){
  fs.mkdirSync(file(d));fs.writeFileSync(file(d+'/资料.md'),d+'资料');
 }
 const {files}=await call('project_find',{query:'资料'});
 assert.equal(files.length,2);
 const docs=await call('project_batch',{ids:files.map(f=>f.id)});
 for(const doc of docs)assert.equal(doc.name[0],doc.text[0]);
 const args={title:'复习提纲',body:'## 第一章\n'+docs.map(d=>d.name+' '+d.text).join('\n')};
 const pending=await call('word_draft',args);
 assert.equal(pending.state,'pending');assert(!fs.existsSync(file(pending.name)));
 assert.deepEqual(await call('word_draft',args),pending);
 assert.equal(events.length,1);
 b.decide({...pending,approve:true});
 assert.equal((await call('word_status',{id:pending.id})).state,'saved');
 const doc=(await call('project_find',{query:'docx'})).files[0];
 assert.match((await call('docx_read',{id:doc.id})).text,/乙资料/);
 const refused=await call('word_draft',{...args,title:'拒绝'});
 b.decide({...refused,approve:false});
 assert(!fs.existsSync(file(refused.name)));
 const conflict=await call('word_draft',{...args,title:'冲突'});
 fs.writeFileSync(file(conflict.name),'original');
 assert.equal(b.decide({...conflict,approve:true}).state,'conflict');
 assert.equal(fs.readFileSync(file(conflict.name),'utf8'),'original');
 console.log('PASS v0.2',events.map(r=>r.state));
}finally{
 await b.close();
 for(const d of ['甲','乙']){if(fs.existsSync(file(d+'/资料.md')))fs.unlinkSync(file(d+'/资料.md'));if(fs.existsSync(file(d)))fs.rmdirSync(file(d))}
 for(const n of ['复习提纲.docx','冲突.docx'])if(fs.existsSync(file(n)))fs.unlinkSync(file(n));
 fs.rmdirSync(root);
}
