import {getQuickJS} from 'quickjs-emscripten';
import {readFileSync} from 'node:fs';
import {performance} from 'node:perf_hooks';

// One disposable interpreter per request. Never install host callbacks or a module loader.
async function execute(){
  const code=readFileSync(0,'utf8');
  const engine=await getQuickJS();
  const rt=engine.newRuntime();
  rt.setMemoryLimit(8*1024*1024);
  rt.setMaxStackSize(256*1024);
  const ctx=rt.newContext();
  const deadline=performance.now()+500;
  let interrupted=false;
  rt.setInterruptHandler(()=>interrupted ||= performance.now()>deadline);
  try{
    const res=ctx.evalCode(code,'calculation.js',{type:'global'});
    if(res.error){
      res.error.dispose();
      return {state:interrupted?'timeout':'error'};
    }
    const value=res.value;
    try{
      const type=ctx.typeof(value);
      if(!['number','string','boolean'].includes(type))return {state:'invalidResult'};
      const output=ctx.getString(value);
      if(Buffer.byteLength(output)>8192)return {state:'tooLarge'};
      return {state:'completed',output};
    }finally{value.dispose()}
  }finally{ctx.dispose();rt.dispose()}
}
execute().then(r=>process.stdout.write(JSON.stringify(r))).catch(()=>process.exitCode=1);
