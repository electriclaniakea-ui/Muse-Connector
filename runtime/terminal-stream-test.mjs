import assert from 'node:assert/strict';
import { runTerminal } from './terminal.mjs';

const run = (command, systemModulesOnly = false) => runTerminal({
  command, cwd: process.cwd(), timeout_seconds: 5, systemModulesOnly
});

const progress = await run("Write-Progress -Activity 'scan'; Write-Output 'ok'");
assert.equal(progress.state, 'completed');
assert.equal(progress.output.stdout.trim(), 'ok');
assert.equal(progress.output.stderr, '');

const explicit = await run("Write-Error '测试错误'; exit 7");
assert.equal(explicit.state, 'error');
assert.equal(explicit.output.exitCode, 7);
assert.equal(explicit.output.stderr.trim(), '测试错误');

const failed = await run("Write-Error 'ordinary error'");
assert.equal(failed.state, 'error');
assert.equal(failed.output.exitCode, 1);

const controlled = await run("Write-Error 'stop here'; Write-Output 'continued'", true);
assert.equal(controlled.output.exitCode, 1);
assert.equal(controlled.output.stdout, '');

const native = await run('cmd.exe /c exit 13');
assert.equal(native.output.exitCode, 13);

const location = await run('Get-Location');
assert.equal(location.state, 'completed');
assert.ok(location.output.stdout.toLowerCase().includes(process.cwd().toLowerCase()));

const projected = await run(
  '[pscustomobject]@{Name="小文件"; Length=2}, [pscustomobject]@{Name="大文件"; Length=9} ' +
  '| Sort-Object Length -Descending | Select-Object -First 1 Name,Length'
);
assert.equal(projected.state, 'completed');
assert.match(projected.output.stdout, /大文件\s+9/);
assert.doesNotMatch(projected.output.stdout, /小文件/);

const formatted = await run('Get-Location | Format-Table Path -AutoSize');
assert.equal(formatted.state, 'completed');
assert.ok(formatted.output.stdout.toLowerCase().includes(process.cwd().toLowerCase()));
console.log('PASS PowerShell object formatting, progress suppression, error text, exit codes and controlled stop');
