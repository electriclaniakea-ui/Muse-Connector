import {unzipSync,strFromU8} from 'fflate';
import {XMLParser} from 'fast-xml-parser';
import {parse} from 'csv-parse/sync';
import {z} from 'zod';
import {readBytes,readEntry} from './inbox.mjs';
const id=z.string().regex(/^[a-f0-9]{16}$/);
const page=z.number().int().min(1).max(5000);
const xml=new XMLParser({ignoreAttributes:false,parseTagValue:false,processEntities:false});
const array=x=>x==null?[]:Array.isArray(x)?x:[x];
function part(buf,key){
 const files=unzipSync(buf,{filter:f=>f.name===key&&f.originalSize<=8*1024*1024});
 if(!files[key])throw Error('missing part');
 const text=strFromU8(files[key]);
 if(/<!DOCTYPE|<!ENTITY/i.test(text))throw Error('unsupported xml');
 return text;
}
const decode=s=>s.replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&amp;/g,'&');
function office(buf,key,tag){
 const raw=part(buf,key);
 const text=raw.split('</'+tag+':p>').map(p=>Array.from(p.matchAll(new RegExp('<'+tag+':t(?: [^>]*)?>([^<]*)</'+tag+':t>','g')),m=>decode(m[1])).join('')).filter(Boolean).join('\n');
 return {text:text.slice(0,24000),truncated:text.length>24000};
}
export function sheet(buf,n,columns){
 const key='xl/worksheets/sheet'+n+'.xml';
 const rows=array(xml.parse(part(buf,key)).worksheet.sheetData.row);
 if(columns&&rows.length>5001)throw Error('Rows');
 const selected=columns?rows:rows.slice(0,50);
 const need=selected.some(r=>array(r.c).some(c=>c['@_t']==='s'));
 const strings=need?array(xml.parse(part(buf,'xl/sharedStrings.xml')).sst.si):[];
 const value=t=>typeof t==='object'?t?.['#text']:t;
 if(columns){
   const result=[];
   for(const row of rows){
     const pair=[null,null];
     for(const c of array(row.c)){
       const match=/^([A-Z]+)([1-9]\d*)$/.exec(c['@_r']);
       if(!match)throw Error('Cells');
       const i=columns.indexOf(match[1]);
       if(i<0)continue;
       if(c.f!==undefined||c['@_t']==='e'||pair[i]!==null)throw Error('Cells');
       const str=c['@_t']==='s'?strings[Number(c.v)]:c.is;
       if(c['@_t']==='s'&&!str)throw Error('Cells');
       const raw=str?value(str.t)??array(str.r).map(x=>value(x.t)).join(''):c.v;
       pair[i]=decode(String(raw??'')).trim();
     }
     if(!pair.some(Boolean))continue;
     if(!pair.every(Boolean)||pair.some(v=>v.length>64||/[\p{C}\p{Zl}\p{Zp}]/u.test(v)))throw Error('Cells');
     result.push(pair);
   }
   return result;
 }
 return {part:key,totalRows:rows.length,rows:rows.slice(0,50).map(r=>array(r.c).slice(0,20).map(c=>{
   const str=c['@_t']==='s'?strings[Number(c.v)]:c.is;
   const v=str?value(str.t)??array(str.r).map(x=>value(x.t)).join(''):c.v;
   return [c['@_r'],decode(String(v??'')).slice(0,100)];
 })),limits:'前50行，每行前20个单元格，每格100字符，未计算公式，日期可能为序号'};
}
export function registerDocuments(server){
 function tool(name,description,inputSchema,fn){
  server.registerTool(name,{description,inputSchema},async args=>{
   try{return {content:[{type:'text',text:JSON.stringify(await fn(args))}]}}
   catch{return {isError:true,content:[{type:'text',text:'无法提取，请核对格式、文件编号、页码或文件大小。'}]}}
  });
 }
 tool('text_search','单个文本文件按关键词检索，返回前 30 条匹配行',{id,query:z.string().trim().min(1).max(80)},({id,query})=>{
  const hits=readEntry(id).text.split(/\r?\n/).map((s,i)=>[i+1,s]).filter(([,s])=>s.toLowerCase().includes(query.toLowerCase()));
  return {total:hits.length,hits:hits.slice(0,30).map(([i,s])=>[i,s.slice(0,350)])};
 });
 tool('csv_stats','CSV 首行为标题，对指定列统计。列号从 1 开始，默认第 1 列',{id,column:page.optional()},({id,column=1})=>{
  const f=readEntry(id);if(!/\.csv$/i.test(f.name))throw Error();
  const [headers,...rows]=parse(f.text,{bom:true,skip_empty_lines:true});
  if(column>headers.length)throw Error();
  const cells=rows.map(r=>r[column-1].trim()),nums=cells.filter(s=>s!=='').map(Number).filter(Number.isFinite);
  const sum=nums.reduce((a,b)=>a+b,0);
  return {headers,column,rows:rows.length,numeric:nums.length,blank:cells.filter(s=>!s).length,sum,mean:nums.length?sum/nums.length:null};
 });
 tool('docx_read','提取 DOCX 正文前 24000 字符',{id},({id})=>office(readBytes(id,'docx'),'word/document.xml','w'));
 tool('pptx_read','按 slide 文件编号读取 PPTX 文本，从 1 开始',{id,page},({id,page})=>office(readBytes(id,'pptx'),'ppt/slides/slide'+page+'.xml','a'));
 tool('xlsx_read','按 sheet 文件编号预览 XLSX，默认 1',{id,page:page.optional()},({id,page=1})=>sheet(readBytes(id,'xlsx'),page));
 tool('pdf_read','按页提取 PDF 文本层，从 1 开始，无 OCR',{id,page},async({id,page})=>{
  const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task=getDocument({data:new Uint8Array(readBytes(id,'pdf')),isEvalSupported:false,disableFontFace:true,verbosity:0});
  try{
   const doc=await task.promise;
   const data=await (await doc.getPage(page)).getTextContent();
   const text=data.items.map(i=>i.str+(i.hasEOL?'\n':' ')).join('');
   return {page,pages:doc.numPages,text:text.slice(0,24000),truncated:text.length>24000};
  }finally{await task.destroy()}
 });
}
