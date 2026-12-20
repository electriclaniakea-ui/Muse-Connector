import fs from 'node:fs';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {cherryDecision} from './cherry-client.mjs';
import {sensitivePath} from './impact.mjs';

const parser=fileURLToPath(new URL('./terminal-ast.ps1',import.meta.url));
function parse(command){
  return new Promise(resolve=>{
    const shell=path.join(process.env.SystemRoot||'','System32','WindowsPowerShell','v1.0');
    const child=execFile(path.join(shell,'powershell.exe'),
      ['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',parser],
      {windowsHide:true,timeout:7000,maxBuffer:512000,env:{...process.env,PSModulePath:path.join(shell,'Modules')}},
      (err,stdout)=>{
        if(err)return resolve(null);
        try{resolve(JSON.parse(stdout))}catch{resolve(null)}
      });
    child.stdin.on('error',()=>{});
    child.stdin.end(command,'utf8');
  });
}

const review=reason=>({level:3,reason});
const inspect=reason=>({level:0,reason});
const scoped=(reason,scope)=>({level:2,reason,scope});
const registry=/^(?:HK(?:CU|LM|CR|U|CC):|registry::|HKEY_)/i;
// Capabilities are assigned to resources and effects, never to a script or task name.
const hostResources=new Set(['process','service','hotfix','computerinfo','eventlog','winevent','netadapter','netipconfiguration','nettcpconnection','volume','disk','partition']);
const filesystem=new Set(['item','childitem','content','itemproperty','itempropertyvalue','filehash','acl','path']);
const transforms=new Set(['sort','select','measure','group','where','foreach']);
function fileEffect(args,root,cwd,noun){
  const targets=[];
  for(let i=0;i<args.length;i++){
    const arg=String(args[i]);
    if(/^-(file|directory|name|raw|force|leaf|isvalid)$/i.test(arg))continue;
    if(/^-(literalpath|path)$/i.test(arg)&&i+1<args.length){
      targets.push(String(args[++i]));
    }else if(/^-(encoding|totalcount|tail|algorithm|pathtype)$/i.test(arg)&&i+1<args.length){
      if(!/^[a-z0-9]+$/i.test(String(args[++i])))return review('参数值无法静态验证');
    }else if(arg.startsWith('-'))return review('文件参数范围未确认 · '+arg);
    else targets.push(arg);
  }
  if(targets.length>1||(!targets.length&&noun!=='childitem'))return review('文件来源不唯一或依赖管道');
  const raw=targets[0]||'.';
  if(registry.test(raw))return review('读取注册表');
  if(!root||!cwd||/^[\\/]{2}|[*?\[\]]|:/.test(raw.replace(/^[a-z]:[\\/]/i,''))||/^[\\/]{2}/.test(raw))
    return review('网络、通配符或提供程序路径需确认');
  const full=path.resolve(cwd,raw);
  try{
    const stat=fs.lstatSync(full);
    if(fs.realpathSync(full).toLowerCase()!==full.toLowerCase()||stat.isSymbolicLink()||
       stat.isFile()&&stat.nlink!==1)return review('链接或重定向路径');
    const rel=path.relative(root,full);
    const outside=rel==='..'||rel.startsWith('..'+path.sep)||path.isAbsolute(rel);
    if(sensitivePath(outside?full:rel)||/(^|[\\/])\.[^\\/]/.test(outside?full:rel))return review('敏感路径 · '+raw);
    if(outside)return stat.isFile()&&/\.(log|txt|md)$/i.test(full)?
      scoped('项目外只读 · '+full,'file:'+full.toLowerCase()):review('项目外资源 · '+full);
    if(noun==='content'&&!/\.(md|txt|csv|log)$/i.test(full))return review('原文类型超出普通文本范围');
    if(stat.isFile()&&stat.size>65536&&noun==='content')return review('原文超过 64 KiB');
    return inspect('项目内读取 · '+(rel||'.'));
  }catch{return review('无法确认文件身份 · '+raw)}
}

