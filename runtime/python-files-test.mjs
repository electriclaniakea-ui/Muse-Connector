import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync,strFromU8,zipSync,strToU8 } from 'fflate';
import { Document, Packer, Paragraph } from 'docx';
import sample from './report-fixture.cjs';
import { connect } from './bridge.mjs';

const root=await fs.mkdtemp(join(tmpdir(),'MusePythonFiles-'));
process.env.MUSE_PROJECT=root;
const source=sample();
await fs.writeFile(join(root,'销售.xlsx'),source);
const originalDoc=await Packer.toBuffer(new Document({
  sections:[{children:[new Paragraph('排版示例')]}]
}));
await fs.writeFile(join(root,'排版.docx'),originalDoc);
const originalDeck=Buffer.from(zipSync({
  'ppt/slides/slide1.xml':strToU8('<p:sld><a:p><a:t>原始标题</a:t></a:p></p:sld>')
}));
await fs.writeFile(join(root,'演示.pptx'),originalDeck);
await fs.writeFile(join(root,'薪资.txt'),'test');
await fs.writeFile(join(root,'.unshared.txt'),'test');
const contacts=[];
let bridge;
async function start(mode){
  await bridge?.close();
  bridge=await connect(true,message=>contacts.push(message),[],{mode});
}
async function call(name,args={},expected=200){
  const [status,result]=await bridge.route('POST','/v1/call',[JSON.stringify({name,arguments:args})]);
  assert.equal(status,expected,JSON.stringify(result));
  return status===200?JSON.parse(result.content[0].text):result;
}

