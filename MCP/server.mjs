import {createRequire} from 'node:module'
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import launcher from '../runtime/workspace-launch.cjs'
const require=createRequire(new URL('../runtime/package.json',import.meta.url))
const {McpServer}=require('@modelcontextprotocol/sdk/server/mcp.js')
const {StdioServerTransport}=require('@modelcontextprotocol/sdk/server/stdio.js')
const {z}=require('zod')
const text=z.string().min(1).max(1500).regex(/^[^\x00-\x08\x0b-\x1f\x7f]+$/)
const singleLine=z.string().min(1).max(500).regex(/^[^\x00-\x1f\x7f]+$/)
const id=z.string().min(1).max(100)
const xy=z.number().int().min(0).max(8191)
const modes={
 background:{
  start:['后台控件 · 请用户在本机选择一个窗口，所选标题返回云端'],scan:['读取已选窗口控件名称和 ID 到云端'],
  click:['触发已选窗口按钮',{id}],set:['替换已选窗口非密码输入框内容',{id,text}]},
 light:{start:['轻量桌面 · 打开独立便签预览，不启动系统桌面'],read:['读取便签至云端'],set:['替换便签内容',{text:singleLine}]},
 rdp:{start:['本机 RDP · reuse 仅恢复已断开登录，compact 新建精简桌面并打开共享程序，需用户登录并确认共享。关闭将注销，独立登录任务仍可能运行',{mode:z.enum(['reuse','compact'])}],
 status:['查询子会话和共享状态'],screenshot:['将已授权子会话全屏 JPEG 返回云端，含敏感画面风险。返回 frame 和原始像素尺寸'],
 click:['单击最近截图原始像素坐标，消耗 frame',{frame:id,x:xy,y:xy}],
 type:['替换最近截图中聚焦的非密码编辑框全文，消耗 frame',{frame:id,text:singleLine}]}
}
for(const group of Object.values(modes)) group.stop=['结束此模式的连接，不注销 Windows']
modes.rdp.stop=['新建的精简桌面请求注销，请先保存并通过 status 核实 logged_off。复用会话仅断开']
function definitions(mode){
 return Object.entries(modes[mode]).map(([name,[description,shape={}]])=>({name,description,schema:z.object(shape).strict()}))
}
export async function serve(mode){
if(!['background','light','rdp'].includes(mode))throw Error('invalid mode')
const server=new McpServer({name:'muse-'+mode,version:'1.0.0'})
let child,pending
function finish(message){
 const cb=pending
 pending=null
 cb?.(message)
}
function invoke(action,args){
 if(pending)throw Error()
 if(!child){
  if(action!=='start')throw Error()
  child=spawn(launcher.rpc(mode),[mode],{stdio:['pipe','pipe','ignore'],windowsHide:false})
  const active=child
  function lost(){if(active===child){child=null;finish(null)}}
  active.once('exit',lost);active.on('error',lost);active.stdin.on('error',lost)
  createInterface({input:active.stdout}).on('line',line=>{if(active===child)finish(line)})
 }
 return new Promise(resolve=>{
  pending=resolve
  child.stdin.write(JSON.stringify({action,args})+'\n')
 })
}
for(const {name,description,schema} of definitions(mode)){
 server.registerTool(name,{description,inputSchema:schema},async raw=>{
  try{
   const line=await invoke(name,schema.parse(raw))
   if(!line)throw Error()
   const obj=JSON.parse(line)
   if(obj.base64&&obj.mimeType==='image/jpeg'){
    const {base64,mimeType,...meta}=obj
    return {content:[{type:'text',text:JSON.stringify(meta)},{type:'image',mimeType,data:base64}]}
   }
   return {isError:!!obj.error,content:[{type:'text',text:line}]}
  }catch{return {isError:true,content:[{type:'text',text:'服务不可用，请检查工作桌面编译和连接状态'}]}}
 })
}
process.on('exit',()=>{if(mode!=='rdp'&&child&&!child.killed)child.kill()})
process.stdin.on('end',()=>{child?.stdin.end();process.exit()})
await server.connect(new StdioServerTransport())

}