function classify(node,root,cwd){
  if(node.dynamic||!node.name)return review('动态调用或点源执行');
  const [verb,noun]=node.name.toLowerCase().split('-');
  if(node.name.includes('\n')||node.name.includes('\r'))return review('多行动态命令');
  const {args}=node;
  if(/^(disable|remove|set|clear)-(mpPreference|mpThreatDetection|netFirewallProfile|executionPolicy)$/i.test(node.name))
    return {level:4,reason:'变更系统安全策略，需人工处理'};
  if(/^(format|clear|initialize)-(disk|volume|partition)$|^(disable|uninstall)-windowsoptionalfeature$/i.test(node.name)||
     (/^(remove|clear)$/.test(verb)&&args.some(a=>/^[a-z]:[\\/][*]?$/i.test(String(a)))))
    return {level:4,reason:'整盘或系统组件破坏性操作，需人工处理'};
  const read=['get','test','resolve'].includes(verb);
  if(args.some(a=>registry.test(String(a))))return review(read?'读取注册表':'修改注册表');
  if(/^(remove|clear|stop|disable|uninstall|reset)$/.test(verb))return review('删除、停用或重置资源');
  if(/^(set|add|new|rename|copy|move|out|export|start|install|update|enable)$/.test(verb))
    return review('修改文件或系统状态，终端操作无自动备份');
  if(/^(invoke|enter|send|connect|import)$/.test(verb))return review('执行代码、加载模块或访问网络');
  if(!node.builtin||args.includes(null))return review('外部程序、动态参数或未知命令');
  const transform=noun==='object'&&transforms.has(verb);
  const render=verb==='format'&&['table','list','wide'].includes(noun)||verb==='convertto'&&['json','csv'].includes(noun);
  if((transform||render)&&node.pipeline&&
     args.every(a=>/^(?:[\p{L}\d_.]+|-(?:First|Last|Property|Descending|Unique|Sum|Average|Maximum|Minimum|AutoSize|Compress))$/iu.test(String(a)))&&
     (verb!=='foreach'||node.projection))return inspect('管道数据处理');
  if(!read)return review('无法确定副作用');
  if(filesystem.has(noun)){
    if(node.pipeline)return review('管道传入的文件路径需要确认');
    return fileEffect(args,root,cwd,noun);
  }
  if(verb==='get'&&['date','location','culture','uiculture','timezone'].includes(noun)&&
    args.every(a=>/^(?:-Format|[\w.]+)$/i.test(String(a))))return inspect('本地环境只读');
  if(verb==='get'&&hostResources.has(noun)&&args.every(a=>/^(?:-(?:Name|Id|DisplayName|Newest|MaxEvents)|[\w.]+)$/i.test(String(a))))
    return scoped('本机诊断只读 · '+noun,'host:'+noun);
  return review('资源范围或参数未确认');
}

export async function assessTerminal(command,root,cwd){
  const [cherry,ast]=await Promise.all([cherryDecision(command),parse(command)]);
  const findings=[];
  if(!ast||ast.errors||!ast.commands?.length)findings.push(review('语法错误、解析器不可用或没有可验证的命令'));
  for(const item of ast?.commands||[]){
    const finding=classify(item,root,cwd);
    findings.push({...finding,reason:'第 '+item.line+' 行 '+(item.name||'动态调用')+' · '+finding.reason});
  }
  const descriptions={FileRedirectionAst:'重定向写入文件',VariableExpressionAst:'变量引用',AssignmentStatementAst:'变量赋值',
    InvokeMemberExpressionAst:'调用对象方法',ScriptBlockExpressionAst:'执行脚本块',MemberExpressionAst:'访问动态成员',
    SubExpressionAst:'嵌套表达式',TypeExpressionAst:'使用系统类型',FunctionDefinitionAst:'定义函数'};
  for(const item of ast?.unknown||[])findings.push(review('第 '+item.line+' 行 · '+(descriptions[item.kind]||item.kind)+'，影响范围未确认'));
  // Explicit policy hits always apply. A parser fallback without a rule
  // can only be resolved by proving every AST operation is read-only.
  if(cherry.effect==='deny'||cherry.effect==='ask'&&cherry.rules.length){
    findings.push({level:cherry.effect==='deny'?4:3,reason:'Cherry · '+(cherry.rules.join(', ')||'策略拒绝')});
  }
  const level=Math.max(...findings.map(f=>f.level));
  const effect=level===4?'deny':level>=2?'ask':'allow';
  const reason=[...new Set(findings.sort((a,b)=>b.level-a.level).map(f=>'L'+f.level+' '+f.reason))].join('\n');
  return {effect,level,reason:reason.slice(0,4000),scopes:level===2?[...new Set(findings.map(f=>f.scope).filter(Boolean))]:[]};
}
