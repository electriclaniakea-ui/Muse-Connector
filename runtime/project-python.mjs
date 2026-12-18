import {kernelPool} from './kernel-pool.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {z} from 'zod';
import {hostEnvironment,runProcess} from './terminal.mjs';

const home=fileURLToPath(new URL('./.python-local/',import.meta.url));
const uv=path.join(home,'uv.exe');
const base=path.join(home,'python','cpython-3.12.16-windows-x86_64-none','python.exe');
const lock=fileURLToPath(new URL('./project-python.lock',import.meta.url));
const packageName=z.string().max(128).regex(/^[A-Za-z0-9](?:[A-Za-z0-9_.-]*[A-Za-z0-9])?$/);
const requirement=z.string().max(160).regex(/^[A-Za-z0-9](?:[A-Za-z0-9_.-]*[A-Za-z0-9])?(?:==[0-9][A-Za-z0-9_.+!-]*)?$/);
export const pythonSchema=z.discriminatedUnion('action',[
  z.object({action:z.literal('list')}).strict(),
  z.object({action:z.literal('close'),session_id:z.string().uuid()}).strict(),
  z.object({action:z.literal('run'),persist:z.boolean().optional(),session_id:z.string().uuid().optional(),code:z.string().min(1).max(60000),timeout_seconds:z.number().int().min(1).max(600).default(120)}).strict(),
  z.object({action:z.literal('install'),packages:z.array(requirement).min(1).max(16)}).strict(),
  z.object({action:z.literal('remove'),packages:z.array(packageName).min(1).max(16)}).strict()
]);
export const pythonHelp='项目独立 CPython 3.12，已装 pandas、matplotlib、python-docx、python-pptx、openpyxl、Pillow 等。action=list 查看包版本，run 传 code，首次不传 session_id，后续同一任务必须传回 output.session_id 才能复用变量。一次性任务用 persist=false，执行后释放。最多保留四个会话，满时新任务自动临时执行，output.temporary=true 表示未保留变量。close 传 session_id 关闭内核。install/remove 传 packages 字符串数组。安装支持包名或包名==版本。以当前 Windows 用户权限在项目根运行，能联网，直接使用相对路径。pending 等本机批准，running 用 task_status。';
export function pythonDirectory(project){
  const key=createHash('sha256').update(fs.realpathSync(project).toLowerCase()).digest('hex').slice(0,32);
  return path.join(home,'projects',key);
}
function failed(message){
  return {state:'error',output:{exitCode:1,stdout:'',stderr:message,truncated:false}};
}
export function projectPython(project,request,check,pool){
  const dir=pythonDirectory(project);
  const interpreter=path.join(dir,'Scripts','python.exe');
  const {action,code,packages}=request;
  const name='项目 Python · '+({list:'查看环境',run:'运行代码',close:'关闭计算会话',install:'安装依赖',remove:'卸载依赖'})[action];
  const reason=action==='close'?'关闭指定的计算会话，未保存的变量将丢失。':action==='list'?'查看当前项目的依赖版本。':action==='run'?'本机代码可访问项目外文件和网络，改动直接生效。':'修改此项目的 Python 环境。第三方包可执行本机代码。';
  return {
    name,body:code??packages?.join('\n')??action,target:project,
    note:reason+(request.persist===false&&!request.session_id?' 临时执行。':'')+(request.session_id?' 会话 '+request.session_id+'。':'')+' 最长执行 '+(request.timeout_seconds??120)+' 秒。',
    terminal:{python:true,action,reason},
    async execute(signal,progress){
      check();
      if(action==='close')return pool.run(null,request,signal);
      if(!fs.existsSync(base)||!fs.existsSync(uv))return failed('项目 Python 未安装，请运行 runtime/setup-python.ps1。');
      const env={...hostEnvironment(),UV_CACHE_DIR:path.join(home,'cache'),UV_NO_CONFIG:'1',UV_NO_PROGRESS:'1',UV_PYTHON_DOWNLOADS:'never',UV_LINK_MODE:'copy'};
      const call=(args,offline=true)=>runProcess({exe:uv,args:offline?['--offline',...args]:args,cwd:home,env,timeout_seconds:120},signal);
      const ready=path.join(dir,'.muse-ready');
      const version='3.12.16-jupyter-1';
      if(!fs.existsSync(ready)||fs.readFileSync(ready,'utf8')!==version){
        fs.mkdirSync(path.dirname(dir),{recursive:true});
        if(!fs.existsSync(interpreter)){
          const setup=await call(['venv','--no-project','--python',base,dir]);
          if(setup.state!=='completed')return setup;
        }
        const install=fs.existsSync(ready)?['-c',lock,'ipykernel','jupyter-client','certifi','truststore']:['-r',lock];
        const initial=await call(['pip','install','--python',interpreter,'--only-binary',':all:',...install]);
        if(initial.state!=='completed')return initial;
        fs.writeFileSync(ready,version);
      }
      check();
      if(!fs.existsSync(interpreter))return failed('项目解释器丢失，请检查本地环境。');
      if(action==='list')return call(['pip','list','--python',interpreter,'--format','freeze']);
      if(action==='install')return call(['pip','install','--python',interpreter,'--only-binary',':all:','--default-index','https://pypi.org/simple',...packages],false);
      if(action==='remove')return call(['pip','uninstall','--python',interpreter,...packages]);
      const host=hostEnvironment();
      const pathKey=Object.keys(host).find(k=>k.toLowerCase()==='path')??'Path';
      host[pathKey]=path.dirname(interpreter)+';'+(host[pathKey]??'');
      Object.assign(host,{VIRTUAL_ENV:dir,PYTHONNOUSERSITE:'1',PYTHONIOENCODING:'utf-8',MPLBACKEND:'Agg',MPLCONFIGDIR:path.join(dir,'mpl')});
      const sessions=pool??kernelPool();
      try{return await sessions.run({project,interpreter,env:host},request,signal,progress)}
      finally{if(!pool)await sessions.reset()}
    }
  };
}
