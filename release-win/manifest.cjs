'use strict'
const fs=require('node:fs')
const {version,previous}=require('./release.json')
const {hash}=require('./update-tree.cjs')
process.chdir(__dirname)
function asset(name){
  const size=fs.statSync(name).size
  if(!size)throw Error('Empty asset')
  const sha256=hash(name)
  fs.writeFileSync(name+'.sha256',sha256+'  '+name+'\n')
  return {name,size,sha256}
}
const full=asset('Muse-Connector-Setup-'+version+'-x64.exe')
const data={schema:1,version,full}
if(!process.argv.includes('--full-only')){
  const {base,from,to}=require('./patch-'+version+'/plan.json')
  if(from!==previous||to!==version)throw Error('Wrong source or target version')
  data.patch={from,base,...asset('Muse-Connector-Update-'+from+'-to-'+to+'-x64.exe')}
}
if(data.patch&&version==='2.2.1'&&fs.existsSync('patch-2.2.1-from-2.1.0/plan.json')){
  const info=require('./patch-2.2.1-from-2.1.0/plan.json')
  if(info.target!==require('./patch-2.2.1/plan.json').target||info.from!=='2.1.0')throw Error('Target mismatch')
  data.additional=[{from:info.from,base:info.base,...asset('Muse-Connector-Update-2.1.0-to-2.2.1-x64.exe')}]
}
fs.writeFileSync('latest.json',JSON.stringify(data,null,2)+'\n')
fs.writeFileSync('SHA256SUMS',[full.name,...(data.patch?[data.patch.name]:[]),...(data.additional||[]).map(a=>a.name),'Muse-Connector-Cloud-'+version+'.zip','latest.json'].map(n=>hash(n)+'  '+n+'\n').join(''))
