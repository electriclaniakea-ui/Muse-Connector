import assert from 'node:assert/strict';
import {assess} from './index.mjs';
for (const [command,effect,rule] of [
  ['Get-ChildItem -Force','allow'],
  ['ls -File | Sort-Object Length -Descending | Select-Object -First 3 Name,Length','allow'],
  ['Set-Content demo.txt test; Get-Content demo.txt','allow'],
  ['Add-Content demo.txt test; Rename-Item demo.txt other.txt','allow'],
  ['python -c "print(6*7)"','ask','inline-interpreter'],
  ['Write-Error test; exit 7','allow'],
  ['Remove-Item ./empty','ask','permanent-deletion'],
  ['Get-Content ../outside.txt','allow'],
  ['test-unknown','allow'],
  ['ls |','ask']
]){
  const result=await assess(command);
  assert.equal(result.revision,'2026-11-13.1');
  assert.equal(result.effect,effect,command);
  if(rule)assert.ok(result.rules.includes(rule));
  console.log(result.effect,result.rules.join(','),command);
}
