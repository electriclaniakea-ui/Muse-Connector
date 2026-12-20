import fs from 'node:fs';
import {join,dirname} from 'node:path';
import {randomUUID} from 'node:crypto';
import {diffLines} from 'diff';
import {entries} from './inbox.mjs';

const decode=b=>new TextDecoder('utf-8',{fatal:true}).decode(b);
const safe=s=>! /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(s)&&Buffer.from(s).toString()===s;
export function snapshot(root,tree,find){
  const f=entries(root,tree,new Set()).find(find);
  if(!f||!/\.(txt|md|csv)$/i.test(f.name)||!safe(f.name))throw Error('Changed');
  const path=join(root,f.name),fd=fs.openSync(path,'r');
  try{
    const st=fs.fstatSync(fd);
    if(!st.isFile()||st.nlink!==1||st.ino!==f.ino||st.size!==f.bytes)throw Error('Changed');
    const bytes=Buffer.alloc(st.size);
    if(fs.readSync(fd,bytes)!==st.size)throw Error('Changed');
    return {...f,path,bytes,mode:st.mode};
  }finally{fs.closeSync(fd)}
}
export function prepare(root,tree,{id,changes}){
  const file=snapshot(root,tree,f=>f.id===id);
  const source=decode(file.bytes);
  if(!safe(source))throw Error('Invalid');
  const newline=source.includes('\r\n')?'\r\n':'\n';
  const normalize=s=>s.replace(/\r\n?/g,'\n').replace(/\n/g,newline);
  if(!source&&changes.length!==1)throw Error('Overlap');
  const edits=changes.map(({before,after})=>{
    before=normalize(before);after=normalize(after);
    const start=source.indexOf(before);
    if((!before&&source)||start<0||start!==source.lastIndexOf(before))throw Error('Match');
    return {start,end:start+before.length,after};
  }).sort((a,b)=>b.start-a.start);
  let result=source,limit=source.length;
  for(const e of edits){
    if(e.end>limit)throw Error('Overlap');
    result=result.slice(0,e.start)+e.after+result.slice(e.end);
    limit=e.start;
  }
  if(!safe(result)||result===source||result.startsWith('\ufeff'))throw Error('Invalid');
  const buffer=Buffer.concat([file.bytes.subarray(0,file.bytes.length-Buffer.byteLength(source)),Buffer.from(result)]);
  if(buffer.length>65536)throw Error('Size');
  // Unchanged anchors used for precise matching do not count as modified text.
  let removed=0,added=0;
  for(const {start,end,after} of edits){
    const before=source.slice(start,end);
    let left=0,right=0;
    const common=Math.min(before.length,after.length);
    while(left<common&&before[left]===after[left])left++;
    while(right<common-left&&before.at(-1-right)===after.at(-1-right))right++;
    removed+=Buffer.byteLength(before.slice(left,before.length-right));
    added+=Buffer.byteLength(after.slice(left,after.length-right));
  }
  return {file,buffer,removed,added};
}
export function preview(file,buffer){
  const a=decode(file.bytes),b=decode(buffer);
  return diffLines(a,b,{timeout:150,maxEditLength:1500})||[{removed:true,value:a},{added:true,value:b}];
}
export function replace(root,tree,file,buffer){
  const current=()=>snapshot(root,tree,f=>f.name===file.name);
  const verify=()=>{
    const now=current();
    if(now.id!==file.id||!now.bytes.equals(file.bytes)||now.mode!==file.mode)throw Error('Changed');
  };
  verify();
  const tmp=join(dirname(file.path),'.muse-'+randomUUID()+'.tmp');
  const fd=fs.openSync(tmp,'wx',file.mode&0o777);
  let moved=false;
  try{
    try{fs.writeFileSync(fd,buffer);fs.fsyncSync(fd)}finally{fs.closeSync(fd)}
    verify();
    fs.renameSync(tmp,file.path);moved=true;
    const saved=current();
    if(!saved.bytes.equals(buffer))throw Error('Verify');
    return saved;
  }finally{if(!moved)fs.unlinkSync(tmp)}
}
