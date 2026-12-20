import {lstatSync,readdirSync,openSync,closeSync,fstatSync,readSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {z} from 'zod';

export const inbox=process.env.MUSE_PROJECT || fileURLToPath(new URL('../Muse-Inbox', import.meta.url));
const types=new Set(JSON.parse(process.env.MUSE_FORMATS||'[]'));
function limit(name,allowed=types){
  const ext=name.split('.').pop().toLowerCase();
  return ['md','txt','csv'].includes(ext)?65536:allowed.has(ext)?16777216:0;
}
export function entries(root=inbox,recursive=process.env.MUSE_TREE==='1',allowed=types,transferLimit=0){
  const results=[];
  let count=0;
  function visit(dir,depth){
    const path=join(root,dir);
    if(!lstatSync(path).isDirectory())throw Error('Invalid directory');
    for(const base of readdirSync(path)){
      if(++count>20000)throw Error('Project too large');
      if(/^(?:[.]|~|node_modules$|dist$|build$|vendor$|__pycache__$|credentials?[.-]|secrets?[.-]|token[.-]|passwords?[.-])/i.test(base))continue;
      const name=join(dir,base);
      const stat=lstatSync(join(root,name),{throwIfNoEntry:false});
      if(!stat)continue;
      if(stat.isDirectory()&&recursive&&depth<5){visit(name,depth+1);continue}
      if(!stat.isFile()||stat.nlink!==1)continue;
      if(transferLimit){
        if(stat.size>transferLimit||/\.(pem|key|pfx|p12|kdbx)$/i.test(base))continue;
      }else if(!name.includes('.')||!limit(base,allowed)||stat.size>limit(base,allowed))continue;
      const id=createHash('sha256').update([root,name,stat.ino,stat.size,stat.mtimeMs].join(':')).digest('hex').slice(0,16);
      results.push({name,id,bytes:stat.size,ino:stat.ino,...(transferLimit?{modified:stat.mtimeMs}:{})});
    }
  }
  visit('',0);
  return results;
}
export function readEntry(id,root=inbox){
  const item=entries(root).find(f=>f.id===id);
  if(!item||!/[.](md|txt|csv)$/i.test(item.name))throw Error('Text only');
  return {name:item.name,text:new TextDecoder('utf-8',{fatal:true}).decode(readBytes(id,item.name.split('.').pop().toLowerCase(),root))};
}
export function readBytes(id,ext,root=inbox,tree,allowed){
  const item=entries(root,tree,allowed).find(f=>f.id===id);
  if(!item||!item.name.toLowerCase().endsWith('.'+ext))throw Error('Refresh file list');
  const fd=openSync(join(root,item.name),'r');
  try{
    const stat=fstatSync(fd);
    if(!stat.isFile()||stat.ino!==item.ino||stat.nlink!==1||stat.size!==item.bytes)throw Error('File changed');
    const buf=Buffer.alloc(stat.size);
    if(readSync(fd,buf)!==stat.size)throw Error('Short read');
    return buf;
  }finally{closeSync(fd)}
}
export function registerInbox(server){
  const wrap=fn=>async args=>{
    try{return {content:[{type:'text',text:JSON.stringify(fn(args))}]}}
    catch{return {isError:true,content:[{type:'text',text:'文件不可用，请刷新清单并确认是 UTF-8 文本。'}]}}
  };
  server.registerTool('inbox_list',{description:'列出本机收件箱可读取文件',inputSchema:{}},wrap(()=>entries(inbox,false).map(({ino,...f})=>f)));
  server.registerTool('inbox_read',{description:'按清单 id 读取一个文件',inputSchema:{id:z.string().regex(/^[a-f0-9]{16}$/)}},wrap(({id})=>readEntry(id)));
}

