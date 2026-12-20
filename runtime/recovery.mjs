import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {snapshot,replace} from './edit.mjs';
const digest=b=>createHash('sha256').update(b).digest('hex');

export function recovery(root,tree,base){
  const scope=fs.realpathSync(root);
  const folder=base&&path.join(base,digest(scope));
  const location=id=>{
    if(!folder||!/^[a-f0-9-]{36}$/.test(id))throw Error('Backup');
    return path.join(folder,id+'.json');
  };
  function save(id,items){
    if(!folder)return false;
    fs.mkdirSync(folder,{recursive:true});
    if(!fs.lstatSync(folder).isDirectory()||fs.realpathSync(folder)!==folder)throw Error('Backup');
    const data=JSON.stringify(items.map(({file,buffer})=>({
      name:file.name,after:digest(buffer),before:file.bytes.toString('base64')
    })));
    const target=location(id);
    fs.writeFileSync(target,data,{flag:'wx',mode:0o600,flush:true});
    if(fs.readFileSync(target,'utf8')!==data)throw Error('Backup');
    // Only rotate this application's own rollback snapshots inside this project bucket.
    const files=fs.readdirSync(folder).filter(n=>/^[a-f0-9-]{36}\.json$/.test(n))
      .map(n=>path.join(folder,n)).filter(n=>n!==target&&fs.lstatSync(n).isFile());
    const archived=files.map(n=>({n,at:fs.statSync(n).mtimeMs})).sort((a,b)=>b.at-a.at);
    for(const old of archived.slice(29))fs.unlinkSync(old.n);
    return true;
  }
  function restore(id){
    const rows=JSON.parse(fs.readFileSync(location(id),'utf8'));
    if(!Array.isArray(rows)||!rows.length||rows.length>8)throw Error('Backup');
    return rows.map(({name,after,before})=>{
      const file=snapshot(root,tree,f=>f.name===name);
      const buffer=Buffer.from(before,'base64');
      if(buffer.length>65536||digest(file.bytes)!==after)throw Error('Changed');
      return {file,buffer};
    });
  }
  function commit(items){
    const done=[];
    for(const {file} of items){
      const now=snapshot(root,tree,f=>f.name===file.name);
      if(now.id!==file.id||!now.bytes.equals(file.bytes))throw Error('Changed');
    }
    try{
      for(const {file,buffer} of items){
        const saved=replace(root,tree,file,buffer);
        done.push({file:saved,buffer:file.bytes});
      }
      return done;
    }catch(error){
      let partial=false;
      for(const item of done.reverse()){
        try{replace(root,tree,item.file,item.buffer)}catch{partial=true}
      }
      if(partial)throw Error('Partial');
      throw error;
    }
  }
  return {save,restore,commit};
}
export function editRisk(items){
  const reasons=[];
  if(items.length>5)reasons.push('批量修改超过 5 个文件');
  for(const {file,buffer,removed,added} of items){
    let reason;
    if(!/\.(txt|md)$/i.test(file.name))reason='结构化数据修改';
    else if(!buffer.length)reason='清空内容';
    else if(removed>file.bytes.length*0.35)reason='替换或删除超过原文 35%';
    else if(removed+added>4096)reason='实际增删超过 4 KiB';
    if(reason)reasons.push(file.name+' · '+reason);
  }
  return reasons.join('，');
}
