import {StringDecoder} from 'node:string_decoder';
import { execFile, spawn } from 'node:child_process';
import { lstatSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

const maxOutput = 64 * 1024;
const inherited = /^(path|pathext|systemroot|systemdrive|windir|comspec|temp|tmp|userprofile|appdata|localappdata|programdata|programfiles(\(x86\))?|commonprogramfiles(\(x86\))?|homedrive|homepath|username|userdomain|processor_architecture|number_of_processors)$/i;
export const terminalRequest = z.object({
  command: z.string().min(1).max(16000).refine(value =>
    value.trim() && !/[\p{Cf}\p{Cs}\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u2028\u2029]/u.test(value)),
  task_token: z.string().uuid().optional(),
  cwd: z.string().min(1).max(240).default('.'),
  timeout_seconds: z.number().int().min(1).max(86400).default(120)
}).strict();
export const terminalDescription =
  '以当前 Windows 用户运行 PowerShell。cwd 为项目内相对启动目录。只读诊断返回 task_token 时，仅同一任务后续查询沿用，切勿在对话展示或跨任务复用。命令可访问项目外文件和网络。timeout_seconds 默认 120，最长 86400 秒。queued 排队中，pending 时等待本机确认，running 时用 task_status 查询，完成后读取 stdout、stderr 和 exitCode。';

export function terminalDirectory(root, requested) {
  const base = realpathSync(root);
  if (requested === '.') return base;
  const parts = requested.split(/[\\/]/);
  let dir = base;
  for (const part of parts) {
    if (!part || part === '.' || part === '..' || /[:\x00-\x1f]/.test(part) || /[ .]$/.test(part)) {
      throw Error('请选择当前项目下的相对子目录');
    }
    dir = path.join(dir, part);
    if (!lstatSync(dir).isDirectory() || realpathSync(dir).toLowerCase() !== dir.toLowerCase()) {
      throw Error('启动目录必须是项目内的普通目录');
    }
  }
  return dir;
}

function terminalWrapper(controlled) {
  return Buffer.from([
  '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
  '$ProgressPreference = "SilentlyContinue"',
  '$ErrorActionPreference = "Stop"',
  '$PSDefaultParameterValues["Get-Content:Encoding"] = "UTF8"',
  '$PSDefaultParameterValues["Set-Content:Encoding"] = "UTF8"',
  '$PSDefaultParameterValues["Add-Content:Encoding"] = "UTF8"',
  controlled ? "" : '$PSDefaultParameterValues["Write-Error:ErrorAction"] = "Continue"',
  '$text = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd()))',
  '$museHadError = $false',
  'try {',
  '  & ([ScriptBlock]::Create($text)) 2>&1 | Microsoft.PowerShell.Core\\ForEach-Object {',
  '    if ($_ -is [Management.Automation.ErrorRecord]) {',
  '      [Console]::Error.WriteLine($_.ToString())',
  '      $museHadError = $true',
  '    } else { $_ }',
  // The wrapper can exit before PowerShell's default host formats returned objects.
  // Format inside the pipeline and write the resulting lines to stdout explicitly.
  '  } | Microsoft.PowerShell.Utility\\Out-String -Stream -Width 240 | Microsoft.PowerShell.Core\\ForEach-Object {',
  '    [Console]::Out.WriteLine($_)',
  '  }',
  '  if ($LASTEXITCODE) { exit $LASTEXITCODE }',
  '  if ($museHadError) { exit 1 }',
  '  exit 0',
  '} catch {',
  '  [Console]::Error.WriteLine($_.ToString())',
  '  exit 1',
  '}'
  ].join('\n'), 'utf16le').toString('base64');
}

export const hostEnvironment=()=>Object.fromEntries(Object.entries(process.env).filter(([key]) => inherited.test(key)));

export function runTerminal({ command, cwd, timeout_seconds, systemModulesOnly }, signal,progress) {
  const system = process.env.SystemRoot;
  const exe = path.join(system, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const env = hostEnvironment();
  if (systemModulesOnly) env.PSModulePath = path.join(path.dirname(exe), 'Modules');
  return runProcess({exe,args:['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',terminalWrapper(systemModulesOnly)],cwd,env,timeout_seconds,input:Buffer.from(command,'utf8').toString('base64')},signal,progress);
}

export function runProcess({exe,args,cwd,env,timeout_seconds,input},signal,progress){
  const system=process.env.SystemRoot;
  if (signal?.aborted) return Promise.resolve({ state: 'cancelled' });
  return new Promise(resolve => {
    const child = spawn(exe, args, {
      cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe']
    });
    const decoders={stdout:new StringDecoder('utf8'),stderr:new StringDecoder('utf8')};
    const chunks = { stdout: [], stderr: [] };
    let remaining = maxOutput;
    let truncated = false;
    let stopReason;
    let settled = false;
    let stopTimer;
    let treeStopSucceeded;
    function capture(stream, bytes) {
      progress?.(stream,decoders[stream].write(bytes));
      const length = Math.min(remaining, bytes.length);
      if (length) chunks[stream].push(bytes.subarray(0, length));
      remaining -= length;
      if (length < bytes.length) truncated = true;
    }
    function finish(code, fallback = 'error') {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(stopTimer);
      signal?.removeEventListener('abort', cancel);
      child.stdout.destroy();
      child.stderr.destroy();
      resolve({
        state: stopReason || (code === 0 ? 'completed' : fallback),
        output: {
          stdout: Buffer.concat(chunks.stdout).toString('utf8'),
          stderr: Buffer.concat(chunks.stderr).toString('utf8'),
          exitCode: code, truncated, treeStopSucceeded
        }
      });
    }
    function stop(reason) {
      if (settled || stopReason) return;
      stopReason = reason;
      if (!child.pid) return finish(null);
      stopTimer = setTimeout(() => {
        if (child.exitCode === null) child.kill();
        treeStopSucceeded = false;
        finish(null);
      }, 3500);
      execFile(path.join(system, 'System32', 'taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'],
        { windowsHide: true, timeout: 3000 }, error => {
          treeStopSucceeded = !error;
          if (error && child.exitCode === null) child.kill();
          finish(child.exitCode);
        });
    }
    const cancel = () => stop('cancelled');
    const timer = setTimeout(() => stop('timeout'), timeout_seconds * 1000);
    signal?.addEventListener('abort', cancel, { once: true });
    child.stdout.on('data', bytes => capture('stdout', bytes));
    child.stderr.on('data', bytes => capture('stderr', bytes));
    child.stdin.on('error', () => {});
    child.once('error', error => {
      capture('stderr', Buffer.from(error.message));
      finish(null);
    });
    child.once('close', code => {
      if (!stopReason) finish(code);
    });
    child.stdin.end(input);
  });
}
