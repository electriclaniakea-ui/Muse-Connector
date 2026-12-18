import fs from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {unzipSync,strFromU8,zipSync,strToU8} from 'fflate';
import sample from './report-fixture.cjs';
import {connect} from './bridge.mjs';
import library from './library.cjs';
const root=process.env.MUSE_PROJECT=fs.mkdtempSync(join(tmpdir(),'MuseSheet-'));
const file=join(root,'区域样表.xlsx'),title='区域净收入报告',doc=join(root,title+'.docx');
const events=[];
process.env.MUSE_ENABLED=JSON.stringify(library.presets['表格报告']);
const b=await connect(true,r=>events.push(r));
async function call(name,args={},status=200){
 const [s,r]=await b.route('POST','/v1/call',[JSON.stringify({name,arguments:args})]);
 assert.equal(s,status,JSON.stringify(r).slice(0,150));
 if(s===200)return JSON.parse(r.content[0].text);
}
try{
 const fixture=sample();
 fs.writeFileSync(file,fixture);
 const source={id:(await call('inbox_list'))[0].id,page:1,labelColumn:'A',valueColumn:'C'};
 await call('python_propose',{source,code:'print(1)'},400);
 await call('python_propose',{source:{...source,valueColumn:'B'}},422);
 const task=await call('python_propose',{source});
 await call('word_draft',{title,analysisId:task.id},422);
 await b.decide({...task,approve:true});
 const result=await call('python_result',{id:task.id});
 console.log(result.state,result.output?.slice(0,240));
 assert.equal(JSON.parse(result.output).total,'3827.25');
 const draft=await call('word_draft',{title,analysisId:task.id});
 assert(!fs.existsSync(doc));
 const preview=events.at(-1);
 assert.match(preview.body,/60 行/);
 assert.equal(b.decide({...draft,approve:true}).state,'saved');
 const bytes=fs.readFileSync(doc),parts=unzipSync(bytes);
 const png=Object.keys(parts).find(n=>n.endsWith('.png'));
 assert.deepEqual(Buffer.from(parts[png]),Buffer.from(preview.chart.split(',')[1],'base64'));
 assert.match(strFromU8(parts['word/document.xml']),/3827.25/);
 assert.deepEqual(fs.readFileSync(file),Buffer.from(fixture));
 const broken=unzipSync(fixture),key='xl/worksheets/sheet1.xml';
 broken[key]=strToU8(strFromU8(broken[key]).replace('<v>125.15','<f>125.15</f><v>125.15'));
 fs.writeFileSync(file,zipSync(broken));
 source.id=(await call('inbox_list')).find(f=>f.name.endsWith('.xlsx')).id;
 await call('python_propose',{source},422);
 if(process.argv.includes('--sample')){
  for(const [name,data] of [['区域样表.xlsx',fixture],[title+'.docx',bytes],['区域汇总.png',parts[png]]])fs.writeFileSync(join('evaluation',name),data,{flag:'wx'});
 }
 console.log('PASS full sheet, decimal total, input integrity, formula refusal, embedded chart matches preview');
}finally{
 await b.close();
 for(const path of [file,doc])if(fs.existsSync(path))fs.unlinkSync(path);
 fs.rmdirSync(root);
}
