const fs=require('node:fs'),p=require('node:path'),assert=require('node:assert/strict');
const {scan}=require('./mcp-folders.cjs');
const base=fs.mkdtempSync(p.join(require('node:os').tmpdir(),'muse-mcp-test-'));
const root=p.join(base,'samples');
function put(rel,data){
 const f=p.join(root,rel);
 fs.mkdirSync(p.dirname(f),{recursive:true});
 fs.writeFileSync(f,typeof data==='string'?data:JSON.stringify(data));
 return f;
}
require.cache[require.resolve('electron')]={exports:{app:{getPath:()=>base},dialog:{showOpenDialog:async()=>({filePaths:[root]})}},loaded:true};
(async()=>{
 let api;
 try{
  const builtins=await scan([p.resolve(__dirname,'../MCP')],[],process.execPath);
  const known=require('../MCP/catalog.cjs').configs;
  assert.deepEqual(builtins.map(x=>x.config.id).sort(),known.map(x=>x.id).sort());
  assert.equal((await scan([p.resolve(__dirname,'../MCP')],known.map(config=>({config})),process.execPath)).filter(r=>r.key).length,0);
  const sentinel=p.join(base,'ran');
  const marker='require("fs").writeFileSync('+JSON.stringify(sentinel)+',"ran");server.connect(new StdioServerTransport())';
  put('ordinary/server.js','console.log("ordinary web server")');
  put('ordinary/server.py','print("not MCP")');
  put('untrusted/server.js',marker);
  put('node_modules/bad/server.js',marker);
  put('pkg/package.json',{dependencies:{'@modelcontextprotocol/sdk':'1'},bin:'dist/start.js'});
  put('pkg/dist/start.js',marker);
  put('pkg/dist/server.js',marker);
  put('pkg/dist/helper.py','from mcp import server');
  put('bundle/manifest.json',{name:'bundle',server:{mcp_config:{command:'node',args:['$'+'{__dirname}/custom.js']}}});
  put('bundle/custom.js',marker);
  put('broken/.mcp.json','{');
  put('missing/serve.py','from mcp import server');
  put('config/.mcp.json',{mcpServers:{
   demo:{command:'node',args:[p.join(__dirname,'mcp-demo.mjs')]},
   remote:{url:'https://example.org/mcp'},
   blocked:{command:'node',env:{TOKEN:'secret-value'}},
   unsupported:{command:'npx',args:['some-package']}
  }});
  put('failure/server.js','process.exit(1);server.connect(new StdioServerTransport())');
  let view;
  const open=()=>require('./projects.cjs')({test:false,send:(k,d)=>{if(k==='mcpCandidates')view=d},stop:async()=>{}});
  api=open();
  await api.change('mcpScan');
  const byId=id=>view.rows.find(r=>r.config?.id===id);
  assert.deepEqual(view.rows.filter(r=>r.key).map(r=>r.config.id).sort(),['bundle','demo','failure','pkg','remote','untrusted']);
  assert(!JSON.stringify(view).includes('secret-value'));
  assert(!fs.existsSync(sentinel));
  await assert.rejects(api.change('mcpImport',['forged']));
  const stale=byId('untrusted').key;
  put('untrusted/server.js',marker+';');
  await api.change('mcpImport',[stale,byId('failure').key,byId('demo').key]);
  assert(!fs.existsSync(sentinel));
  assert.deepEqual(api.servers().map(s=>s.config.id),['demo']);
  assert.deepEqual(api.servers()[0].allowed,[]);
  assert.equal(api.servers()[0].tools.length,2);
  assert(!byId('demo'));
  assert(view.rows.some(r=>r.savedId==='demo'));
  assert(view.results.some(r=>r.id==='demo'&&r.saved));
  assert(view.results.some(r=>r.id==='failure'&&!r.saved));
  put('wrapper/pyproject.toml','[project]\nname="example"\ndependencies=["mcp>=1"]');
  put('wrapper/server.py','import example as impl\nif __name__ == "__main__": impl.main()');
  put('wrapper/example/server.py','from mcp import server\nserver.run()');
  put('wrapper/example/other/server.js',marker);
  const wrappers=await scan([p.join(root,'wrapper')],[],process.execPath);
  assert.equal(wrappers.length,1);
  assert.equal(wrappers[0].source,p.join(root,'wrapper','server.py'));
  put('wrapper/child/package.json',{dependencies:{fastmcp:'1'},bin:'cli.js'});
  put('wrapper/child/cli.js',marker);
  put('wrapper/child/server.js',marker);
  put('wrapper/nested/.mcp.json',{mcpServers:{standalone:{url:'https://example.org/nested'}}});
  const nested=await scan([p.join(root,'wrapper')],[],process.execPath);
  assert.deepEqual(nested.filter(r=>r.key).map(r=>r.config.id).sort(),['child','standalone']);
  assert.equal(nested.length,3);
  assert(!fs.existsSync(sentinel));
  api.dispose();api=open();
  assert.equal(api.servers().length,1);
  assert.equal(api.config(api.current()).servers.length,0);
  console.log('PASS scan, builtin dedup, manifests, stale and forged selection, partial import, persistence, no project grants');
 }finally{api?.dispose();fs.rmSync(base,{recursive:true,force:true})}
})().catch(e=>{console.error(e);process.exitCode=1});
