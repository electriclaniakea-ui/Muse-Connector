from pathlib import Path
import hashlib,json,zipfile
root=Path(__file__).resolve().parent
src=root/'src'
skill='local_muse_connector'
files={p:(src/p).read_bytes() for p in ('INSTALL.md','install.py')}
for path in ('SKILL.md','skill.yaml','bin/multi_device.py','bin/pair.py','references/manual.md'):
    files[skill+'/'+path]=(src/skill/path).read_bytes()
for path in ('CONNECTOR.md','connector.yaml','bin/gateway.py','bin/transfer.py','bin/call_tool.py'):
    files[skill+'/references/gateway/'+path]=(src/'custom.local-agent-gateway'/path).read_bytes()
for n,b in files.items():
    if n.endswith('.py'):compile(b,n,'exec')
files['manifest.json']=json.dumps(dict(version='1.0.0',protocol=1,files={k:hashlib.sha256(v).hexdigest() for k,v in files.items()}),indent=2).encode()
out=root/'Muse-Connector-Cloud.zip'
with zipfile.ZipFile(out,'w') as z:
    for k,b in sorted(files.items()):z.writestr(zipfile.ZipInfo(k),b,compress_type=zipfile.ZIP_DEFLATED)
print(out.name,len(files),hashlib.sha256(out.read_bytes()).hexdigest())
