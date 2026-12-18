import assert from 'node:assert/strict';
import {mkdtemp,rm,realpath} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {projectPython,pythonSchema,pythonDirectory} from './project-python.mjs';
const roots=[];
const parent=fileURLToPath(new URL('./.python-local/projects',import.meta.url));
async function invoke(root,request){
  const run=projectPython(root,pythonSchema.parse(request),()=>{});
  const result=await run.execute(new AbortController().signal);
  assert.equal(result.state,'completed',JSON.stringify(result));
  return result.output.stdout;
}
try{
  const root=await mkdtemp(path.join(tmpdir(),'MusePythonOffice-'));
  roots.push(root);
  const proof=await invoke(root,{action:'run',code:[
    'import pandas as pd, matplotlib.pyplot as plt',
    'from docx import Document',
    'from pptx import Presentation',
    'from PIL import Image',
    "df=pd.DataFrame({'数量':[5,7]})",
    "df.to_excel('月报.xlsx',index=False)",
    "assert pd.read_excel('月报.xlsx').iloc[:,0].sum()==12",
    "plt.plot([5,7]); plt.savefig('图.png'); Image.open('图.png').verify()",
    "doc=Document(); doc.add_paragraph('月报'); doc.save('月报.docx')",
    "assert Document('月报.docx').paragraphs[0].text=='月报'",
    "p=Presentation(); s=p.slides.add_slide(p.slide_layouts[0]); s.shapes.title.text='月报'; p.save('月报.pptx')",
    "assert Presentation('月报.pptx').slides[0].shapes.title.text=='月报'",
    "print('office verified')"
  ].join('\n')});
  assert.match(proof,/office verified/);
  console.log('PASS actual XLSX, DOCX, PPTX, PNG creation and readback');
  if(process.argv.includes('--packages')){
    await invoke(root,{action:'install',packages:['humanize==4.12.3']});
    assert.match(await invoke(root,{action:'run',code:'import humanize; print(humanize.__version__)'}),/4\.12\.3/);
    const other=await mkdtemp(path.join(tmpdir(),'MusePythonOther-'));
    roots.push(other);
    assert.doesNotMatch(await invoke(other,{action:'list'}),/humanize/i);
    await invoke(root,{action:'remove',packages:['humanize']});
    assert.doesNotMatch(await invoke(root,{action:'list'}),/humanize/i);
    console.log('PASS install, import, second-project isolation and uninstall');
  }
}finally{
  for(const root of roots){
    const dir=pythonDirectory(root);
    assert.equal(path.dirname(dir),parent);
    assert.match(path.basename(dir),/^[a-f0-9]{32}$/);
    assert.equal(await realpath(dir),dir);
    assert.equal(path.dirname(root),tmpdir());
    assert.match(path.basename(root),/^MusePython(Office|Other)-/);
    await rm(dir,{recursive:true,force:true});
    await rm(root,{recursive:true,force:true});
  }
}
