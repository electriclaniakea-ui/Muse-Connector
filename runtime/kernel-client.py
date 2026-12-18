"""Private Jupyter client. One process and one kernel per connection-scoped session."""
import ctypes
import json
import os
import re
import subprocess
import sys
import contextlib
import asyncio
import threading
import traceback
from pathlib import Path
from ctypes import wintypes

# Closing the last job handle terminates descendants even on forced client exit.
# JOBOBJECT_EXTENDED_LIMIT_INFORMATION is 144 bytes in the bundled x64 Python.
def bind_job():
    win = ctypes.WinDLL('kernel32', use_last_error=True)
    win.CreateJobObjectW.restype = wintypes.HANDLE
    win.GetCurrentProcess.restype = wintypes.HANDLE
    win.SetInformationJobObject.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD]
    win.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
    handle = win.CreateJobObjectW(None, None)
    info = ctypes.create_string_buffer(144)
    wintypes.DWORD.from_buffer(info, 16).value = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    if not handle or not win.SetInformationJobObject(handle, 9, info, len(info)) or not win.AssignProcessToJobObject(handle, win.GetCurrentProcess()):
        raise ctypes.WinError(ctypes.get_last_error())
    return handle

def send(data):
    print(json.dumps(data, ensure_ascii=True), flush=True)

def execute(client, code, live=False):
    chunks = {'stdout': [], 'stderr': []}
    budget = 65536
    truncated = False
    def append(stream, text):
        nonlocal budget, truncated
        data = text.encode('utf-8', errors='replace')
        truncated |= len(data) > budget
        if live and budget:
            send({'stream':stream,'text':data[:budget].decode('utf-8', errors='ignore')})
        chunks[stream].append(data[:budget].decode('utf-8', errors='ignore'))
        budget = max(0, budget-len(data))
    def output(msg):
        kind, body = msg['msg_type'], msg['content']
        if kind == 'stream':
            append(body['name'], body['text'])
        elif kind in ('execute_result', 'display_data'):
            append('stdout', body['data'].get('text/plain','') + '\n')
        elif kind == 'error':
            append('stderr', re.sub(r'\x1b\[[0-9;]*m', '', '\n'.join(body['traceback'])) + '\n')
    result = client.execute_interactive(code, allow_stdin=False, output_hook=output)['content']
    ok = result['status'] == 'ok'
    if not ok and not chunks['stderr']:
        append('stderr', result.get('evalue','Kernel error'))
    return dict(stdout=''.join(chunks['stdout']), stderr=''.join(chunks['stderr']),
                exitCode=0 if ok else 1, truncated=truncated)

def main():
    job = bind_job()
    asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())
    from jupyter_client import KernelManager
    from jupyter_client.kernelspec import KernelSpec
    project, python, temp = sys.argv[1:]
    startup = """
import truststore
truststore.inject_into_ssl()
from ipykernel.kernelapp import IPKernelApp
IPKernelApp.launch_instance()
"""
    with contextlib.ExitStack() as cleanup:
        os.environ.update(IPYTHONDIR=temp, JUPYTER_CONFIG_DIR=temp, JUPYTER_RUNTIME_DIR=temp, JUPYTER_PLATFORM_DIRS='1')
        manager=KernelManager(connection_file=str(Path(temp,'kernel.json')), ip='127.0.0.1', autorestart=False)
        manager._kernel_spec=KernelSpec(argv=[python,'-I','-X','utf8','-c',startup,'-f','{connection_file}',
            '--HistoryManager.hist_file=:memory:','--IPKernelApp.matplotlib=agg'], display_name='Muse Python',language='python')
        manager.start_kernel(cwd=project,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        cleanup.callback(manager.shutdown_kernel, now=True)
        client=manager.blocking_client()
        client.start_channels()
        try:
            client.wait_for_ready(timeout=30)
            init=execute(client, """
def _muse_init():
    import matplotlib as mpl
    from matplotlib import font_manager
    installed = {font.name for font in font_manager.fontManager.ttflist}
    names = [n for n in ('Microsoft YaHei','SimHei','Noto Sans CJK SC','SimSun') if n in installed]
    mpl.rcParams['font.sans-serif'] = names + list(mpl.rcParams['font.sans-serif'])
    mpl.rcParams['axes.unicode_minus'] = False
_muse_init()
del _muse_init
""")
            if init['exitCode']:
                raise RuntimeError(init['stderr'])
            send({'ready':True})
            # EOF also closes a busy kernel if the Node worker disappears.
            from queue import Queue
            queue=Queue()
            def read():
                for line in sys.stdin:
                    queue.put(json.loads(line))
                os._exit(0)
            threading.Thread(target=read,daemon=True).start()
            while True:
                request=queue.get()
                if request.get('close'):
                    break
                send(execute(client,request['code'],live=True))
        finally:
            client.stop_channels()

if __name__=='__main__':
    try:
        main()
    except Exception:
        send({'failure':traceback.format_exc()[-3000:]})
        sys.exit(1)
