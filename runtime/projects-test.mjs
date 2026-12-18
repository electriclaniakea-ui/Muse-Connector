import {mkdtempSync,writeFileSync,unlinkSync,rmdirSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import assert from 'node:assert/strict';
import {connect} from './bridge.mjs';
const roots=['A','B'].map(x=>mkdtempSync(join(tmpdir(),'muse-'+x)));
let id;
try{
 for(const [i,root] of roots.entries())writeFileSync(join(root,'test.md'),'project'+i);
 for(const i of [0,1,2]){
  process.env.MUSE_PROJECT=roots[Math.min(i,1)];
  process.env.MUSE_ENABLED=JSON.stringify(i===2?['inbox_list']:['workspace-review','inbox_list','inbox_read']);
  const client=await connect(true);
  try{
    const call=(name,args={})=>client.route('POST','/v1/call',[JSON.stringify({name,arguments:args})]);
    const [,catalog]=await client.route('GET','/v1/catalog');
    assert.equal(catalog.skills.length,i===2?0:1);
    assert.equal((await client.route('GET','/v1/skills/sales-check'))[0],403);
    assert.equal((await call('order_stats',{status:'settled'}))[0],400);
    const files=JSON.parse((await call('inbox_list'))[1].content[0].text);
    assert.equal(files.length,1);
    if(i)assert.equal((await call('inbox_read',{id}))[0],i===1?422:400);
    id=files[0].id;
    if(i<2)assert.equal(JSON.parse((await call('inbox_read',{id}))[1].content[0].text).text,'project'+i);
  }finally{await client.close()}
 }
 console.log('PASS project isolation and toggles');
}finally{for(const r of roots){unlinkSync(join(r,'test.md'));rmdirSync(r)}}
