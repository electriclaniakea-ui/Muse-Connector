import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {connect} from './bridge.mjs';
const folders=['first','second'].map(n=>fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),n))));
process.env.MUSE_PROJECT=folders[0];
process.env.MUSE_FOLDERS=JSON.stringify(folders);
const events=[];
let b;
try{
 folders.forEach((dir,i)=>fs.writeFileSync(path.join(dir,'same.txt'),'dir'+i));
 b=await connect(true,r=>events.push(r),[],{mode:'smart'});
 const call=async(name,args={})=>b.route('POST','/v1/call',[JSON.stringify({name,arguments:args})]);
 const value=async(...args)=>{
   const [code,data]=await call(...args);
   assert.equal(code,200,JSON.stringify(data));return JSON.parse(data.content[0].text);
 };
 assert.equal((await b.route('GET','/v1/catalog'))[1].folders.length,2);
 const a=(await value('list_files')).files[0],c=(await value('list_files',{folder:2})).files[0];
 assert.notEqual(a.id,c.id);
 assert.match(JSON.stringify(await value('read_file',{folder:2,id:c.id})),/dir1/);
 assert.notEqual((await call('read_file',{id:c.id}))[0],200);
 for(const folder of [0,3,'2','../'])assert.equal((await call('list_files',{folder}))[0],403);
 const task=await value('project_python',{folder:2,action:'run',code:'print(1)'});
 assert.equal(task.state,'pending');
 await b.decide({...task,approve:false});
 assert.equal((await value('task_status',{id:task.id})).state,'rejected');
 console.log('PASS folder routing, independent IDs, denied outside folders, correct approval target');
}finally{
 await b?.close();
 for(const dir of folders){fs.unlinkSync(path.join(dir,'same.txt'));fs.rmdirSync(dir)}
}
