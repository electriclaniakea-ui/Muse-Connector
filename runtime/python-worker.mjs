import {readFileSync} from 'node:fs';
import {WASI,ConsoleStdout,File,OpenFile,PreopenDirectory} from '@bjorn3/browser_wasi_shim';

import {createHash} from 'node:crypto';
import {unzipSync} from 'fflate';

function libraries(){
  const modules=Object.create(null);
  for(const [pkg,digest] of [
    ['mpmath-1.3.0','a0b2b9fe80bbcd81a6647ff13108738cfb482d481d826cc0e02f5b35e5c88d2c'],
    ['tabulate-0.9.0','024ca478df22e9340661486f85298cff5f6dcdba14f3813e8830015b9ed1948f'],
    ['openpyxl-3.1.5-py2.py3-none-any.whl','5282c12b107bffeef825f4617dc029afaf41d0ea60823bbb665ef3079dc79de2'],
    ['et_xmlfile-2.0.0','7a91720bc756843502c3b7504c77b8fe44217c85c537d85037f0f536151b2caa'],
    ['xlsxwriter-3.2.9','9a5db42bc5dff014806c58a20b9eae7322a134abb6fce3c92c181bfb275ec5b3'],
    ['pypng-0.20220715.0','4a43e969b8f5aaafb2a415536c1a8ec7e341cd6a3f957fd5b5f32a4cfeed902c']
  ]){
    const bytes=readFileSync(new URL('./wheels/'+(pkg.endsWith('.whl')?pkg:pkg+'-py3-none-any.whl'),import.meta.url));
    if(createHash('sha256').update(bytes).digest('hex')!==digest)throw Error('wheel checksum: '+pkg);
    for(const [name,data] of Object.entries(unzipSync(bytes))){
      if(name.endsWith('.py')&&!name.includes('/tests/'))modules[name]=Buffer.from(data).toString('utf8');
    }
  }
  // The WASI shim sizes argv in UTF-16 units but writes UTF-8. Keep user code
  // on stdin so non-ASCII scripts use the same byte framing as the inputs.
  return Buffer.from(JSON.stringify([modules,table,code]));
}
const bootstrap=`
import sys,json,importlib.util,tempfile
class Wheels:
    def __init__(self):
        self.src=modules
    def find_spec(self, fullname, path=None, target=None):
        base=fullname.replace('.','/')
        for key in (base+'.py',base+'/__init__.py'):
            if key in self.src:
                return importlib.util.spec_from_loader(fullname,self,origin=key,is_package=key.endswith('/__init__.py'))
    def create_module(self,spec):
        return None
    def exec_module(self,module):
        key=module.__spec__.origin
        module.__file__=key
        exec(compile(self.src[key],key,'exec'),module.__dict__)
modules,table,code=json.load(sys.stdin)
tempfile.tempdir='/tmp'
sys.meta_path.append(Wheels())
exec(compile(code,'<approved>','exec'),{'__name__':'__main__','table':table})
`;
const {code,table,workspace}=JSON.parse(readFileSync(0,'utf8'));
const wasm=readFileSync(new URL('./node_modules/@antonz/python-wasi/dist/python.wasm',import.meta.url));
let bytes=0;
const chunks=[];
class WorkspaceLimit extends Error {}

class TemporaryDirectory extends PreopenDirectory {
  path_filestat_get(flags,name){
    const result=super.path_filestat_get(flags,name);
    // The in-memory shim defaults to the Unix epoch, which ZIP cannot store.
    if(result.filestat){
      const stat=result.filestat;
      const write=stat.write_bytes.bind(stat);
      stat.write_bytes=(view,offset)=>{
        write(view,offset);
        // Shim 0.4.2 writes timestamps at unaligned offsets. WASI places
        // atime, mtime and ctime at 40, 48 and 56 in the filestat record.
        const timestamp=946684800000000000n; // 2000-01-01 UTC
        for(const field of [40,48,56])view.setBigUint64(offset+field,timestamp,true);
      };
    }
    return result;
  }
}

function limitWorkspace(wasi){
  const opened=new WeakSet();
  const open=wasi.wasiImport.path_open;
  let growth=0n;
  function check(fd,size){
    if(size<=fd.file.size)return;
    growth+=size-fd.file.size;
    if(growth>16n*1024n*1024n)throw new WorkspaceLimit('workspace storage limit');
  }
  wasi.wasiImport.path_open=(...args)=>{
    const status=open(...args);
    if(status!==0)return status;
    const descriptor=new DataView(wasi.inst.exports.memory.buffer).getUint32(args[8],true);
    const fd=wasi.fds[descriptor];
    if(!(fd instanceof OpenFile)||opened.has(fd))return status;
    opened.add(fd);
    const write=fd.fd_write.bind(fd);
    const pwrite=fd.fd_pwrite.bind(fd);
    const resize=fd.fd_filestat_set_size.bind(fd);
    const allocate=fd.fd_allocate.bind(fd);
    fd.fd_write=data=>{check(fd,fd.file_pos+BigInt(data.length));return write(data)};
    fd.fd_pwrite=(data,offset)=>{check(fd,offset+BigInt(data.length));return pwrite(data,offset)};
    fd.fd_filestat_set_size=size=>{check(fd,size);return resize(size)};
    fd.fd_allocate=(offset,length)=>{check(fd,offset+length);return allocate(offset,length)};
    return status;
  };
}

function capture(chunk){
  bytes+=chunk.byteLength;
  if(bytes>8192)throw Error('output limit');
  chunks.push(Buffer.from(chunk));
}
async function run(){
  const inputs=new PreopenDirectory('/inputs',new Map((workspace?.inputs??[]).map(({name,data})=>[
    name,new File(Buffer.from(data,'base64'),{readonly:true})
  ])));
  const outputs=new PreopenDirectory('/outputs',new Map());
  // Each invocation has its own in-memory scratch space. It is never exported.
  const temporary=new TemporaryDirectory('/tmp',new Map());
  const directories=workspace?[inputs,outputs,temporary]:[temporary];
  const wasi=new WASI(['python','-I','-S','-B','-c',bootstrap],[],[
    new OpenFile(new File(libraries(),{readonly:true})),new ConsoleStdout(capture),new ConsoleStdout(capture),...directories
  ],{debug:false});
  limitWorkspace(wasi);
  const {instance}=await WebAssembly.instantiate(wasm,{wasi_snapshot_preview1:wasi.wasiImport});
  const status=wasi.start(instance);
  const output=Buffer.concat(chunks).toString('utf8');
  if(status!==0)return {state:'error',output};
  const artifacts=[];
  let total=0;
  for(const name of workspace?.outputs??[]){
    const file=outputs.dir.contents.get(name);
    if(!(file instanceof File))return {state:'error',output:'未生成声明的文件 '+name+'\n'+output};
    total+=file.data.length;
    if(total>8*1024*1024)return {state:'tooLarge'};
    artifacts.push({name,data:Buffer.from(file.data).toString('base64')});
  }
  return {state:'completed',output,artifacts};
}
run().catch(error=>{
  process.stderr.write(String(error)+'\n');
  if(bytes>8192||error instanceof WorkspaceLimit)return {state:'tooLarge'};
  return {state:'error',output:Buffer.concat(chunks).toString('utf8')};
}).then(r=>process.stdout.write(JSON.stringify(r)));
