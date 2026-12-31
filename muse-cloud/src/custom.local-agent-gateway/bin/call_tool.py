import subprocess,json,tempfile,os,time
GW=os.path.join(os.path.dirname(os.path.abspath(__file__)),'gateway.py')
def call(name,args):
    with tempfile.NamedTemporaryFile('w',suffix='.json',delete=False) as f:
        json.dump(args,f); path=f.name
    try:
        r=subprocess.run(['python3',GW,'call-tool',name,'--args-file',path],capture_output=True,text=True,timeout=120)
        d=json.loads(r.stdout) if r.stdout.strip() else {}
        body=d.get('body') or {}
        if d.get('status',0)>=400:
            print('CALL ERROR',name,d,flush=True); return {'error':body}
        content=body.get('content') or []
        if content and content[0].get('type')=='text':
            try: return json.loads(content[0]['text'])
            except Exception: return {'text':content[0]['text']}
        return body
    finally: os.unlink(path)
def run(label,name,args,wait=300):
    start=time.time(); d=call(name,args)
    print('\nCASE',label,'initial',d.get('state'),'automatic',d.get('automatic'),'reason',d.get('approvalReason'),'id',d.get('id'),flush=True)
    while d.get('state') in ('pending','running') and time.time()-start<wait:
        time.sleep(5); d=call('task_status',{'id':d['id']})
    print('FINAL',label,d.get('state'),'automatic',d.get('automatic'),'reason',d.get('approvalReason'),'elapsed',round(time.time()-start,1),flush=True)
    print(d.get('output'),flush=True)
    return d
