import fs from 'node:fs';
import path from 'node:path';
import {z} from 'zod';
import {bundle} from './skill-bundle/index.mjs';
import {projectPython} from './project-python.mjs';
import {runTerminal} from './terminal.mjs';
import {assessTerminal} from './terminal-policy.mjs';

export const skillSchema=z.object({
  skill:z.string().min(1).max(160),
  action:z.enum(['list','read','copy','run']),
  path:z.string().min(1).max(512).optional(),
  args:z.array(z.string().max(512).regex(/^[^\0\r\n]*$/)).max(32).optional()
}).strict();
export const skillHelp='已启用 Skill 的资源。传 skill 名与 action。list 列目录，read 按 path 读 UTF-8 文本，copy 将模板或资源复制到 Muse-Output（不覆盖），run 执行 scripts 下 .py 或 .ps1，可传 args 字符串数组，工作目录为当前项目。';

export async function resource({skill,action,path:file,args=[]},root,project,plan,docs,kernels){
  plan.check();
  if(!root||fs.realpathSync(root)!==root||file&&file.trim()!==file)throw Error('Disabled');
  const files=bundle(root);
  if(action==='list')return files.list();
  if(!files.list().includes(file))throw Error('Disabled');
  const bytes=files.read(file);
  if(action==='copy'){
    return docs.external({name:'复制模板 · '+skill,body:file,target:'Muse-Output',
      execute:async()=>{
        plan.check();
        if(!files.read(file).equals(bytes))throw Error('Changed');
        return {state:'saved',output:{path:files.copy(file,project)}};
      }},{auto:plan.mode==='all'},'resource');
  }
  if(bytes.length>262144||bytes.includes(0))throw Error('Size');
  const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  if(action==='read')return text;
  if(!/^scripts\/.+\.(py|ps1)$/i.test(file))throw Error('Script');
  const full=path.join(root,file);
  const name=skill+' · '+file;
  const body=JSON.stringify(args)+'\n'+text;
  const verify=()=>{
    plan.check();
    if(!files.read(file).equals(bytes))throw Error('Changed');
  };
  if(/\.py$/i.test(file)){
    const code=['import sys,runpy','sys.argv='+JSON.stringify([full,...args]),
      'sys.path.insert(0,'+JSON.stringify(path.dirname(full))+')',
      'runpy.run_path(sys.argv[0],run_name="__main__")'].join('\n');
    const task=projectPython(project,{action:'run',code,persist:false,timeout_seconds:120},verify,kernels);
    return docs.external({...task,name,body},{},'terminal');
  }
  const quote=x=>"'"+x.replaceAll("'","''")+"'";
  const command='& '+[full,...args].map(quote).join(' ');
  const decision=plan.mode==='smart'?await assessTerminal(command):{};
  if(decision.effect==='deny')throw Error('Denied');
  return docs.external({name,body,target:project,note:'运行本机 Skill 脚本，可能加载其他文件。',terminal:{effect:'ask',reason:decision.reason||'Skill 脚本'},
    execute:(signal,progress)=>{
      verify();
      return runTerminal({cwd:project,command,timeout_seconds:120},signal,progress);
    }},{},'terminal');
}
