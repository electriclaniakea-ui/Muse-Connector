import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {z} from 'zod';
const server = new McpServer({name:'demo-orders',version:'1.0.0'});
server.registerTool('order_stats',{description:'按状态汇总本地样本订单，金额单位分',inputSchema:{status:z.enum(['settled','pending','refunded'])}}, async ({status})=>{
  const data=readFileSync(new URL('./orders.csv',import.meta.url),'utf8');
  const rows=data.trim().split(/\r?\n/).slice(1).map(x=>x.split(',')).filter(([state])=>state===status);
  const result={count:rows.length,cents:rows.reduce((n,r)=>n+Number(r[1]),0),fingerprint:createHash('sha256').update(data).digest('hex').slice(0,12)};
  return {content:[{type:'text',text:JSON.stringify(result)}]};
});
import {registerInbox} from './inbox.mjs';
import {registerDocuments} from './documents.mjs';
registerDocuments(server);
registerInbox(server);
await server.connect(new StdioServerTransport());

