import {pythonOutputFormatLabel} from './python-files.mjs';
import {powershellDescription} from './powershell.mjs';
import {entries} from './inbox.mjs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import fs from 'node:fs';
import {z} from 'zod';
import {zodToJsonSchema} from 'zod-to-json-schema';

const formats=new Set(['pdf','docx','xlsx','pptx']);
const id=z.string().regex(/^[a-f0-9]{16}$/);
const page=z.number().int().min(1).max(5000);
const status=z.object({id:z.string().uuid()}).strict();
const tool=(name,description,schema)=>({name,description,inputSchema:zodToJsonSchema(schema,{$refStrategy:'none'})});
const results=new Set(['edit_status','word_status','js_result','ps_result','python_result','mcp_result','task_status']);
const reads=new Set(['inbox_list','project_find','project_batch','text_search','inbox_read','pdf_read','pptx_read','docx_read','xlsx_read','csv_stats']);
const aliases={list_files:'project_find',search_files:'text_search',read_many:'project_batch',edit_files:'text_edit',create_document:'word_draft',inspect_environment:'ps_propose',run_python:'python_propose',run_javascript:'js_propose'};
import {automatic,sensitivePath} from './impact.mjs';
const runtime=fileURLToPath(new URL('.',import.meta.url));
const boundedMode=m=>['all','smart','ask','read'].includes(m);
export function compact(tools,mode){
  const original=new Map(tools.map(t=>[t.name,t]));
  const items=[];
  for(const [name,key] of Object.entries(aliases)){
    if(mode==='read'&&!reads.has(key)&&key!=='ps_propose')continue;
    const t=original.get(key);
    if(!t)continue;
    const schema=key==='python_propose'?t.inputSchema.anyOf?.[0]??t.inputSchema:{type:'object',...t.inputSchema};
    const help={list_files:'按项目相对路径搜索文件，最多五层目录。传空对象列出，每页最多 100 项，offset 翻页。',read_many:'按 ids 批读 1 至 8 份 TXT/MD/CSV，共不超过 128 KiB。',create_document:'新建 Word，不覆盖。传 title 和 body，或 title 和分组分析的 analysisId。',run_python:'运行隔离 Python 3.12，可用 openpyxl、xlsxwriter、png、mpmath、tabulate。可选 inputs 为 {id,name} 列表，以 /inputs/<name> 读取。可选 outputs 为文件名列表，写到 /outputs/<name>。支持 '+pythonOutputFormatLabel+' 产物。最多 8 个输入与 8 个输出，合计 12 MiB 输入、8 MiB 输出。使用文件任务时限 30 秒，纯计算 5 秒。',run_javascript:'离线 JavaScript，末尾表达式返回字符串、数值或布尔。',inspect_environment:powershellDescription,edit_files:'按 id 精确替换 TXT/MD/CSV。单文件传 id 和 changes，批量用 files 数组，最多 8 份。'};
    items.push({name,description:help[name]||t.description,inputSchema:schema});
  }
  items.push(tool('read_file','按文件 id 读取 TXT、MD、CSV、DOCX、PDF、PPTX 或 XLSX。页、幻灯片、工作表序号从 1 开始。',z.object({id,page:page.optional()}).strict()));
  const sheet=original.get('python_propose')?.inputSchema.anyOf?.[1];
  if(sheet)items.push({name:'analyze_table',description:'固定分组求和。XLSX 传 source（id、page、labelColumn、valueColumn），首行表头。CSV 传 id 和 column 数字列序号。',inputSchema:{type:'object',anyOf:[sheet,original.get('csv_stats').inputSchema]}});
  if(original.has('skill_resource'))items.push(original.get('skill_resource'));
  if(mode!=='read')items.push(...tools.filter(t=>t.name==='project_python'||t.name==='run_terminal'||t.name.startsWith('mcp_')&&t.name!=='mcp_result'));
  items.push(tool('task_status','按 id 查状态及输出，空对象列出活动任务。queued 已批准排队中。取消本连接终端传 id 和 cancel:true。',z.union([z.object({}).strict(),status.extend({cancel:z.boolean().optional()})])));
  return items;
}

