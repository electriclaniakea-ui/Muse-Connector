import {execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const cwd=fileURLToPath(new URL('.',import.meta.url));
export function compute(code,language='js',table=null,workspace=null){
  const python=language==='python';
  const worker=python?'python-worker.mjs':'compute-worker.mjs';
  return new Promise(resolve=>{
    const child=execFile(process.execPath,[
      '--permission','--allow-fs-read='+cwd+worker,'--allow-fs-read='+cwd+'node_modules',
      '--max-old-space-size=64',...(python?['--wasm-max-mem-pages=2048','--allow-fs-read='+cwd+'wheels']:[]),worker
    ],{cwd,env:{},windowsHide:true,timeout:workspace?30000:python?5000:3000,killSignal:'SIGKILL',maxBuffer:workspace?12*1024*1024:65536},(err,stdout)=>{
      if(err)return resolve({state:err.code==='ERR_CHILD_PROCESS_STDIO_MAXBUFFER'?'tooLarge':err.killed?'timeout':'error'});
      try{
        const r=JSON.parse(stdout);
        if(python&&r.state==='error'&&typeof r.output==='string'&&Buffer.byteLength(r.output)<=16384)return resolve({state:'error',output:r.output});
        if(['timeout','error','tooLarge','invalidResult'].includes(r.state))return resolve({state:r.state});
        if(r.state==='completed'&&typeof r.output==='string'&&Buffer.byteLength(r.output)<=8192)return resolve({state:'completed',output:r.output,artifacts:workspace?r.artifacts:undefined});
      }catch{}
      resolve({state:'error'});
    });
    child.stdin.on('error',()=>{});
    child.stdin.end(python?JSON.stringify({code,table,workspace}):code);
  });
}
