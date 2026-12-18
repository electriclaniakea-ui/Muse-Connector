import {mkdtempSync,writeFileSync,copyFileSync,unlinkSync,rmdirSync} from 'node:fs';
import {zipSync,strToU8} from 'fflate';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import assert from 'node:assert/strict';
import {connect} from './bridge.mjs';
import library from './library.cjs';
const root=mkdtempSync(join(tmpdir(),'muse-docs-'));
process.env.MUSE_PROJECT=root;
process.env.MUSE_ENABLED=JSON.stringify(Object.keys(library.tools));
const paths=[];
function file(name){const p=join(root,name);paths.push(p);return p}
const doc=(ext,path,text)=>writeFileSync(file('case.'+ext),zipSync({[path]:strToU8(text)}));
const b=await connect(true);
try{
 doc('docx','word/document.xml','<w:document><w:p><w:r><w:t>英语样本</w:t></w:r></w:p></w:document>');
 doc('pptx','ppt/slides/slide1.xml','<p:sld><a:p><a:r><a:t>报告</a:t></a:r></a:p></p:sld>');
 doc('xlsx','xl/worksheets/sheet1.xml','<worksheet><sheetData><row><c r="A1"><v>516</v></c></row></sheetData></worksheet>');
 writeFileSync(file('case.csv'),'name,n\nAlpha,3\nBeta,6');
 copyFileSync(new URL('../opencode-remote-control-flow.pdf',import.meta.url),file('case.pdf'));
 const call=async(name,args={})=>{
   const [status,r]=await b.route('POST','/v1/call',[JSON.stringify({name,arguments:args})]);
   assert.equal(status,200,name+JSON.stringify(r).slice(0,140));
   return JSON.parse(r.content[0].text);
 };
 const files=await call('inbox_list');
 const id=ext=>files.find(f=>f.name.endsWith(ext)).id;
 assert.equal((await call('docx_read',{id:id('docx')})).text,'英语样本');
 assert.equal((await call('pptx_read',{id:id('pptx'),page:1})).text,'报告');
 assert.equal((await call('xlsx_read',{id:id('xlsx')})).rows[0][0][1],'516');
 assert.equal((await call('csv_stats',{id:id('csv'),column:2})).sum,9);
 assert.equal((await call('text_search',{id:id('csv'),query:'Beta'})).total,1);
 const pdf=await call('pdf_read',{id:id('pdf'),page:1});
 assert.match(pdf.text,/Muse/i);
 console.log('PASS 6 document tools, PDF pages',pdf.pages);
} finally{await b.close();for(const f of paths)unlinkSync(f);rmdirSync(root)}
