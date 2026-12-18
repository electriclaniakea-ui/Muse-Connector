import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { entries, readBytes } from './inbox.mjs';

const formats=new Set(['xlsx','pdf','docx','pptx']);
const outputFormats=new Set(['.docx','.pptx','.xlsx','.csv','.png','.json','.txt','.md']);
export const pythonOutputFormatLabel=[...outputFormats].map(ext=>ext.slice(1).toUpperCase()).join('、');
const name=z.string().min(1).max(80).regex(/^[\p{L}\p{N}_() -][\p{L}\p{N}_(). -]*$/u)
  .refine(value=>value===value.trim()&&!value.endsWith('.')&&!/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(value));
const unique=items=>new Set(items.map(value=>value.toLowerCase())).size===items.length;
export const pythonJob=z.object({
  code:z.string().min(1).max(32768),
  inputs:z.array(z.object({id:z.string().regex(/^[a-f0-9]{16}$/),name}).strict()).max(8).optional(),
  outputs:z.array(name.refine(value=>outputFormats.has(path.extname(value).toLowerCase())))
    .max(8).describe('可交付的产物格式为 '+pythonOutputFormatLabel).optional()
}).strict().refine(args=>unique((args.inputs??[]).map(input=>input.name))&&unique(args.outputs??[]));

export function pythonFiles(root,tree,request,check){
  check();
  const selected=request.inputs??[];
  const catalog=selected.length?entries(root,tree,formats):[];
  let size=0;
  const inputs=selected.map(({id,name})=>{
    const item=catalog.find(candidate=>candidate.id===id);
    if(!item)throw Error('Changed');
    const absolute=path.join(root,item.name);
    if(fs.realpathSync(absolute)!==path.join(fs.realpathSync(root),item.name))throw Error('Changed');
    size+=item.bytes;
    if(size>12*1024*1024)throw Error('Size');
    const ext=path.extname(item.name).slice(1).toLowerCase();
    return {name,data:readBytes(id,ext,root,tree,formats).toString('base64')};
  });
  return {inputs,outputs:request.outputs??[]};
}

export function savePythonFiles(root,id,expected,artifacts){
  if(!expected.length)return [];
  if(!Array.isArray(artifacts)||artifacts.length!==expected.length)throw Error('Artifacts');
  let bytes=0;
  const files=artifacts.map(({name,data},index)=>{
    if(name!==expected[index]||typeof data!=='string')throw Error('Artifacts');
    const buffer=Buffer.from(data,'base64');
    bytes+=buffer.length;
    if(bytes>8*1024*1024)throw Error('Size');
    return {name,buffer};
  });
  const parent=path.join(root,'Muse-Output');
  try{fs.mkdirSync(parent)}catch(error){if(error.code!=='EEXIST')throw error}
  if(!fs.lstatSync(parent).isDirectory()||fs.realpathSync(parent)!==path.join(fs.realpathSync(root),'Muse-Output'))throw Error('Changed');
  const folder='Python-'+id;
  const dest=path.join(parent,folder);
  if(fs.existsSync(dest))throw Error('Conflict');
  const stage=fs.mkdtempSync(path.join(parent,'.python-'));
  try{
    for(const {name,buffer} of files)fs.writeFileSync(path.join(stage,name),buffer,{flag:'wx',flush:true});
    if(fs.existsSync(dest))throw Error('Conflict');
    fs.renameSync(stage,dest);
  }catch(error){
    for(const {name} of files)try{fs.unlinkSync(path.join(stage,name))}catch{}
    try{fs.rmdirSync(stage)}catch{}
    throw error;
  }
  return files.map(({name})=>path.join('Muse-Output',folder,name));
}
