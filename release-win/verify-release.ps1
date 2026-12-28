$ErrorActionPreference='Stop'
Set-Location -LiteralPath $PSScriptRoot
$config=Get-Content -Raw release.json | ConvertFrom-Json
$v=$config.version
$from=$config.previous
function Invoke-VerifiedInstall([string]$file){
  $proc=Start-Process -FilePath (Resolve-Path -LiteralPath $file).Path -ArgumentList '/S','/VERIFY' -WindowStyle Hidden -Wait -PassThru
  if($proc.ExitCode){throw "Install failed $file ($($proc.ExitCode))"}
}
function Assert-Tree([string]$tree){
  $actual=node update-tree.cjs --digest $tree
  if($LASTEXITCODE -or $actual -ne $expected){throw "Tree mismatch: $tree"}
}
$expected=node update-tree.cjs --digest "stage-$v"
if($LASTEXITCODE){throw 'Cannot scan stage'}
Invoke-VerifiedInstall "Muse-Connector-Setup-$v-x64.exe"
Assert-Tree "verify-$v/bin"
node verify-workspace.cjs "verify-$v/bin/resources/app"
if($LASTEXITCODE){throw 'Workspace test failed'}
$localBaseline=($v -eq '2.2.1' -and $from -eq '2.2.0')
if($localBaseline){$from='2.1.0'}
$base="Muse-Connector-Setup-$from-x64.exe"
New-Item -ItemType Directory verify-delta | Out-Null
gh release download "v$from" --repo $env:GITHUB_REPOSITORY --pattern $base --dir verify-delta
if($LASTEXITCODE){throw 'Could not download previous release'}
$release=gh api "repos/$env:GITHUB_REPOSITORY/releases/tags/v$from" | ConvertFrom-Json
$digest=($release.assets | Where-Object name -eq $base).digest
if(!$digest -or $digest -ne ('sha256:'+(Get-FileHash "verify-delta/$base").Hash)){throw 'Previous installer digest mismatch'}
Invoke-VerifiedInstall "verify-delta/$base"
$old=if($from -eq '2.1.0'){'verify-210'}else{"verify-$from"}
Rename-Item -LiteralPath "verify-delta/$old" -NewName "verify-$v"
if($localBaseline){
  $configFile=Get-Content -Raw release.nsh
  $configFile.Replace('PREVIOUS "2.2.0"','PREVIOUS "2.1.0"') | Set-Content -Encoding utf8 release.nsh
}
node -e "require('./update-tree.cjs').plan(...process.argv.slice(1))" "verify-delta/verify-$v/bin" "stage-$v" "patch-$v"
if($LASTEXITCODE){throw 'Cannot build patch'}
& ./tools/nsis/makensis.exe /INPUTCHARSET UTF8 /V2 /DPATCH installer.nsi
if($LASTEXITCODE){throw 'NSIS failed'}
$patch="Muse-Connector-Update-$from-to-$v-x64.exe"
Copy-Item -LiteralPath $patch -Destination verify-delta
Invoke-VerifiedInstall "verify-delta/$patch"
Assert-Tree "verify-delta/verify-$v/bin"
if($localBaseline){
  $configFile | Set-Content -Encoding utf8 release.nsh
  Rename-Item -LiteralPath "patch-$v" -NewName "patch-$v-from-2.1.0"
  node baseline.cjs "stage-$v" "patch-$v"
  if($LASTEXITCODE){throw 'Local baseline failed'}
  & ./tools/nsis/makensis.exe /INPUTCHARSET UTF8 /V2 /DPATCH installer.nsi
  if($LASTEXITCODE){throw 'Local patch failed'}
}
node manifest.cjs
if($LASTEXITCODE){throw 'Manifest failed'}
