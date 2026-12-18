import {entries,readBytes} from './inbox.mjs';
import {sheet} from './documents.mjs';
import {createHash} from 'node:crypto';
import {ImageRun,Paragraph} from 'docx';
import {Resvg} from '@resvg/resvg-js';
import {join} from 'node:path';

const program = `import json
from decimal import Decimal, getcontext
getcontext().prec = 36
totals = {}
for label, raw in table:
    totals[label] = totals.get(label, Decimal(0)) + Decimal(raw)
items = sorted(totals.items(), key=lambda item: -item[1])
print(json.dumps({
    "count": len(table),
    "total": str(sum(totals.values())),
    "groups": [[name, str(value)] for name, value in items]
}, ensure_ascii=False))`;

export function sourceData(root,tree,{id,page=1,labelColumn,valueColumn}){
  const formats=new Set(['xlsx']);
  const f=entries(root,tree,formats).find(f=>f.id===id);
  if(!f||labelColumn===valueColumn||/\p{C}/u.test(f.name))throw Error('Cells');
  const bytes=readBytes(id,'xlsx',root,tree,formats);
  const [headers,...table]=sheet(bytes,page,[labelColumn,valueColumn]);
  if(!table.length||table.some(([,v])=>!/^[-+]?\d{1,14}(\.\d{1,8})?$/.test(v)))throw Error('Cells');
  if(new Set(table.map(r=>r[0])).size>12)throw Error('Groups');
  const fingerprint=createHash('sha256').update(bytes).digest('hex').slice(0,12);
  const source=f.name+' · sheet'+page+'.xml · '+labelColumn+' / '+valueColumn+' · '+fingerprint;
  const note=source+'\n按「'+headers[0]+'」汇总「'+headers[1]+'」，共 '+table.length+' 行（含隐藏行）。首个非空行用作表头，按原始数值计算。分组名和汇总值会返回 Muse。';
  return {source,note,headers,table,code:program};
}

const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
function chart(groups){
  const width=1080,height=60+groups.length*64;
  const nums=groups.map(g=>Number(g[1]));
  const lo=Math.min(0,...nums),hi=Math.max(0,...nums);
  const x=v=>300+450*(v-lo)/(hi-lo||1);
  let svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="'+height+'"><rect width="100%" height="100%" fill="#f4f7fa"/><g font-family="Microsoft YaHei" fill="#18324a">';
  groups.forEach(([name,v],i)=>{
    const y=30+i*64;
    const short=Array.from(name).length>10?Array.from(name).slice(0,9).join('')+'…':name;
    svg+='<text x="20" y="'+(y+36)+'" font-size="23">'+(i+1)+'. '+escape(short)+'</text>';
    svg+='<rect x="'+Math.min(x(0),x(+v))+'" y="'+(y+10)+'" height="36" rx="4" width="'+Math.abs(x(+v)-x(0))+'" fill="'+(+v<0?'#c45238':'#087e82')+'"/>';
    svg+='<text text-anchor="end" x="1056" y="'+(y+36)+'" font-size="'+(v.length>18?17:23)+'">'+escape(v)+'</text>';
  });
  svg+='<path d="M'+x(0)+' 20 V'+(height-20)+'" stroke="#7a8994"/></g></svg>';
  const dir=join(process.env.SystemRoot,'Fonts');
  const data=new Resvg(svg,{font:{loadSystemFonts:false,fontFiles:[join(dir,'msyh.ttc')],defaultFontFamily:'Microsoft YaHei'}}).render().asPng();
  const image=new ImageRun({type:'png',data,transformation:{width:540,height:height/2}});
  return {paragraph:new Paragraph({children:[image]}),preview:'data:image/png;base64,'+data.toString('base64')};
}
export function report(record){
  if(record?.state!=='completed'||!record.analysis)throw Error('Report');
  const {source,headers}=record.analysis;
  const {count,total,groups}=JSON.parse(record.output);
  const body=[
    '## '+headers[1]+'合计　'+total,
    '按'+headers[0]+'汇总，覆盖 '+count+' 行、'+groups.length+' 组。按合计从高到低排列。',
    '## 分组明细',
    ...groups.map(([name,v],i)=>(i+1)+'. '+name+'　'+v),
    '数据来源　'+source,
    '口径　含隐藏行。首个非空行为表头，两列均空的行不计，金额或数量采用原始数值。'
  ].join('\n');
  return {body,...chart(groups)};
}
