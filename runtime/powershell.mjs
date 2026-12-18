import {execFile} from 'node:child_process';
import {extname,join,relative,sep} from 'node:path';
import {realpathSync,lstatSync,readdirSync} from 'node:fs';
import {z} from 'zod';

const fileQuery=z.object({
  operation:z.literal('project_files'),
  directory:z.string().min(1).max(240).optional(),
  depth:z.number().int().min(0).max(5).optional(),
  extensions:z.array(z.string().regex(/^[a-z0-9]{1,16}$/i)).max(20).optional(),
  name_contains:z.string().min(1).max(100).optional(),
  min_bytes:z.number().int().nonnegative().safe().optional(),
  sort:z.enum(['name','largest','newest']).optional(),
  offset:z.number().int().min(0).max(12000).optional(),
  limit:z.number().int().min(1).max(100).optional()
}).strict();
export const powershellRequest=z.union([
  z.object({operation:z.enum(['version','project_markers'])}).strict(),fileQuery
]);
export const powershellDescription='Windows 本机只读检查。version 查询版本；project_markers 检查项目清单；project_files 按相对子目录、递归深度、扩展名、文件名或大小筛选，按名称、大小或更新时间排序，返回文件元数据与汇总。directory 默认为项目根，depth 默认 0，offset 默认 0，limit 默认 30。';

const excluded=/^(?:[.~]|node_modules$|__pycache__$|credentials?(?:[.-]|$)|secrets?(?:[.-]|$)|tokens?(?:[.-]|$)|passwords?(?:[.-]|$)|id_(?:rsa|ed25519)(?:[.-]|$))/i;
function snapshot(root,query){
  const scope=realpathSync(root);
  const directory=query.directory??'.';
  const parts=directory==='.'?[]:directory.split(/[\\/]/);
  for(const part of parts){
    if(!part||excluded.test(part)||/[:\x00-\x1f]/.test(part)||/[. ]$/.test(part))throw Error('Invalid directory');
  }
  let start=scope;
  for(const part of parts){
    start=join(start,part);
    if(!lstatSync(start).isDirectory()||realpathSync(start)!==start)throw Error('Invalid directory');
  }
  const extensions=new Set((query.extensions??[]).map(item=>item.toLowerCase()));
  const term=query.name_contains?.toLowerCase();
  const rows=[];
  let scanned=0;
  let truncated=false;
  function visit(dir,depth){
    if(realpathSync(dir)!==dir)throw Error('Project changed');
    for(const entry of readdirSync(dir,{withFileTypes:true})){
      if(++scanned>12000){truncated=true;return}
      if(excluded.test(entry.name)||entry.isSymbolicLink())continue;
      const file=join(dir,entry.name);
      if(entry.isDirectory()&&depth>0)visit(file,depth-1);
      if(truncated)return;
      if(!entry.isFile()||term&&!entry.name.toLowerCase().includes(term))continue;
      const extension=extname(entry.name).slice(1).toLowerCase();
      if(extensions.size&&!extensions.has(extension))continue;
      const stat=lstatSync(file);
      if(!stat.isFile()||stat.nlink!==1||stat.size<(query.min_bytes??0))continue;
      rows.push({path:relative(scope,file).split(sep).join('/'),bytes:stat.size,modified:stat.mtime.toISOString()});
    }
  }
  visit(start,query.depth??0);
  return {rows,truncated,sort:query.sort??'name',offset:query.offset??0,limit:query.limit??30};
}

const scripts=Object.freeze({
  version:'$PSVersionTable.PSVersion.ToString()',
  project_markers:[
    "$found = foreach ($name in 'package.json','pyproject.toml','requirements.txt','Cargo.toml','go.mod') {",
    '  if ([System.IO.File]::Exists([System.IO.Path]::Combine($env:MUSE_ROOT, $name))) { $name }',
    '}',
    'if ($found) { $found -join "," } else { "none" }'
  ].join('\n'),
  project_files:[
    '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
    '$query = ConvertFrom-Json ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd())))',
    '$rows = @($query.rows | Where-Object { $_ -ne $null })',
    '$ordered = switch ($query.sort) {',
    "  'largest' { $rows | Sort-Object -Property @{ Expression = 'bytes'; Descending = $true },path }",
    "  'newest' { $rows | Sort-Object -Property @{ Expression = 'modified'; Descending = $true },path }",
    '  default { $rows | Sort-Object -Property path }',
    '}',
    '$page = @($ordered | Where-Object { $_ -ne $null } | Select-Object -Skip $query.offset -First $query.limit)',
    '$size = ($rows | Measure-Object -Property bytes -Sum).Sum',
    '[ordered]@{ count = $rows.Count; total_bytes = [long]$size; offset = $query.offset; scan_truncated = $query.truncated; files = $page } | ConvertTo-Json -Compress -Depth 4'
  ].join('\n')
});
export const operations=Object.keys(scripts);
export function scriptFor(operation){
  if(!Object.hasOwn(scripts,operation))throw Error('Invalid');
  return scripts[operation];
}
export function runCheck(operation,approved,root,query){
  const script=scriptFor(operation);
  if(approved!==script||process.platform!=='win32')throw Error('Invalid');
  const system=process.env.SystemRoot;
  const cwd=join(system,'System32');
  const exe=join(cwd,'WindowsPowerShell','v1.0','powershell.exe');
  const env={SystemRoot:system,windir:system,PSModulePath:join(cwd,'WindowsPowerShell','v1.0','Modules')};
  if(operation==='project_markers'){
    if(!/^[a-z]:\\/i.test(root)||!lstatSync(root).isDirectory()||realpathSync(root)!==root)throw Error('Invalid');
    env.MUSE_ROOT=root;
  }
  const input=operation==='project_files'?Buffer.from(JSON.stringify(snapshot(root,query))).toString('base64'):undefined;
  return new Promise(resolve=>{
    const child=execFile(exe,['-NoLogo','-NoProfile','-NonInteractive','-Command',script],
      {cwd,env,windowsHide:true,timeout:5000,maxBuffer:input?131072:8192},(err,stdout,stderr)=>{
        if(err||stderr.trim())return resolve({state:err?.killed?'timeout':'error'});
        const output=stdout.trim();
        if(operation==='project_files'){
          try{
            const report=JSON.parse(output);
            return resolve(Array.isArray(report.files)&&Number.isInteger(report.count)?{state:'completed',output}:{state:'error'});
          }catch{return resolve({state:'error'})}
        }
        const valid=operation==='version'?/^\d+(\.\d+){1,3}$/.test(output):
          output==='none'||output.split(',').every(n=>['package.json','pyproject.toml','requirements.txt','Cargo.toml','go.mod'].includes(n));
        resolve(valid?{state:'completed',output}:{state:'error'});
      });
    child.stdin.on('error',()=>{});
    child.stdin.end(input);
  });
}
