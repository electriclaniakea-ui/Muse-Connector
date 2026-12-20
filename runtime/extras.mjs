import {resource,skillHelp,skillSchema} from './skill-resource.mjs';
import {kernelPool} from './kernel-pool.mjs';
import {projectPython,pythonSchema,pythonHelp} from './project-python.mjs';
import {pythonJob} from './python-files.mjs';
import {registry} from './mcp.mjs';
import {z} from 'zod';
import {filesystem} from './filesystem.mjs';
import {delivery} from './delivery.mjs';
import {zodToJsonSchema} from 'zod-to-json-schema';
import {powershellDescription,powershellRequest} from './powershell.mjs';
import {assessTerminal} from './terminal-policy.mjs';
import {runTerminal,terminalDescription,terminalDirectory,terminalRequest} from './terminal.mjs';
const specs={
 ps_propose:[powershellDescription,powershellRequest],
 ps_result:['按审批 id 查询只读检查，completed 后读取 output。',z.object({id:z.string().uuid()}).strict()],
 python_propose:['提交 Python 3.12 WASI 计算。code 最多 8192 字符，LF 换行，使用 print 输出。支持 mpmath 1.3.0、tabulate 0.9.0 和标准库子集，无本机文件、网络或 pip。5 秒限时。pending 时内部保留 id，等待本机审批。',z.object({code:z.string().min(1).max(8192)}).strict()],
 python_result:['按 id 查询 Python 状态，output 为标准输出和错误信息，合计最多 8192 字节。',z.object({id:z.string().uuid()}).strict()],
 js_propose:['仅提交纯 JavaScript 计算，逐次本机审批。code 最多 8192 字符，换行用 LF。无文件、网络、模块、console 或 Node 接口。末尾表达式返回数字、布尔或字符串，对象请 JSON.stringify。pending 时报告 id 并等待，禁止重发。',z.object({code:z.string().min(1).max(8192)}).strict()],
 js_result:['按审批 id 获取本次连接内计算结果，completed 时 output 为文本，最多 8192 字节。',z.object({id:z.string().uuid()}).strict()],
 text_edit:['按清单 id 修改 UTF-8 TXT/MD/CSV。changes 为 1–20 组 before 原文和 after 新文，空文件可用空 before 插入，其他原文必须在原文件中唯一且不重叠。after 可为空。pending 时等待本机审批，保存后刷新清单。',z.object({id:z.string().regex(/^[a-f0-9]{16}$/),changes:z.array(z.object({before:z.string(),after:z.string()}).strict()).min(1).max(20)}).strict()],
 edit_status:['查询文本编辑审批结果，saved 表示已写入校验，undone 表示已撤销',z.object({id:z.string().uuid()}).strict()],
 project_find:['按相对路径子串查找，最多五层。query 留空列出全部，每页 100 项',z.object({query:z.string().max(100).optional(),offset:z.number().int().min(0).max(20000).optional()}).strict()],
 project_batch:['批量读取 TXT/MD/CSV，1 至 8 个文件，总计不超过 128 KiB',z.object({ids:z.array(z.string().regex(/^[0-9a-f]{16}$/)).min(1).max(8)}).strict()],
 word_draft:['提交 Word 草稿等待本机批准。title 不带扩展名，仅文字数字空格或短横线；body 为纯文本，## 开头表示章节。返回 pending 时告知用户，禁止重发。',z.object({title:z.string().min(1).max(80),body:z.string().min(1).max(24000)}).strict()],
 word_status:['凭提交返回的 id 查询交付状态，saved 才表示成功',z.object({id:z.string().uuid()}).strict()]
};
export async function extras(project,enabled,formats,notify,servers=[],context={}){
  const kernels=kernelPool();
  const external=registry(project&&notify?servers:[],project);
  const hasMcp=external.tools.length>0;
  const reporting=(context.mode||enabled.has('sheet-report'))&&enabled.has('xlsx_read')&&enabled.has('python_propose')&&enabled.has('word_draft');
  const local={...specs};
  if(context.mode){
    if(context.skillRoots)local.skill_resource=[skillHelp,skillSchema];
    if(process.platform==='win32'&&context.mode!=='read')local.run_terminal=[terminalDescription,terminalRequest];
    if(process.platform==='win32'&&context.mode!=='read')local.project_python=[pythonHelp,pythonSchema];
    local.python_propose=['隔离 Python。支持 openpyxl、xlsxwriter、png、mpmath、tabulate。显式 inputs 为 {id,name} 数组，文件在 /inputs/<name>。outputs 声明文件名并写到 /outputs/<name>。成功后交付到 Muse-Output。',pythonJob];
    const single=specs.text_edit[1];
    local.text_edit=[specs.text_edit[0],z.union([single,z.object({files:z.array(single).min(1).max(8)}).strict()])];
  }
  if(reporting){
    const column=z.string().regex(/^[A-Z]{1,2}$/);
    const source=z.object({id:z.string().regex(/^[a-f0-9]{16}$/),page:z.number().int().min(1).max(5000),labelColumn:column,valueColumn:column}).strict();
    local.python_propose=[local.python_propose[0]+' 或只传 source（文件 id、page、labelColumn、valueColumn），固定按组求和，无需 code。',z.union([local.python_propose[1],z.object({source}).strict()])];
    local.word_draft=[specs.word_draft[0]+' 或只传 title、analysisId（已完成的分组计算 id）生成带图报告。',z.union([specs.word_draft[1],z.object({title:z.string().min(1).max(80),analysisId:z.string().uuid()}).strict()])];
  }
  const files=project&&(enabled.has('project_find')||enabled.has('project_batch'))?await filesystem(project,enabled,new Set(formats)):null;
  const docs=project&&(hasMcp||enabled.has('ps_propose')||enabled.has('python_propose')||enabled.has('js_propose')||enabled.has('word_draft')||enabled.has('text_edit'))&&notify?delivery(project,notify,enabled.has('project_find'),{...context,kernels}):null;
  const tools=Object.entries(local).filter(([key])=>['project_python','run_terminal','skill_resource'].includes(key)?docs:key.startsWith('ps_')?docs&&enabled.has('ps_propose'):key.startsWith('python_')?docs&&enabled.has('python_propose'):key.startsWith('js_')?docs&&enabled.has('js_propose'):key.startsWith('word_')?docs&&enabled.has('word_draft'):['text_edit','edit_status'].includes(key)?docs&&enabled.has('text_edit'):files&&enabled.has(key)).map(([name,[description,schema]])=>({
    name,description,inputSchema:zodToJsonSchema(schema,{$refStrategy:'none'})
  }));
  if(hasMcp)tools.push(...external.tools,{name:'mcp_result',description:'按 id 查询外部 MCP 调用，pending 等待本机审批，running 执行中。不要自动重试。',inputSchema:zodToJsonSchema(specs.python_result[1])});
  return {tools,docs,close:()=>Promise.all([docs?.close(),files?.close(),external.close()]),decide:d=>docs?.decide(d),async call(name,args,plan={}){
    if(name.startsWith('mcp_')){
      try{
        const data=name==='mcp_result'?docs.externalResult(specs.python_result[1].parse(args).id):await docs.external(external.request(name,args),plan);
        return [200,{tool:name,content:[{type:'text',text:JSON.stringify(data)}]}];
      }catch(e){return [400,{error:e.message==='Pending'?'请先处理上一项请求':'参数无效或连接已达上限'}]}
    }
    const parsed=local[name][1].safeParse(args);
    if(!parsed.success)return [400,{error:'invalid arguments'}];
    try{
      if(name==='skill_resource'){
        const root=context.skillRoots.get(parsed.data.skill);
        const data=await resource(parsed.data,root,project,{...plan,check(){
          plan.check();
          if(context.skillRoots.get(parsed.data.skill)!==root)throw Error('Disabled');
        }},docs,kernels);
        return [200,{tool:name,content:[{type:'text',text:JSON.stringify(data)}]}];
      }
      if(name==='project_python'){
        const job=docs.external(projectPython(project,parsed.data,plan.check,kernels),{},'terminal');
        return [200,{tool:name,content:[{type:'text',text:JSON.stringify(job)}]}];
      }
      if(name==='run_terminal'){
        const request=parsed.data;
        const cwd=terminalDirectory(project,request.cwd);
        const terminal=context.mode==='smart'?await assessTerminal(request.command,project,cwd):{};
        terminal.taskToken=request.task_token;
        if(terminal.effect==='deny')return [403,{error:terminal.reason}];
        const job=docs.external({
          name:'Windows PowerShell',body:request.command,target:cwd,
          note:(terminal.reason??'按原始 PowerShell 指令执行。')+' 最长运行 '+request.timeout_seconds+' 秒。',
          terminal,
          execute:async(signal,progress)=>{
            plan.check();
            if(terminalDirectory(project,request.cwd)!==cwd)throw Error('启动目录已变化');
            if(context.mode==='smart'&&terminal.level<=2){
              const fresh=await assessTerminal(request.command,project,cwd);
              if(fresh.effect==='deny'||fresh.level!==terminal.level||fresh.reason!==terminal.reason)
                return {state:'failed',output:'执行前目标或权限发生变化，请重新申请'};
            }
            return runTerminal({...request,cwd,systemModulesOnly:context.mode==='smart'&&terminal.level<=2},signal,progress);
          }
        },{auto:false},'terminal');
        return [200,{tool:name,content:[{type:'text',text:JSON.stringify(job)}]}];
      }
      const methods={
        ps_propose:()=>docs.propose(parsed.data,'powershell',plan),
        ps_result:()=>docs.result(parsed.data.id,'powershell'),
        python_propose:()=>docs.propose(parsed.data,'python',plan),
        python_result:()=>docs.result(parsed.data.id,'python'),
        js_propose:()=>docs.propose(parsed.data,'js',plan),
        js_result:()=>docs.result(parsed.data.id),
        text_edit:()=>docs.edit(parsed.data,null,plan),
        edit_status:()=>docs.status(parsed.data.id),
        word_draft:()=>docs.submit(parsed.data,plan),
        word_status:()=>docs.status(parsed.data.id)
      };
      const data=await (methods[name]?methods[name]():files.execute(name,parsed.data));
      return [200,{tool:name,content:[{type:'text',text:JSON.stringify(data)}]}];
    }catch(e){return [422,{error:({Cells:'请检查表头和两列，要求有效标签、普通十进制数且没有缺项或公式',Groups:'分类超过12组',Rows:'超过5001行，请拆分',Report:'需要本次连接已完成的表格分析编号',Limit:'本次连接已达请求上限，请重新连接',Changed:'文件已变化，请刷新清单并重读',Match:'原文不存在或不唯一，请增加上下文',Overlap:'多处修改有重叠',Size:'编辑后超过 64 KiB',Invalid:'无有效修改或包含不支持的字符',Conflict:'文件已存在，请更换标题',Pending:'请先处理上一项请求'})[e.message]||'请检查文件编号、范围、文档格式或项目大小'}]}
  }};
}
