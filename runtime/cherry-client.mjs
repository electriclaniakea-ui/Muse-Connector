import {execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const cli=fileURLToPath(new URL('./cherry-policy/cli.mjs',import.meta.url));
export function cherryDecision(command){
  return new Promise(resolve=>{
    const fail={effect:'ask',rules:['engine-unavailable']};
    const child=execFile(process.execPath,[cli],{windowsHide:true,timeout:5000,maxBuffer:65536},(error,stdout)=>{
      if(error)return resolve(fail);
      try{
        const result=JSON.parse(stdout);
        if(!['allow','ask','deny'].includes(result.effect)||!Array.isArray(result.rules))return resolve(fail);
        resolve(result);
      }catch{resolve(fail)}
    });
    child.stdin.on('error',()=>{});
    child.stdin.end(command,'utf8');
  });
}
