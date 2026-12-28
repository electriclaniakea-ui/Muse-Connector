'use strict'
// 2.2.0 was distributed locally. Store hashes only, never binaries or user data.
const fs=require('node:fs'),path=require('node:path')
const {scan,digest,version}=require('./update-tree.cjs')
const file=path.join(__dirname,'baseline-2.2.0.json')
function groups(tree){
  const sets=new Map()
  for(const [key,h] of tree){
    const name=key.match(/^.*?\/node_modules\/(?:@[^/]+\/)?[^/]+/)?.[0]||key
    if(!sets.has(name))sets.set(name,new Map())
    sets.get(name).set(key,h)
  }
  return sets
}
function snapshot(src){
  if(version(src)!=='2.2.0')throw Error('Unexpected version')
  const old=scan(src)
  const hashes=Object.fromEntries([...groups(old)].map(([key,entries])=>[key,digest(entries)]))
  fs.writeFileSync(file,JSON.stringify({base:digest(old),hashes},null,2)+'\n')
}
function build(src,out){
  const {base,hashes}=JSON.parse(fs.readFileSync(file))
  const tree=scan(src)
  fs.mkdirSync(out)
  for(const [name,entries] of groups(tree)){
    if(hashes[name]===digest(entries))continue
    for(const key of entries.keys()){
      const dest=path.join(out,'changed',key)
      fs.mkdirSync(path.dirname(dest),{recursive:true})
      fs.copyFileSync(path.join(src,key),dest)
    }
  }
  fs.writeFileSync(path.join(out,'plan.json'),JSON.stringify({from:'2.2.0',to:version(src),base,target:digest(tree),files:[...tree.keys()]}))
}
if(process.argv[2]==='snapshot')snapshot(process.argv[3])
else build(process.argv[2],process.argv[3])
