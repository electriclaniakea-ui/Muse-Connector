$ErrorActionPreference='Stop'
Set-Location -LiteralPath $PSScriptRoot
$v='2.2.3'
$exe="Muse-Connector-Setup-$v-x64.exe"
$fix="Muse-Connector-Repair-$v-x64.exe"
$app="verify-$v/bin/resources/app"
if((Get-FileHash "$app/updater.cjs").Hash -ne (Get-FileHash updater.cjs).Hash){throw 'Wrong installed updater'}
$electron=(Resolve-Path '../runtime/node_modules/electron/dist/electron.exe').Path
$env:ELECTRON_ENABLE_LOGGING='1'
& $electron (Resolve-Path probe-update.cjs).Path (Resolve-Path "$app/updater.cjs").Path | Out-Host
if($LASTEXITCODE){throw "Electron update probe failed ($LASTEXITCODE)"}
$previous=gh api "repos/$env:GITHUB_REPOSITORY/releases/tags/v$v" | ConvertFrom-Json
if($previous.immutable -or ($previous.assets.name -contains $fix)){throw 'Not the original mutable release'}
New-Item -ItemType Directory repair-base | Out-Null
gh release download "v$v" --repo $env:GITHUB_REPOSITORY --pattern $exe --dir repair-base
if($LASTEXITCODE){throw 'Cannot download original 2.2.3'}
$oldHash=(Get-FileHash "repair-base/$exe").Hash.ToLower()
if(($previous.assets | Where-Object name -eq $exe).digest -ne "sha256:$oldHash"){throw 'Old installer mismatch'}
Set-Content -Encoding ascii -NoNewline original.sha256 $oldHash
function Test-Install($file){
  $p=Start-Process -FilePath (Resolve-Path -LiteralPath $file).Path -ArgumentList '/S','/VERIFY' -WindowStyle Hidden -PassThru -Wait
  if($p.ExitCode){throw "Install failed $file"}
}
Test-Install "repair-base/$exe"
Rename-Item "patch-$v" -NewName 'patch-from-222'
node -e "require('./update-tree.cjs').plan(...process.argv.slice(1))" "repair-base/verify-$v/bin" "stage-$v" "patch-$v"
if($LASTEXITCODE){throw 'Repair plan failed'}
$installer=Get-Content -Raw installer.nsi
$installer.Replace('Muse-Connector-Update-${PREVIOUS}-to-${VERSION}-x64.exe',$fix) | Set-Content -Encoding utf8 repair.nsi
& ./tools/nsis/makensis.exe /INPUTCHARSET UTF8 /V2 /DPATCH repair.nsi
if($LASTEXITCODE -or !(Test-Path $fix)){throw 'Repair packaging failed'}
Copy-Item $fix -Destination repair-base
Test-Install "repair-base/$fix"
$expected=node update-tree.cjs --digest "stage-$v"
if($LASTEXITCODE -or !$expected){throw 'Missing stage'}
$actual=node update-tree.cjs --digest "repair-base/verify-$v/bin"
if($LASTEXITCODE -or $expected -ne $actual){throw 'Repaired files mismatch'}
$line=(Get-FileHash $fix).Hash.ToLower()+"  $fix"
Set-Content -Encoding ascii "$fix.sha256" $line
Add-Content -Encoding ascii SHA256SUMS $line
Write-Host "Original 2.2.3 repaired and verified: $line"
