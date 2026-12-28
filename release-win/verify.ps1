$ErrorActionPreference='Stop'
Set-Location -LiteralPath $PSScriptRoot
$v=(Get-Content -Raw release.json | ConvertFrom-Json).version
if(Test-Path -LiteralPath .\verify-$v){throw '验证目录已存在，请使用空的验证目录。'}
if(Get-NetTCPConnection -LocalPort 19510 -State Listen -ErrorAction SilentlyContinue){throw "Test port in use"}
$installer=Get-Item .\Muse-Connector-Setup-$v-x64.exe
$proc=Start-Process -FilePath $installer.FullName -ArgumentList '/S','/VERIFY' -WindowStyle Hidden -Wait -PassThru
if($proc.ExitCode -ne 0){throw "Installer failed $($proc.ExitCode)"}
$root=Join-Path $PWD "verify-$v\bin"
$env:MUSE_SMOKE_PROFILE=Join-Path $PWD "verify-$v\profile"
$env:MUSE_SMOKE_PORT='19510'
$env:LOCALAPPDATA=$env:MUSE_SMOKE_PROFILE
$env:APPDATA=$env:MUSE_SMOKE_PROFILE
$env:ELECTRON_ENABLE_LOGGING='1'
foreach($f in 'runtime\setup-python.ps1'){
 $file=Join-Path $root "resources\app\$f"
 $errors=$null
 [void][System.Management.Automation.Language.Parser]::ParseFile($file,[ref]$null,[ref]$errors)
 if($errors){throw $errors[0]}
}
& "$root\resources\app\node.exe" --version
& "$root\resources\app\runtime\uv.exe" --version
$p=Start-Process -FilePath "$root\Muse Connector.exe" -ArgumentList '--smoke','--project-only','--local-mcp','--skill-sources' -WindowStyle Hidden -PassThru -Wait -RedirectStandardOutput out.log -RedirectStandardError err.log
$out=Get-Content out.log -Raw
$out
if($p.ExitCode -ne 0 -or $out -notmatch 'ready event 200' -or $out -notmatch 'PASS close stops connected worker'){
 Get-Content err.log -Tail 10
 throw 'Smoke failed'
}
if($out -notmatch 'PASS settings \+ project MCP lists' -or $out -notmatch 'PASS UI source discovery'){throw 'MCP or Skill UI failed'}
& "$root\resources\app\node.exe" .\verify-workspace.cjs "$root\resources\app"
if($LASTEXITCODE){throw 'Workspace validation failed'}
Get-FileHash $installer.FullName | Format-List

