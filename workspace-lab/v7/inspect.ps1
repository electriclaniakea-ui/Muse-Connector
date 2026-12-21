$ErrorActionPreference='Stop'
$exe=Join-Path $PSScriptRoot 'Muse-Workspace-Lab-v7.exe'
$p=Start-Process -FilePath $exe -ArgumentList '--test' -PassThru -WindowStyle Hidden
if(!$p.WaitForExit(30000)){throw 'Test timed out'}
Get-Content (Join-Path $PSScriptRoot 'test.log')
if($p.ExitCode){throw 'Self-test failed'}
