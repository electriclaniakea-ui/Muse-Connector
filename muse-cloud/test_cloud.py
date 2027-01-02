"""Exercise the actual zip without reading or changing a real Muse profile."""
import json, tempfile, sys, subprocess, zipfile, os, hashlib
from pathlib import Path
from unittest.mock import patch
base=Path(__file__).resolve().parent
config='release.json' if '--release' in sys.argv else 'candidate.json'
version=json.loads((base.parent/'release-win'/config).read_text())['version']
with tempfile.TemporaryDirectory() as tmp:
    home=Path(tmp)
    bundle=home/'unpacked'
    with zipfile.ZipFile(base/f'Muse-Connector-Cloud-{version}.zip') as z:
        assert not any(Path(x).name in ('devices.json','thread-routes.json','token.sha256') for x in z.namelist())
        assert json.loads(z.read('manifest.json'))['version']==version
        z.extractall(bundle)
    env=dict(os.environ,HOME=tmp,USERPROFILE=tmp)
    def install(ok=True):
        r=subprocess.run([sys.executable,'-B','install.py'],env=env,cwd=bundle,capture_output=True)
        assert (r.returncode==0)==ok,r.stderr
        if ok:return json.loads(r.stdout)
    print(install())
    root=home/'workspace'
    skill=root/'skills/custom-skills/local_muse_connector'
    sys.path.insert(0,str(skill/'bin'))
    import pair,multi_device as m
    table=skill/'references/devices.json'
    assert not m.load_devices(table)
    device='a'*32
    d=pair.plan('pc.tailtest.ts.net',device,[])
    def fetch(d,method,path):
        assert method=='GET'
        if path=='/v1/catalog':return 200,dict(device=dict(id=device,name='test',requireTarget=True),tools=[dict(name='task_status')])
        assert path=='/v1/workspace'
        return 200,dict(version=1,id=device,devices=[dict(id=device,name='test',seq=1,online=True)],projects=[])
    try:pair.register(dict(d,device_id='e'*32),'b'*32,table,fetch)
    except m.MultiDeviceError:pass
    else:raise AssertionError('mismatch accepted')
    assert not m.load_devices(table)
    for i in range(2): pair.register(d,'b'*32,table,fetch)
    assert len(m.load_devices(table))==1
    with patch.object(Path,'home',return_value=home):
        pair.materialize(d)
        pair.materialize(d)
    gateway=root/'custom-connectors'/d['provider']/'bin/gateway.py'
    code=gateway.read_text('utf8')
    assert d['provider'] in code and d['host'] in code and device in code
    compile(code,'gateway.py','exec')
    import io,contextlib
    class Proxy:
        def open(self,req,timeout):
            assert req.get_header('X-muse-device')==device
            assert req.get_header('X-muse-pair')=='b'*32
            body=io.BytesIO(json.dumps(fetch(d,'GET','/v1/catalog')[1]).encode())
            body.status=200
            return body
    args=['pair.py','verify','--host',d['host'],'--device-id',device,'--nonce','b'*32]
    with patch.object(Path,'home',return_value=home),patch.object(m,'add_surrogate_to_request',lambda *a,**kw:None),patch.object(m,'opener',return_value=Proxy()),patch.object(m,'sync_device',lambda d,sync=m.sync_device:sync(d,home/'replica',fetch)),patch.object(pair.register,'__defaults__',(table,fetch)),patch.object(sys,'argv',args):
        out=io.StringIO()
        with contextlib.redirect_stdout(out):pair.main()
        assert json.loads(out.getvalue())['verified']
    routes=root/'private/muse-connector/thread-routes.json'
    routes.parent.mkdir(parents=True,exist_ok=True)
    routes.write_bytes(b'{"receipts":{"old":1}}')
    legacy=table.with_name('connector-routes.md')
    legacy.write_bytes(b'original')
    saved={p:p.read_bytes() for p in (routes,legacy,table,gateway)}
    assert Path(install()['backup']).is_dir()
    for p,b in saved.items():assert p.read_bytes()==b
    (bundle/'local_muse_connector/SKILL.md').write_bytes(b'bad')
    install(False)
    for p,b in saved.items():assert p.read_bytes()==b
    print('fresh install, authenticated target checks (mock), upgrade, replay, preserved state and tamper detection OK')
