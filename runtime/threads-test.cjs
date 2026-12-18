const assert=require('node:assert/strict');
const vm=require('node:vm');
const source=require('node:fs').readFileSync(__dirname+'/projects.cjs','utf8');
const api={};
const fakeRequire=n=>n==='electron'?{app:{getPath:()=>__dirname}}:require(n);
vm.runInNewContext(source,{module:api,process:{env:{ProgramFiles:'C:/Program Files'}},require:fakeRequire,__dirname,URL,setTimeout,clearTimeout});
let clicked=0,rows=['A','B'];
const web={getURL:()=> 'https://muse.ai/',executeJavaScriptInIsolatedWorld:(_,scripts)=>vm.runInNewContext(scripts[0].code,{document:{querySelectorAll:()=>[],querySelector:()=>({closest:()=>({querySelectorAll:()=>rows.map(textContent=>({querySelector:()=>({textContent}),click:()=>clicked++}))})})}})};
(async()=>{
 const p=api.exports({test:true,web,send:()=>{},stop:async()=>{}});
 await p.change('pin','A');
 await p.change('openThread','A');
 assert.equal(clicked,1);
 rows.push('A');
 await p.change('openThread','A');
 assert.equal(clicked,1);
 await p.change('unpin','A');
 assert.equal(p.current().threads.length,0);
 console.log('PASS side chat fixture');
})();

