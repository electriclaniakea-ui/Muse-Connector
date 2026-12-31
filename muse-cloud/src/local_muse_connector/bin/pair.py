"""Bind one verified device. Never accepts or reads a token."""
import argparse, json, os, re, shutil, tempfile
from pathlib import Path
import multi_device as m

def plan(host, device_id, table):
    if not m.HOST_RE.fullmatch(host) or not re.fullmatch('[0-9a-f]{32}',device_id):
        raise ValueError("invalid host or device")
    provider='custom.local-agent-gateway-'+device_id
    for item in table:
        if item['device_id']==device_id:
            if item['host']!=host: raise ValueError("host changed: verify old binding first")
            provider=item['provider']
        elif item['host']==host or item['provider']==provider:
            raise ValueError("binding conflict")
    if not m.PROVIDER_RE.fullmatch(provider): raise ValueError("invalid provider")
    return dict(device_id=device_id,name=device_id,provider=provider,host=host)

def register(d,nonce,table_path=m.DEFAULT_DEVICES,transport=m.real_transport):
    if not re.fullmatch('[0-9a-f]{32}',nonce): raise ValueError("invalid pairing request")
    code,cat=transport(d,'GET','/v1/catalog')
    if code!=200 or m.verify_catalog(d,cat) is not True or not cat.get('tools'):
        raise ValueError("check authentication, target and project tools")
    code,ws=transport(d,'GET','/v1/workspace')
    if code!=200: raise ValueError("workspace unavailable")
    m.validate_workspace(d,ws)
    if not any(row['id']==d['device_id'] for row in ws['devices']):
        raise ValueError("device not yet published")
    d=dict(d,name=cat['device']['name'])
    with m._state_lock(table_path):
        rows=m.load_devices(table_path)
        if plan(d['host'],d['device_id'],rows)['provider']!=d['provider']:
            raise ValueError("binding changed")
        rows=[x for x in rows if x['device_id']!=d['device_id']]+[d]
        m._save_state_unlocked(table_path,dict(version=1,devices=rows))
        if d not in m.load_devices(table_path):raise ValueError("read-back failed")
    return d

def materialize(d):
    base=Path.home()/'workspace'/'custom-connectors'
    base.mkdir(parents=True,exist_ok=True)
    dst=base/d['provider']
    marker=dst/'.muse-connector-device'
    if dst.is_symlink():raise ValueError('unsafe connector path')
    if dst.exists() and (not marker.exists() or marker.read_text()!=d['device_id']):
        # Never overwrite a pre-existing hand-managed connector.
        return 'existing connector retained'
    template=m.SKILL_DIR/'references'/'gateway'
    for p in sorted(template.rglob('*')):
        if not p.is_file() or p.suffix not in ('.py','.md','.yaml'):continue
        path=dst/p.relative_to(template)
        if path.is_symlink() or not path.resolve().is_relative_to(dst.resolve()): raise ValueError('unsafe path')
        path.parent.mkdir(exist_ok=True,parents=True)
        if not marker.exists():marker.write_text(d['device_id'])
        text=p.read_text('utf8').replace('custom.local-agent-gateway',d['provider']).replace('"local-agent-gateway"','"'+d['provider'][7:]+'"').replace('<your-host>.tail<your-tailnet>.ts.net',d['host']).replace('__DEVICE_ID__',d['device_id'])
        with tempfile.NamedTemporaryFile('w',dir=path.parent,encoding='utf8',delete=False) as f:f.write(text)
        os.replace(f.name,path)
    return 'connector installed'

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('action',choices=['plan','verify'])
    p.add_argument('--host',required=True)
    p.add_argument('--device-id',required=True)
    p.add_argument('--nonce',required=True)
    a=p.parse_args()
    d=plan(a.host,a.device_id,m.load_devices())
    if a.action=='plan':
        print(json.dumps(dict(provider=d['provider'][7:],auth_scheme='api_key',placement='bearer_header',api_hosts=[a.host])))
        return
    d=register(d,a.nonce)
    result=materialize(d)
    m.sync_device(d)
    req=m.build_request(d,'GET','/v1/catalog')
    req.add_header('X-Muse-Pair',a.nonce)
    with m.opener().open(req,timeout=30) as r:
        cat=json.load(r)
        if r.status!=200 or m.verify_catalog(d,cat) is not True or not cat.get('tools'):
            raise ValueError('final catalog check failed')
    print(json.dumps(dict(verified=True,connector=result,tools=len(cat['tools']))))
if __name__=='__main__': main()
