import {connect} from './bridge.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const root=process.env.MUSE_PROJECT=fs.mkdtempSync(path.join(os.tmpdir(),'MuseLive-'));
process.env.MUSE_ENABLED='[]';
const bridge=await connect(true,()=>{},[],{mode:'smart'});
const catalog=async()=> (await bridge.route('GET','/v1/catalog'))[1].skills;
const call=async(name,args)=>bridge.route('POST','/v1/call',[JSON.stringify({name,arguments:args})]);
const args={skill:'study-guide',action:'list'};
try{
 assert.equal((await catalog()).length,0);
 bridge.refreshSkills([args.skill]);
 assert.equal((await catalog())[0].name,args.skill);
 assert.equal((await call('skill_resource',args))[0],200);
 const [,result]=await call('skill_resource',{...args,action:'run',path:'scripts/outline.py'});
 const job=JSON.parse(result.content[0].text);
 assert.equal(job.state,'pending');
 bridge.refreshSkills([]);
 assert.equal((await catalog()).length,0);
 assert.notEqual((await call('skill_resource',args))[0],200);
 await bridge.decide({...job,approve:true});
 const [,status]=await call('task_status',{id:job.id});
 assert.equal(JSON.parse(status.content[0].text).state,'failed');
 console.log('PASS skill add/remove on same bridge, revoked script cannot start');
}finally{await bridge.close();fs.rmdirSync(root)}
