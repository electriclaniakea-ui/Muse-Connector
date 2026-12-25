const fs=require('node:fs/promises'),path=require('node:path');
const {createHash}=require('node:crypto');
const hash=s=>createHash('sha256').update(s).digest('hex');
const skip=/^(node_modules|\.git|\.venv|venv|__pycache__|\.cache|\.aws|\.codex|\.ssh|\.agents)$/i;
const script=/\.(?:[cm]?js|py)$/i;
const slug=s=>(''+s).toLowerCase().replace(/[^a-z0-9_-]+/g,'_').replace(/^[^a-z]+/,'').slice(0,24)||'mcp';
const identity=c=>c.type==='http'?new URL(c.url).href:JSON.stringify([path.normalize(c.command).toLowerCase(),...c.args.map(a=>path.isAbsolute(a)?path.normalize(a).toLowerCase():a)]);
async function file(p){
  try{
    const stat=await fs.lstat(p);
    if(stat.isFile()&&!stat.isSymbolicLink()&&(await fs.realpath(p)).toLowerCase()===path.resolve(p).toLowerCase())return stat;
  }catch{}
}
async function scan(roots,catalog,node,onDirectory=()=>{}){
  const {parseConfig}=await import('./mcp.mjs');
  const rows=[],seen=new Set(),ids=new Set(catalog.map(s=>s.config.id));
  const saved=new Set(ids);
  const existing=new Map(catalog.map(s=>[identity(s.config),s.config.id]));
  const queue=roots.map(dir=>({dir,depth:0}));
  let remaining=4000,bytes=8*1024*1024,limited=false;
  const warn=(source,note)=>rows.push({source,note});
  async function read(p){
    const st=await file(p);
    if(!st||st.size>262144||(bytes-=st.size)<0)throw Error('limit');
    return (await fs.readFile(p,'utf8')).replace(/^\uFEFF/,'');
  }
  async function add(dir,source,name,raw,why){
    try{
      let id=slug(name),config,stamp='';
      const env=raw.env??[];
      if(!Array.isArray(env)&&(!env||typeof env!=='object'||Object.keys(env).length))throw Error();
      if(raw.url){
        if(Object.keys(raw).some(k=>!['url','type','tokenEnv','id'].includes(k))||!['http','streamable-http',undefined].includes(raw.type))throw Error();
        config=parseConfig({id,type:'http',url:raw.url,tokenEnv:raw.tokenEnv});
      }else{
        if(Object.keys(raw).some(k=>!['command','args','env','type','id'].includes(k))||!['stdio',undefined].includes(raw.type))throw Error();
        const cmd=raw.command;
        if(typeof cmd!=='string'||!Array.isArray(raw.args??[]))throw Error();
        let command=cmd;
        if(/^node(\.exe)?$/i.test(cmd))command=node;
        if(/^python3?(\.exe)?$/i.test(cmd)){
          command=path.join(dir,'.venv','Scripts','python.exe');
          if(!await file(command))command=path.join(dir,'venv','Scripts','python.exe');
          if(!await file(command))return warn(source,'未找到 .venv 或 venv 的 Python，请手动指定解释器');
        }
        const resolve=s=>s.replace(/^\$\{(?:__dirname|workspaceFolder)\}(?=[\\/]|$)/,()=>dir);
        command=resolve(command);
        if(!path.isAbsolute(command))command=path.resolve(dir,command);
        if(!/^[a-z]:[\\/]/i.test(command)||!await file(command))return warn(source,'启动程序不存在或需要手动配置，未执行下载命令');
        const args=[];
        for(const arg of raw.args??[]){
          if(typeof arg!=='string'||/[\p{C}]|--?(?:token|password|secret|api[-_]?key)|:\/\//iu.test(arg))throw Error();
          let value=resolve(arg);
          if(value.includes('$'+'{'))throw Error();
          if(script.test(value)||/^\.[\\/]/.test(value)){
            value=path.resolve(dir,value);
            if(!/^[a-z]:[\\/]/i.test(value)||!await file(value))return warn(source,'入口文件缺失或为链接，请核对路径');
          }
          args.push(value);
        }
        config=parseConfig({id,type:'stdio',command,args,env});
        for(const p of [command,...args.filter(a=>path.isAbsolute(a)&&script.test(a))]){
          const st=await file(p);
          stamp+=st.size+'-'+st.mtimeMs+';';
        }
      }
      if(/[\p{Cf}]/u.test(JSON.stringify(config)))throw Error();
      const key=identity(config);
      if(existing.has(key)){
        const owner=existing.get(key);
        if(saved.has(owner))rows.push({source,savedId:owner});
        return;
      }

      for(let n=2;ids.has(id);n++)id=slug(name).slice(0,19)+'_'+n;
      ids.add(id);config.id=id;existing.set(key,id);
      rows.push({source,config,note:why,key:hash(JSON.stringify([source,config,stamp]))});
    }catch{warn(source,'配置不兼容或含敏感参数，请使用手动配置')}
  }
  while(queue.length&&remaining>0&&rows.length<100&&seen.size<160){
    const {dir,depth,inside=false}=queue.shift();
    if(seen.has(dir.toLowerCase()))continue;
    seen.add(dir.toLowerCase());
    const children=[];
    let owned=inside;
    try{
      if(!/^[a-z]:[\\/]/i.test(dir)||(await fs.realpath(dir)).toLowerCase()!==path.resolve(dir).toLowerCase())throw Error();
      onDirectory(dir);
      const files=new Set();
      for await(const e of await fs.opendir(dir)){
        if(--remaining<0)break;
        if(e.isDirectory()&&depth<2&&!skip.test(e.name)&&(!e.name.startsWith('.')||e.name==='.vscode'))children.push(path.join(dir,e.name));
        if(e.isFile())files.add(e.name);
      }
      const name=path.basename(dir);
      const declared=files.has('package.json')||files.has('pyproject.toml');
      const environment=await file(path.join(dir,'.venv','Scripts','python.exe'))||
        await file(path.join(dir,'venv','Scripts','python.exe'));
      // Descend for independent declarations, never infer scripts inside a known project.
      owned=inside||declared||!!environment;
      let explicit=false;
      for(const f of ['.mcp.json','mcp.json','manifest.json']){
        if(!files.has(f))continue;
        const source=path.join(dir,f);
        const base=name==='.vscode'?path.dirname(dir):dir;
        try{
          const doc=JSON.parse(await read(source));
          if(f==='manifest.json'&&!doc.server?.mcp_config)continue;
          explicit=true;
          const servers=f==='manifest.json'?{[doc.name||name]:doc.server.mcp_config}:doc.mcpServers??doc.servers??(doc.id?{[doc.id]:doc}:null);
          if(!servers||typeof servers!=='object'||Array.isArray(servers))throw Error();
          for(const [id,c] of Object.entries(servers)){
            if(rows.length>=100){limited=true;break}
            await add(base,source,id,c,'配置文件 · '+id);
          }
        }catch{explicit=true;warn(source,'无法解析，请检查 JSON 或使用手动配置')}
      }
      if(explicit||name==='.vscode'){owned=true;continue}
      const entries=new Set();
      const builtin=require('../MCP/catalog.cjs').configs.find(c=>path.dirname(c.args.at(-1)).toLowerCase()===dir.toLowerCase());
      if(builtin){
        owned=true;
        await add(dir,builtin.args.at(-1),builtin.id,builtin,'内置服务');
        continue;
      }
      if(inside&&!declared&&!environment)continue;
      let nodeSdk=false,pythonSdk=false;
      const scripts=[];
      if(files.has('package.json')){
        const pkg=JSON.parse(await read(path.join(dir,'package.json')));
        nodeSdk=!!(pkg.dependencies?.['@modelcontextprotocol/sdk']||pkg.dependencies?.fastmcp);
        if(nodeSdk){
          const bins=typeof pkg.bin==='string'?[pkg.bin]:Object.values(pkg.bin||{});
          for(const s of bins.length?bins:[pkg.main||(files.has('index.js')?'index.js':null)]){
            if(typeof s==='string'&&/\.[cm]?js$/i.test(s))entries.add(path.normalize(s));
          }
        }
      }
      if(files.has('pyproject.toml')){
        const toml=await read(path.join(dir,'pyproject.toml'));
        let section='',dependencies=false;
        for(const line of toml.split(/\r?\n/)){
          const header=line.match(/^\s*\[([^\]]+)\]/);
          if(header){section=header[1].trim();dependencies=false;continue}
          if(/^\s*#/.test(line))continue;
          if(section==='project'&&/^\s*dependencies\s*=\s*\[/.test(line))dependencies=true;
          if(dependencies&&/["'](?:fastmcp|mcp)(?=["'\s[<>=~!;])/i.test(line))pythonSdk=true;
          if(/\]\s*(?:#.*)?$/.test(line))dependencies=false;
          if(section==='tool.poetry.dependencies'&&/^\s*["']?(?:fastmcp|mcp)["']?\s*=/i.test(line))pythonSdk=true;
          if(!['project.scripts','tool.poetry.scripts'].includes(section))continue;
          const m=line.match(/^\s*["']?([\w.-]+)["']?\s*=\s*["']([\w.]+):\w+["']/);
          if(m&&(pythonSdk||/mcp/i.test(m[1])||/mcp/i.test(m[2])))scripts.push(m[1]);
        }
      }
      // A root launcher takes priority over an installed console alias for the same package.
      if(!entries.size){
        const candidates=[...files].filter(f=>/^(server|serve|mcp[-_]server|index|main|app|[\w-]+[-_]mcp)\.(?:[cm]?js|py)$/i.test(f));
        for(const s of candidates.sort()){
          const py=s.endsWith('.py');
          const body=await read(path.join(dir,s));
          const starts=py?/(?:__name__\s*==\s*['"]__main__|\.run\s*\(|stdio_server\s*\()/.test(body):
            /(?:\.connect\s*\(|\.start\s*\(|\.listen\s*\(|\bserve\s*\()/.test(body);
          const evidence=/@modelcontextprotocol\/sdk|fastmcp|\bfrom\s+mcp\b|\bimport\s+mcp\b|StdioServerTransport/i.test(body);
          if(!starts||!(evidence||(py?pythonSdk||scripts.length:nodeSdk)))continue;
          if(!py&&/export\s+(?:async\s+)?function\s+serve\s*\(/.test(body)&&!/^await\s+serve\s*\(/m.test(body))continue;
          entries.add(s);
        }
      }
      if(!entries.size&&scripts.length){
        for(const id of scripts){
          const exe=path.join(dir,await file(path.join(dir,'.venv','Scripts','python.exe'))?'.venv':'venv','Scripts',id+'.exe');
          if(environment&&await file(exe))await add(dir,exe,id,{command:exe},'Python 项目声明 · '+id);
          else warn(path.join(dir,'pyproject.toml'),'未安装命令 '+id+'，请检查项目虚拟环境或手动指定入口');
        }
        continue;
      }
      if(!entries.size&&(nodeSdk||pythonSdk)){
        warn(dir,'发现 MCP 依赖，未确认可运行的服务入口，请手动核对');
        continue;
      }
      if(entries.size)owned=true;
      for(const entry of entries){
        if(rows.length>=100){limited=true;break}
        const py=/\.py$/i.test(entry);
        const source=path.resolve(dir,entry);
        if(path.relative(dir,source).startsWith('..')||path.isAbsolute(path.relative(dir,source))){warn(dir,'入口不在服务目录内');continue}
        await add(dir,source,name,{command:py?'python':'node',args:[source]},'推测入口 · '+(py?'Python':'Node.js'));
      }
      if(!entries.size)for(const s of files)if(/mcp.*\.exe$/i.test(s)||(/^.+\.exe$/i.test(s)&&files.size===1)){
        await add(dir,path.join(dir,s),name,{command:path.join(dir,s)},'推测入口 · EXE，需确认支持 stdio');break
      }
    }catch{warn(dir,'目录或元数据不可读取、过大或格式错误')}
    finally{for(const child of children.sort())queue.push({dir:child,depth:depth+1,inside:owned})}
  }
  if(queue.length||remaining<=0||bytes<0||limited)warn('扫描范围','已达到扫描上限，请选择更小的子目录');
  return rows;
}
module.exports={scan,identity};