export function policy(root,mode,tools){
  if(!boundedMode(mode)||!root||!fs.lstatSync(root).isDirectory())throw Error('Mode or project');
  const real=fs.realpathSync(root);
  const known=new Set(tools.map(t=>t.name));
  // Counters live for one project connection, never supplied by callers.
  const quota={read:0,compute:0,create:0,edit:0};
  function check(){
    if(!fs.lstatSync(root).isDirectory()||fs.realpathSync(root)!==real)throw Error('Project changed');
  }
  function plan(input,raw){
    check();
    if(typeof input!=='string'||!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('Invalid');
    if(input==='task_status'){
      if(!Object.keys(raw).length)return {tasks:true};
      const task=status.extend({cancel:z.boolean().optional()}).parse(raw);
      return {status:task.id,cancel:task.cancel};
    }
    if(known.has(input)&&results.has(input))return {status:status.parse(raw).id};
    let name=Object.hasOwn(aliases,input)?aliases[input]:input,args=raw;
    if(input==='analyze_table')name=raw.source?'python_propose':'csv_stats';
    if(input==='run_python'&&typeof raw.code!=='string')throw Error('Invalid');
    if(input==='run_python'&&Object.hasOwn(raw,'source'))throw Error('Invalid');
    if(input!=='read_file'&&!known.has(name))throw Error('Unknown');
    if(name==='skill_resource'){
      const read=['list','read'].includes(raw.action);
      if(mode==='read'&&!read)throw Error('Read only');
      return {name,args,read,auto:read&&mode!=='ask',mode,targets:[raw.skill,raw.path],check};
    }
    if(name==='run_terminal'||name==='project_python'){
      if(mode==='read')throw Error('Read only');
      return {name,args,read:false,auto:false,mode,targets:[],check};
    }
    const read=reads.has(name)||input==='read_file';
    const fixed=name==='python_propose'&&raw.source!==undefined;
    const external=name.startsWith('mcp_');
    if(!read&&!fixed&&!external&&!['text_edit','word_draft','ps_propose','js_propose','python_propose'].includes(name))throw Error('Unknown');
    if(mode==='read'&&!(read||fixed||name==='ps_propose'))throw Error('Read only');
    const pythonInputs=name==='python_propose'&&!fixed?raw.inputs:undefined;
    if(pythonInputs!==undefined&&!Array.isArray(pythonInputs))throw Error('Invalid');
    const ids=pythonInputs?pythonInputs.map(file=>file?.id):read||fixed||name==='text_edit'?
      (fixed?[raw.source.id]:name==='project_batch'?raw.ids:name==='text_edit'&&raw.files?raw.files.map(f=>f.id):raw.id?[raw.id]:[]):[];
    if(!Array.isArray(ids)||ids.length>8)throw Error('Invalid');
    const index=ids.length?entries(root,true,formats):[];
    const files=ids.map(id=>{
      const f=index.find(v=>v.id===id);
      if(!f)throw Error('Refresh');
      return f;
    });
    if(input==='read_file'){
      const data=z.object({id,page:page.optional()}).strict().parse(raw);
      const ext=path.extname(files[0].name).slice(1).toLowerCase();
      name=formats.has(ext)?ext+'_read':'inbox_read';
      args=['pdf','pptx','xlsx'].includes(ext)?{id:data.id,page:data.page??1}:{id:data.id};
      if(!known.has(name))throw Error('Disabled');
    }
    if(name==='text_edit'&&files.some(f=>path.join(real,f.name).toLowerCase().startsWith(runtime.toLowerCase())))throw Error('Protected');
    const risky=files.some(f=>sensitivePath(f.name))||
      (name==='word_draft'&&sensitivePath(String(raw.title)));
    if(mode==='read'&&risky)throw Error('Sensitive');
    const group=read?'read':name==='text_edit'?'edit':name==='word_draft'?'create':'compute';
    const units=Math.max(files.length,1);
    const limit={read:100,edit:10,create:8,compute:20}[group];
    const pythonQuota=name==='python_propose'&&!fixed&&(quota.read+files.length>100||
      Array.isArray(raw.outputs)&&quota.create+raw.outputs.length>8);
    const impact=external?'external':read||fixed||name==='ps_propose'?'inspect':group==='compute'?'compute':'modify';
    const overLimit=pythonQuota||quota[group]+units>limit;
    const auto=automatic(mode,{impact,sensitive:risky,overLimit});
    const reason=mode==='ask'?'全部提问模式':risky?'敏感资料或控制文件 · '+files.filter(f=>sensitivePath(f.name)).map(f=>f.name).join('、'):
      overLimit?'本次连接自动批准额度不足 · '+group+' '+quota[group]+'/'+limit:
      external?'第三方服务可能读写文件或联网':read?'L0 项目内只读，返回云端':'L1 项目内受限操作';
    if(auto&&mode==='smart'){
      quota[group]+=units;
      if(name==='python_propose'&&!fixed){
        quota.read+=files.length;
        if(Array.isArray(raw.outputs))quota.create+=raw.outputs.length;
      }
    }
    return {name,args,read,auto,impact,mode,reason,targets:files.map(f=>f.name),check};
  }
  return {plan,check};
}