try{
  await start('smart');
  const {files}=await call('list_files');
  const id=files.find(file=>file.name==='销售.xlsx').id;
  const sensitive=files.find(file=>file.name==='薪资.txt').id;
  const job=await call('run_python',{
    inputs:[{id,name:'销售.xlsx'}],
    outputs:['汇总.xlsx','图表.png'],
    code:[
      'from openpyxl import load_workbook',
      'import xlsxwriter, png',
      'book = load_workbook("/inputs/销售.xlsx", read_only=True, data_only=True)',
      'values = [row[2] for row in list(book.active.values)[1:]]',
      'total = round(sum(values),2)',
      'with xlsxwriter.Workbook("/outputs/汇总.xlsx", {"in_memory": True}) as out:',
      '    sheet = out.add_worksheet("销售区域汇总")',
      '    sheet.write_row(0,0,["本期净收入合计",total])',
      '    chart = out.add_chart({"type": "column"})',
      '    chart.add_series({"categories": ["销售区域汇总",0,0,0,0], "values": ["销售区域汇总",0,1,0,1]})',
      '    chart.set_title({"name": "销售总额与图表交付测试"})',
      '    sheet.insert_chart("D2",chart)',
      'with open("/outputs/图表.png","wb") as image:',
      '    pixels = [[0 if x < 20 else 255 for x in range(30)] for y in range(10)]',
      '    png.Writer(30,10,greyscale=True).write(image,pixels)',
      'try:',
      '    open("/inputs/.unshared.txt").close()',
      '    raise AssertionError("Unexpected access")',
      'except OSError:',
      '    pass',
      'print(total)'
    ].join('\n')
  });
  assert.equal(job.state,'completed',JSON.stringify(job));
  assert.equal(job.output.trim(),'3827.25');
  assert.equal(job.artifacts.length,2);
  const workbook=unzipSync(await fs.readFile(join(root,job.artifacts[0])));
  assert.match(strFromU8(workbook['xl/charts/chart1.xml']),/销售总额与图表交付测试/);
  const xml=strFromU8(workbook['xl/worksheets/sheet1.xml']);
  assert.match(xml,/<v>3827\.25<\/v>/);
  assert.equal((await fs.readFile(join(root,job.artifacts[1]))).subarray(1,4).toString(),'PNG');
  assert.deepEqual(await fs.readFile(join(root,'销售.xlsx')),Buffer.from(source));
  const scratchWorkbook=await call('run_python',{
    outputs:['openpyxl.xlsx'],
    code:[
      'from openpyxl import Workbook, load_workbook',
      'from pathlib import Path',
      'book = Workbook()',
      'book.active["A1"] = 42',
      'filename = "/outputs/openpyxl.xlsx"',
      'book.save(filename)',
      'assert load_workbook(filename).active["A1"].value == 42',
      'Path("/tmp/scratch.txt").write_text("temporary")'
    ].join('\n')
  });
  assert.equal(scratchWorkbook.state,'completed',JSON.stringify(scratchWorkbook));
  assert.equal(scratchWorkbook.artifacts.length,1);
  const scratchXml=unzipSync(await fs.readFile(join(root,scratchWorkbook.artifacts[0])));
  assert.match(strFromU8(scratchXml['xl/worksheets/sheet1.xml']),/<v>42<\/v>/);
  const word=await call('run_python',{
    inputs:[{id:files.find(file=>file.name==='排版.docx').id,name:'排版.docx'}],
    outputs:['排版.docx'],
    code:[
      'from zipfile import ZipFile, ZIP_DEFLATED',
      'with ZipFile("/inputs/排版.docx") as source, ZipFile("/outputs/排版.docx","w",ZIP_DEFLATED) as target:',
      '    for filename in source.namelist():',
      '        data=source.read(filename)',
      '        if filename=="word/document.xml":',
      '            data=data.replace(b"<w:p>", b\'<w:p><w:pPr><w:jc w:val="center"/></w:pPr>\', 1)',
      '        target.writestr(filename,data)'
    ].join('\n')
  });
  assert.equal(word.state,'completed',JSON.stringify(word));
  assert.match(word.artifacts[0],/^Muse-Output[\\/]/);
  const revisedDoc=unzipSync(await fs.readFile(join(root,word.artifacts[0])));
  assert.match(strFromU8(revisedDoc['word/document.xml']),/<w:jc w:val="center"\/>/);
  assert.match(strFromU8(revisedDoc['word/document.xml']),/排版示例/);
  assert.deepEqual(await fs.readFile(join(root,'排版.docx')),originalDoc);
  const deck=await call('run_python',{
    inputs:[{id:files.find(file=>file.name==='演示.pptx').id,name:'演示.pptx'}],
    outputs:['演示.pptx'],
    code:[
      'from zipfile import ZipFile, ZIP_DEFLATED',
      'with ZipFile("/inputs/演示.pptx") as source, ZipFile("/outputs/演示.pptx","w",ZIP_DEFLATED) as target:',
      '    for filename in source.namelist():',
      '        data=source.read(filename)',
      '        if filename=="ppt/slides/slide1.xml":',
      '            data=data.replace("原始标题".encode(), "新版标题".encode())',
      '        target.writestr(filename,data)'
    ].join('\n')
  });
  assert.equal(deck.state,'completed',JSON.stringify(deck));
  assert.match(deck.artifacts[0],/^Muse-Output[\\/]/);
  const revisedDeck=unzipSync(await fs.readFile(join(root,deck.artifacts[0])));
  assert.match(strFromU8(revisedDeck['ppt/slides/slide1.xml']),/新版标题/);
  assert.deepEqual(await fs.readFile(join(root,'演示.pptx')),originalDeck);
  assert(!contacts.some(message=>message.state==='pending'));
  const deliveries=await fs.readdir(join(root,'Muse-Output'));
  const missing=await call('run_python',{
    code:'with open("/outputs/first.csv","w") as f: f.write("partial")',
    outputs:['first.csv','missing.csv']
  });
  assert.equal(missing.state,'error');
  assert.match(missing.output,/missing\.csv/);
  assert.deepEqual(await fs.readdir(join(root,'Muse-Output')),deliveries);
  const large=await call('run_python',{outputs:['huge.csv'],code:'f=open("/outputs/huge.csv","wb"); f.seek(1000000000); f.write(b"x"); f.close()'});
  assert.equal(large.state,'tooLarge',JSON.stringify(large));
  const guarded=await call('run_python',{code:'print(1)',inputs:[{id:sensitive,name:'input.txt'}]});
  assert.equal(guarded.state,'pending');
  bridge.decide({...guarded,approve:false});
  await call('run_python',{code:'pass',outputs:['../bad.csv']},400);
  await call('run_python',{code:'pass',outputs:['bad.exe']},400);
  await call('run_python',{code:'pass',inputs:[{id:'0000000000000000',name:'input.txt'}]},403);
  await start('read');
  await call('run_python',{code:'print(1)',inputs:[{id,name:'sample.xlsx'}]},403);
  console.log('PASS Python delivers XLSX, PNG, DOCX and PPTX, protects originals and approval limits');
}finally{
  await bridge?.close();
  await fs.rm(root,{recursive:true,force:true});
}
