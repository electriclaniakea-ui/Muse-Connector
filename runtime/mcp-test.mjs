import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {StreamableHTTPServerTransport} from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {z} from 'zod';
import {discover,parseConfig} from './mcp.mjs';
import {connect} from './bridge.mjs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import fs from 'node:fs';
const root=process.env.MUSE_PROJECT=fs.mkdtempSync(join(tmpdir(),'MuseMCP-'));
process.env.MUSE_ENABLED='[]';
let calls=0,version='1',b;
const http=createServer(async(req,res)=>{
 if(req.method!=='POST'){res.writeHead(405);res.end();return}
 const s=new McpServer({name:'mock',version:'1'});
 s.registerTool('count',{description:version,inputSchema:{text:z.string()}},({text})=>{
  calls++;return {content:[{type:'text',text:String(text.length)}]};
 });
 const t=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
 await s.connect(t);
 await t.handleRequest(req,res);
});
await new Promise(resolve=>http.listen(0,'127.0.0.1',resolve));
const events=[];
async function call(name,args,status=200){
 const [s,r]=await b.route('POST','/v1/call',[JSON.stringify({name,arguments:args})]);
 assert.equal(s,status,JSON.stringify(r));
 if(s===200)return JSON.parse(r.content[0].text);
}
const notify=e=>events.push(e);
try{
 assert.throws(()=>parseConfig({id:'demo',type:'http',url:'http://example.org/mcp'}));
 const a=await discover({type:'stdio',id:'demo',command:process.execPath,args:['mcp-demo.mjs']},root);
 const h=await discover({type:'http',id:'web',url:'http://127.0.0.1:'+http.address().port+'/mcp'},root);
 b=await connect(true,notify,[a,h]);
 assert.equal((await b.route('GET','/v1/catalog'))[1].tools.length,0);
 await b.close();
 a.allowed=['count'];h.allowed=['count'];
 b=await connect(true,notify,[a,h]);
 assert.deepEqual((await b.route('GET','/v1/catalog'))[1].tools.map(t=>t.name),['mcp_demo__count','mcp_web__count','mcp_result']);
 await call('mcp_demo__upper',{text:'abc'},400);
 await call('mcp_web__count',{text:5},400);
 assert.equal(events.length,0);
 const rejected=await call('mcp_web__count',{text:'no'});
 b.decide({...rejected,approve:false});
 assert.equal(calls,0);
 for(const name of ['mcp_demo__count','mcp_web__count']){
  const job=await call(name,{text:'测试'});
  assert.deepEqual(await call(name,{text:'测试'}),job);
  assert.equal(job.state,'pending');
  const running=b.decide({...job,approve:true});
  assert.equal(b.decide({...job,approve:true}),undefined);
  await running;
  const result=await call('mcp_result',{id:job.id});
  assert.equal(result.state,'completed');
  assert.equal(JSON.parse(result.output).text[0],'2');
 }
 assert.equal(calls,1);
 await b.close();
 version='2';
 b=await connect(true,notify,[h]);
 const changed=await call('mcp_web__count',{text:'test'});
 assert.equal((await b.decide({...changed,approve:true})).state,'mcpFailed');
 assert.equal(calls,1);
 await b.close();
 b=await connect(true,notify,[]);
 await call('mcp_web__count',{text:'abc'},400);
 console.log('PASS MCP stdio + HTTP, discovery, opt-in, namespaces, schema, rejection, dedup, change detection, revoke');
}finally{await b?.close();http.close();http.closeAllConnections();fs.rmdirSync(root)}
