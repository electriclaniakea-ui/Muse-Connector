const {zipSync,strToU8}=require('fflate');
module.exports=function sample(){
 const ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
 const rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
 const link=(type,target)=>strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="'+rel+'/'+type+'" Target="'+target+'"/></Relationships>');
 const text=(cell,value)=>'<c r="'+cell+'" t="inlineStr"><is><t>'+value+'</t></is></c>';
 const data=[['华东',125.15],['华南',80],['华北',65],['西南',-15]];
 let rows='<row r="1">'+text('A1','区域')+text('C1','净收入（元）')+'</row>';
 for(let i=0;i<60;i++){
   const [name,v]=data[i%4],n=i+2;
   rows+='<row r="'+n+'">'+text('A'+n,name)+'<c r="C'+n+'"><v>'+v+'</v></c></row>';
 }
 return zipSync({
 '[Content_Types].xml':strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'),
 '_rels/.rels':link('officeDocument','xl/workbook.xml'),
 'xl/workbook.xml':strToU8('<workbook xmlns="'+ns+'" xmlns:r="'+rel+'"><sheets><sheet name="演示" sheetId="1" r:id="rId1"/></sheets></workbook>'),
 'xl/_rels/workbook.xml.rels':link('worksheet','worksheets/sheet1.xml'),
 'xl/worksheets/sheet1.xml':strToU8('<worksheet xmlns="'+ns+'"><sheetData>'+rows+'</sheetData></worksheet>')
 });
}
