import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js';
import {z} from 'zod';
const server=new McpServer({name:'text-demo',version:'1.0.0'});
server.registerTool('count',{description:'计算文本字符数（Unicode 码点）',inputSchema:{text:z.string().max(2000)}},({text})=>({content:[{type:'text',text:String([...text].length)}]}));
server.registerTool('upper',{description:'英文转大写',inputSchema:{text:z.string().max(2000)}},({text})=>({content:[{type:'text',text:text.toUpperCase()}]}));
await server.connect(new StdioServerTransport());
