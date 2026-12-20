import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomBytes} from 'node:crypto';
import {pipeline} from 'node:stream/promises';
import {z} from 'zod';
import {zodToJsonSchema} from 'zod-to-json-schema';
import {entries} from './inbox.mjs';

const limit=256*1024*1024;
const list=z.object({query:z.string().max(200).optional(),offset:z.number().int().nonnegative().optional()}).strict();
const request=z.union([
  z.object({direction:z.literal('download'),id:z.string().regex(/^[a-f0-9]{16}$/)}).strict(),
  z.object({direction:z.literal('upload'),name:z.string().max(150).regex(/^[\p{L}\p{N}_ -][\p{L}\p{N}_ .()-]*\.(?:bin|zip|pdf|docx|xlsx|pptx|csv|txt|md|json|png|jpg|jpeg|wav|mp3|mp4)$/iu),
    bytes:z.number().int().min(0).max(limit),sha256:z.string().regex(/^[a-f0-9]{64}$/)}).strict()
]);
export const transferTools=[
  {name:'transfer_list',description:'列出项目中可传输的文件（最多 256 MiB），每页 50 项。',inputSchema:zodToJsonSchema(list)},
  {name:'transfer_file',description:'申请一次性文件传输。download 取回原件，upload 存入 Muse-Output。审批后使用任务 UUID 执行客户端 download 或 upload，10 分钟有效。',inputSchema:zodToJsonSchema(request)}
];

function outputDir(root){
  const dir=path.join(root,'Muse-Output');
  if(!fs.existsSync(dir))fs.mkdirSync(dir);
  if(!fs.lstatSync(dir).isDirectory()||fs.realpathSync(dir)!==dir)throw Error('unsafe output');
  return dir;
}
function openSource(root,file,range={}){
  const source=path.join(root,file.name);
  if(fs.realpathSync(source)!==source)throw Error('changed');
  const fd=fs.openSync(source,'r');
  const st=fs.fstatSync(fd);
  if(!st.isFile()||st.nlink!==1||st.ino!==file.ino||st.size!==file.bytes||st.mtimeMs!==file.modified){
    fs.closeSync(fd);
    throw Error('changed');
  }
  return fs.createReadStream(source,{fd,...range});
}

