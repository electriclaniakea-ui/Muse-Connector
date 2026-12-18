import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {entries} from './inbox.mjs';

export async function filesystem(root, enabled,formats){
  const modules=fileURLToPath(new URL('./node_modules',import.meta.url));
  const client=new Client({name:'project-reader',version:'0.2.0'});
  await client.connect(new StdioClientTransport({
    command:process.execPath,cwd:root,stderr:'ignore',
    args:['--permission','--allow-fs-read='+root,'--allow-fs-read='+modules,
      join(modules,'@modelcontextprotocol/server-filesystem/dist/index.js'),'--read-only','--confine-roots',root]
  }));
  const names=(await client.listTools()).tools.map(t=>t.name);
  if(!names.includes('read_text_file')||names.some(n=>/^(write|move|edit|create|delete|append)/.test(n))){
    await client.close();throw Error('Unexpected MCP tools');
  }
  return {close:()=>client.close(),async execute(name,args){
    const files=entries(root,enabled.has('project_find'),formats);
    if(name==='project_find'){
      const term=(args.query||'').toLowerCase();
      const hits=files.filter(f=>f.name.toLowerCase().includes(term));
      const offset=args.offset||0;
      return {total:hits.length,offset,files:hits.slice(offset,offset+100).map(({ino,...f})=>f)};
    }
    const selected=args.ids.map(id=>files.find(f=>f.id===id));
    if(selected.some(f=>!f||!/[.](md|txt|csv)$/i.test(f.name))||selected.reduce((n,f)=>n+f.bytes,0)>131072)throw Error('Invalid batch');
    return Promise.all(selected.map(async f=>{
      const r=await client.callTool({name:'read_text_file',arguments:{path:join(root,f.name)}},undefined,{timeout:8000});
      const text=r.structuredContent?.content;
      if(r.isError||typeof text!=='string'||Buffer.byteLength(text)>65536)throw Error('Read failed');
      return {id:f.id,name:f.name,text};
    }));
  }};
}
