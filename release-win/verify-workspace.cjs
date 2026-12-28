const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const app=path.resolve(process.argv[2])
const {configs}=require(path.join(app,'MCP/catalog.cjs'))
const {rpc}=require(path.join(app,'runtime/workspace-launch.cjs'))
assert.equal(require(path.join(app,'package.json')).version,require('./release.json').version)
assert.deepEqual(configs.map(c=>c.id),['background','light','rdp'])
async function verify(){
 const {discover}=await import(require('node:url').pathToFileURL(path.join(app,'runtime/mcp.mjs')))
 for(const c of configs){
  assert.equal(c.command,path.join(app,'node.exe'))
  const b=fs.readFileSync(rpc(c.id))
  assert.equal(b.toString('ascii',0,2),'MZ')
  assert.equal(b.readUInt32LE(b.readUInt32LE(60)),0x4550)
  const {tools}=await discover(c,app)
  assert.equal(tools.length,{background:5,light:4,rdp:6}[c.id])
 }
 for(const name of ['workspace-lab','gateway/logs','runtime/.python-local','MCP/windows-mcp/.venv','projects.json'])assert(!fs.existsSync(path.join(app,name)))
 console.log('PASS three packaged native programs and 15 MCP tool definitions')
}
verify().catch(e=>{console.error(e);process.exitCode=1})
