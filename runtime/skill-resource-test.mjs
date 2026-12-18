import {resource} from './skill-resource.mjs';
import {delivery} from './delivery.mjs';
import {strict as assert} from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'MuseSkillCheck-'));
const file=path.join(root,'scripts','hello.ps1');
fs.mkdirSync(path.dirname(file));
fs.writeFileSync(file,'Write-Output $args[0]');
const docs=delivery(root,()=>{},true,{mode:'smart'});
try{
 const run=()=>resource({skill:'sample',action:'run',path:'scripts/hello.ps1',args:['test ok']},root,root,{mode:'smart',check(){}},docs);
 const task=await run();
 assert.equal(task.state,'pending');
 await docs.decide({...task,approve:true});
 assert.equal(docs.query(task.id).output.stdout.trim(),'test ok',docs.query(task.id).output.stderr);
 const stale=await run();
 fs.writeFileSync(file,'Write-Output updated');
 await docs.decide({...stale,approve:true});
 assert.equal(docs.query(stale.id).state,'failed');
 console.log('PASS PowerShell Skill arguments, approval and changed script rejection');
}finally{
 await docs.close();
 fs.unlinkSync(file);fs.rmdirSync(path.dirname(file));fs.rmdirSync(root);
}
