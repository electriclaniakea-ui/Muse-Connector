from pathlib import Path
import hashlib,json,shutil,subprocess,sys,tempfile,uuid
root=Path(__file__).resolve().parent
def install(home):
    manifest=json.loads((root/'manifest.json').read_text('utf8'))
    for name,digest in manifest['files'].items():
        f=root/name
        if f.is_symlink() or '..' in Path(name).parts or not f.resolve().is_relative_to(root) or hashlib.sha256(f.read_bytes()).hexdigest()!=digest:
            raise ValueError('invalid package: '+name)
    skill='local_muse_connector'
    base=home/'skills'/'custom-skills'
    base.mkdir(parents=True,exist_ok=True)
    dst=base/skill
    if dst.is_symlink():raise ValueError('skill must be a real directory')
    backup=home/'private'/'muse-connector'/'backups'/uuid.uuid4().hex
    with tempfile.TemporaryDirectory(dir=base) as temp:
        stage=Path(temp)/skill
        if dst.exists():
            if any(p.is_symlink() for p in dst.rglob('*')):raise ValueError('review existing symlinks')
            shutil.copytree(dst,stage)
        for name in manifest['files']:
            if not name.startswith(skill+'/'):continue
            target=Path(temp)/name
            target.parent.mkdir(parents=True,exist_ok=True)
            shutil.copyfile(root/name,target)
        table=stage/'references'/'devices.json'
        if not table.exists():table.write_text('{"version":1,"devices":[]}',encoding='utf8')
        else:
            old=json.loads(table.read_text('utf8'))
            if old.get('version')!=1 or not isinstance(old.get('devices'),list):raise ValueError('unsupported existing table')
        check=subprocess.run([sys.executable,'-I','-B',str(stage/'bin'/'multi_device.py'),'self-test'],capture_output=True,check=True,timeout=90)
        report=json.loads(check.stdout)
        if not report.get('ok'):raise ValueError('self-test failed')
        if dst.exists():
            backup.parent.mkdir(parents=True,exist_ok=True,mode=0o700)
            dst.rename(backup)
        try:stage.rename(dst)
        except Exception:
            if backup.exists():backup.rename(dst)
            raise
    return {'version':manifest['version'],'checks':len(report['checks']),'backup':str(backup) if backup.exists() else None}
if __name__=='__main__':
    if sys.version_info<(3,10):raise SystemExit('Python >= 3.10 required')
    print(json.dumps(install(Path.home()/'workspace')))
