"""Replace only the verified original 2.2.3 release, keeping rollback assets until verified."""
import hashlib, json, os, subprocess
from pathlib import Path
repo=os.environ['GITHUB_REPOSITORY']
sha=os.environ['GITHUB_SHA']
tag='v2.2.3'
def gh(*args):
    return subprocess.check_output(['gh',*args],text=True).strip()
def api(path,method='GET',**fields):
    args=['api','repos/'+repo+'/'+path,'--method',method]
    for k,v in fields.items():args+=['-f',k+'='+v]
    return json.loads(gh(*args) or 'null')
def release():
    return api('releases/tags/'+tag)
def assets():
    return {a['name']:a for a in release()['assets']}
def rename(asset,name):
    api('releases/assets/'+str(asset['id']),'PATCH',name=name)
def delete(asset):
    api('releases/assets/'+str(asset['id']),'DELETE')
def digest(p):
    with p.open('rb') as f:return 'sha256:'+hashlib.file_digest(f,'sha256').hexdigest()
def verify(asset,p):
    if asset['digest']!=digest(p) or asset['size']!=p.stat().st_size:raise RuntimeError(p.name)
old=assets()
if release().get('immutable') or old['Muse-Connector-Setup-2.2.3-x64.exe']['digest']!='sha256:'+Path('original.sha256').read_text().strip():
    raise RuntimeError('Release changed during build')
assert api('git/ref/heads/main')['object']['sha']==sha
ref=api('git/ref/tags/'+tag)['object']
assert ref['type']=='commit' and ref['sha']=='4a56a4acb8feecaced3aeb9ca291afca68175f40'
files=sorted(Path('.').glob('Muse-Connector-*.exe*'))+[Path('Muse-Connector-Cloud.zip'),Path('SHA256SUMS'),Path('latest.json')]
changed=[p for p in files if old.get(p.name,{}).get('digest')!=digest(p)]
staged={}
backups={}
active={}
prefix='build-'+sha[:10]+'-'
try:
    for p in changed:
        q=p.with_name(prefix+p.name)
        q.hardlink_to(p)
        gh('release','upload',tag,str(q),'--repo',repo)
        staged[p]=assets()[q.name]
        verify(staged[p],p)
    for p in changed:
        if p.name in old:
            rename(old[p.name],'previous-'+prefix+p.name)
            backups[p]=old[p.name]
        rename(staged[p],p.name)
        active[p]=staged[p]
    final=assets()
    for p in files:
        verify(final[p.name],p)
        print('Verified',p.name,final[p.name]['digest'],flush=True)
    gh('release','edit',tag,'--repo',repo,'--notes-file',tag+'.md')
except Exception:
    for p in reversed(changed):
        if p in active:rename(active[p],prefix+p.name)
        if p in backups:rename(backups[p],p.name)
    for item in staged.values():delete(item)
    raise
for item in backups.values():delete(item)
api('git/refs/tags/'+tag,'PATCH',sha=sha)
assert api('git/ref/tags/'+tag)['object']['sha']==sha
print(release()['html_url'])