export function transfers(root,mode,docs){
  const tickets=new Map(),active=new Set();
  let closed=false;
  function check(){
    if(closed||fs.realpathSync(root)!==root||!fs.lstatSync(root).isDirectory())throw Error('closed');
  }
  function prepare(name,raw){
    check();
    if(mode==='read')throw Error('read only');
    if(name==='transfer_list'){
      const {query='',offset=0}=list.parse(raw);
      const scan=()=>entries(root,true,null,limit).filter(f=>f.name.toLowerCase().includes(query.toLowerCase()))
        .slice(offset,offset+50).map(({name,id,bytes})=>({name,id,bytes}));
      if(mode!=='ask')return scan();
      return docs.external({name,body:JSON.stringify(raw),target:root,execute:async()=>{
        check();
        return {state:'completed',output:JSON.stringify(scan())};
      }},{},'read');
    }
    const args=request.parse(raw);
    const download=args.direction==='download';
    const file=download?entries(root,true,null,limit).find(f=>f.id===args.id):args;
    if(!file||/^(con|prn|aux|nul|com\d|lpt\d)\s*\./i.test(file.name))throw Error('invalid file');
    return docs.external({
      name:download?'发送完整文件到 Muse 云端':'接收 Muse 文件至 Muse-Output',
      target:root,body:JSON.stringify({...args,name:file.name,bytes:file.bytes},null,2),
      execute:async()=>{
        check();
        let sha256=args.sha256;
        if(download){
          const hash=createHash('sha256');
          for await(const chunk of openSource(root,file)){check();hash.update(chunk)}
          sha256=hash.digest('hex');
        }
        check();
        const url='/v1/transfer/'+randomBytes(16).toString('hex');
        const ticket={direction:args.direction,path:url,bytes:file.bytes,sha256};
        const item={ticket,file,offset:0};
        tickets.set(url,item);
        renew(item);
        return {state:'completed',output:JSON.stringify(ticket)};
      }
    },{},'transfer');
  }
  async function discard(item){
    tickets.delete(item.ticket.path);
    clearTimeout(item.timer);
    if(item.tmp){
      const tmp=item.tmp;
      item.tmp=null;
      try{
        const st=fs.lstatSync(tmp);
        if(st.isFile()&&st.ino===item.ino&&fs.realpathSync(tmp)===tmp)await fs.promises.unlink(tmp);
      }catch(error){
        if(error.code!=='ENOENT')console.warn('Transfer temporary file cleanup failed');
      }
    }
  }
  function renew(item){
    clearTimeout(item.timer);
    item.timer=setTimeout(()=>void discard(item),600000);
    item.timer.unref();
  }
  async function serve(req,res){
    const item=tickets.get(req.url);
    if(!item)return false;
    const {ticket,file}=item;
    const download=ticket.direction==='download';
    if(closed||item.busy||req.method!==(download?'GET':'PUT'))return false;
    check();
    const segmented=req.headers['x-transfer-offset']!==undefined;
    const offset=Number(req.headers['x-transfer-offset']??0);
    const length=Number(download?(req.headers['x-transfer-length']??file.bytes):req.headers['content-length']);
    if(!Number.isSafeInteger(offset)||!Number.isSafeInteger(length)||offset<0||length<0||
       offset+length>file.bytes||(!length&&file.bytes)||(!segmented&&length!==file.bytes))return false;
    if(!download&&req.headers['x-content-sha256']!==ticket.sha256)return false;
    // Retry only the last range, for example after a lost acknowledgement.
    const retry=offset===item.lastOffset&&offset+length===item.offset;
    if(offset!==item.offset&&!retry)return false;
    item.busy=true;
    clearTimeout(item.timer);
    const end=offset+length;
    const controller=new AbortController();
    const {signal}=controller;
    const abort=()=>controller.abort();
    const timer=setTimeout(abort,600000);
    const socket=req.socket;
    const onClose=()=>{if(!res.writableFinished)abort()};
    socket.setTimeout(60000,abort);
    res.once('close',onClose);
    const job=(async()=>{
      if(download){
        const source=openSource(root,file,length?{start:offset,end:end-1}:{});
        res.writeHead(200,{'Content-Length':length,'Content-Type':'application/octet-stream','X-Content-SHA256':ticket.sha256});
        await pipeline(source,res,{signal});
        item.offset=Math.max(item.offset,end);
        return;
      }
      const dir=outputDir(root);
      const dest=path.join(dir,file.name);
      const tmp=item.tmp??path.join(dir,'.'+randomBytes(16).toString('hex')+'.part');
      const out=await fs.promises.open(tmp,item.tmp?'r+':'wx');
      item.tmp=tmp;
      let bytes=0;
      try{
        const stat=await out.stat();
        if(!stat.isFile()||stat.nlink!==1||fs.realpathSync(tmp)!==tmp||
            (item.ino!==undefined&&stat.ino!==item.ino))throw Error('changed');
        item.ino=stat.ino;
        for await(const chunk of req){
          signal.throwIfAborted();
          if(bytes+chunk.length>length)throw Error('size');
          const {bytesWritten}=await out.write(chunk,0,chunk.length,offset+bytes);
          if(bytesWritten!==chunk.length)throw Error('short write');
          bytes+=bytesWritten;
        }
        if(bytes!==length)throw Error('size');
        await out.sync();
      }finally{await out.close()}
      item.offset=Math.max(item.offset,end);
      if(end<file.bytes){
        res.writeHead(200,{'Content-Type':'application/json'});
        res.end(JSON.stringify({offset:end}));
        return;
      }
      const hash=createHash('sha256');
      for await(const chunk of fs.createReadStream(tmp,{signal}))hash.update(chunk);
      const sha256=hash.digest('hex');
      check();
      const stat=fs.lstatSync(tmp);
      if(sha256!==ticket.sha256||stat.ino!==item.ino||stat.nlink!==1||!stat.isFile()||
         stat.size!==file.bytes||outputDir(root)!==dir)throw Error('mismatch');
      fs.linkSync(tmp,dest);
      await discard(item);
      res.writeHead(200,{'Content-Type':'application/json'});
      res.end(JSON.stringify({bytes:file.bytes,sha256}));
    })();
    const running={job,abort:()=>{abort();req.destroy();res.destroy()}};
    active.add(running);
    signal.addEventListener('abort',()=>{if(!res.writableFinished)req.destroy()},{once:true});
    try{
      await job;
      item.lastOffset=offset;
      if(!segmented&&download)await discard(item);
      return true;
    }catch(error){
      if(!segmented||error.code==='EEXIST')await discard(item);
      throw error;
    }
    finally{
      item.busy=false;
      if(!closed&&tickets.has(req.url)){
        if(download&&item.offset===file.bytes){
          item.timer=setTimeout(()=>void discard(item),120000);
          item.timer.unref();
        }else renew(item);
      }
      active.delete(running);
      clearTimeout(timer);
      socket.off('timeout',abort);
      res.off('close',onClose);
    }
  }
  return {prepare,serve,async close(){
    closed=true;
    for(const task of active)task.abort();
    await Promise.allSettled([...active].map(task=>task.job));
    await Promise.all([...tickets.values()].map(discard));
  }};
}
