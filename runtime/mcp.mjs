import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {AjvJsonSchemaValidator} from '@modelcontextprotocol/sdk/validation/ajv';
import {z} from 'zod';
import {createHash} from 'node:crypto';
import {isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';

const id=z.string().regex(/^[a-z][a-z0-9_-]{0,23}$/);
const envName=z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,80}$/);
const config=z.discriminatedUnion('type',[
 z.object({id,type:z.literal('stdio'),command:z.string().refine(s=>isAbsolute(s)&&/\.exe$/i.test(s)),args:z.array(z.string().max(2048)).max(64),env:z.array(envName).max(16).optional()}).strict(),
 z.object({id,type:z.literal('http'),url:z.string().url(),tokenEnv:envName.optional()}).strict()
]);
export function parseConfig(raw){
 const c=config.parse(raw);
 if(JSON.stringify(c).length>8192)throw Error('config');
 if(c.type==='http'){
   const u=new URL(c.url);
   if(u.username||u.password||u.search||u.hash||!(u.protocol==='https:'||(u.protocol==='http:'&&['127.0.0.1','[::1]','localhost'].includes(u.hostname))))throw Error('url');
 }
 return c;
}
function resolveEnv(name){
 if(!Object.hasOwn(process.env,name)||!process.env[name]||/^MUSE_|^GATEWAY_/i.test(name))throw Error('env');
 return process.env[name];
}
function transport(c,root){
 if(c.type==='stdio'){
   return new StdioClientTransport({command:c.command,args:c.args.map(a=>a==='{project}'?root:a),
     cwd:fileURLToPath(new URL('.',import.meta.url)),stderr:'ignore',
     env:Object.fromEntries((c.env||[]).map(k=>[k,resolveEnv(k)]))});
 }
 const url=new URL(c.url);
 return new StreamableHTTPClientTransport(url,{
   requestInit:{headers:c.tokenEnv?{Authorization:'Bearer '+resolveEnv(c.tokenEnv)}:{}},
   fetch:(input,init)=>{
     const dest=new URL(input.url??input);
     if(dest.origin!==url.origin)throw Error('origin');
     return fetch(input,{...init,redirect:'error'});
   }
 });
}
const fingerprint=t=>createHash('sha256').update(JSON.stringify(t)).digest('hex');
async function open(raw,root){
 const c=parseConfig(raw);
 const client=new Client({name:'muse-connector',version:'1.0.0'});
 const conn=transport(c,root);
 const signal=AbortSignal.timeout(c.type==='stdio'?30000:10000);
 try{
   await client.connect(conn,{timeout:c.type==='stdio'?25000:8000,signal});
   const tools=[];
   let cursor,pages=0;
   do{
     if(++pages>15)throw Error('pages');
     const page=await client.listTools(cursor?{cursor}:{},{timeout:8000,signal});
     for(const t of page.tools){
       if(!/^[\w.-]{1,100}$/.test(t.name)||tools.some(v=>v.name===t.name))continue;
       const item={name:t.name,description:t.description?.slice(0,800)||'',inputSchema:t.inputSchema};
       if(JSON.stringify(item).length>32768)continue;
       tools.push({...item,hash:fingerprint(t)});
       if(tools.length>300)throw Error('too many');
     }
     cursor=page.nextCursor;
   }while(cursor);
   if(!tools.length||JSON.stringify(tools).length>1000000)throw Error('catalog');
   return {client,tools};
 }catch(e){await client.close().catch(()=>{});throw e}
}
export async function discover(raw,root){
 const c=parseConfig(raw);
 const {client,tools}=await open(c,root);
 await client.close();
 return {config:c,tools,allowed:[]};
}
export function registry(servers,root){
 const routes=new Map(),clients=new Map();
 for(const s of servers){
   const c=parseConfig(s.config);
   for(const tool of s.tools){
     if(!s.allowed.includes(tool.name))continue;
     const name='mcp_'+c.id+'__'+tool.name;
     if(routes.has(name))throw Error('duplicate');
     const entry={name,description:'项目 MCP · 等待审批时用 task_status 查询。'+tool.description,inputSchema:tool.inputSchema};
     routes.set(name,{entry,c,tool});
   }
 }
 async function invoke(route,args){
   const {c,tool}=route;
   let service;
   try{
     if(!clients.has(c.id))clients.set(c.id,open(c,root));
     service=await clients.get(c.id);
     if(!service.tools.some(t=>t.name===tool.name&&t.hash===tool.hash))throw Error('changed');
     const result=await service.client.callTool({name:tool.name,arguments:args},undefined,{timeout:c.type==='stdio'?120000:30000});
     const data={text:result.content.filter(x=>x.type==='text').map(x=>x.text),structuredContent:result.structuredContent};
     const images=result.content.filter(x=>x.type==='image');
     if(Buffer.byteLength(JSON.stringify(data))>65536||images.length>1)return {state:'tooLarge'};
     if(images.length){
       const {data:base64,mimeType}=images[0];
       if(!['image/jpeg','image/png'].includes(mimeType)||base64.length>2400000||!/^[A-Za-z0-9+/]+={0,2}$/.test(base64))return {state:'tooLarge'};
       data.image={base64,mimeType};
     }
     const output=JSON.stringify(data);
     return {state:result.isError?'error':'completed',output};
   }catch{
     clients.delete(c.id);
     await service?.client.close().catch(()=>{});
     return {state:'mcpFailed'};
   }
 }
 return {
   tools:Array.from(routes.values(),r=>r.entry),
   request(name,args){
     const route=routes.get(name);
     if(!route||!args||Array.isArray(args)||typeof args!=='object')throw Error('invalid');
     const body=JSON.stringify(args,null,2);
     if(body.length>24000||/[\p{Cf}\p{Zl}\p{Zp}]/u.test(body))throw Error('invalid');
     const validate=new AjvJsonSchemaValidator().getValidator(route.tool.inputSchema);
     if(!validate(args).valid)throw Error('invalid');
     const {c,tool}=route;
     return {name:c.id+' / '+tool.name,body,mcpKey:fingerprint([c,tool.name,tool.hash]),target:c.type==='http'?c.url:c.command,execute:()=>invoke(route,args)};
   },
   close:()=>Promise.allSettled([...clients.values()].map(async p=>(await p).client.close()))
 };
}
