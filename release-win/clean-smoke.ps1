# Only on a disposable Windows VM, with the candidate installer beside this script.
$ErrorActionPreference='Stop'
Set-Location -LiteralPath $PSScriptRoot
$v=(Get-Content -Raw release.json | ConvertFrom-Json).version
$exe=Get-Item .\Muse-Connector-Setup-$v-x64.exe
$program=Join-Path $env:LOCALAPPDATA 'Programs\Muse Connector Release'
$key='HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\MuseConnectorRelease'
$profile=Join-Path $env:LOCALAPPDATA 'MuseConnectorRelease'
foreach($f in $program,$key,$profile,(Join-Path $env:APPDATA 'MuseConnectorReleaseDesktop')){
 if(Test-Path -LiteralPath $f){throw 'Use a fresh disposable VM'}
}
if($env:MUSE_DISPOSABLE_VM -ne 'YES'){throw 'Requires MUSE_DISPOSABLE_VM=YES on disposable VM'}
$env:Path="$env:SystemRoot\System32;$env:SystemRoot;$env:SystemRoot\System32\WindowsPowerShell\v1.0"
function Install-Candidate {
 $proc=Start-Process -FilePath $exe.FullName -ArgumentList '/S' -PassThru -Wait -WindowStyle Hidden
 if($proc.ExitCode -ne 0 -or (Get-ItemProperty $key).DisplayVersion -ne $v){throw 'Install failed'}
 foreach($f in 'bin\Muse Connector.exe','bin\resources\app\wizard.cjs','Uninstall.exe'){
  if(!(Test-Path -LiteralPath (Join-Path $program $f))){throw $f}
 }
}
Install-Candidate
New-Item -ItemType Directory -Path $profile | Out-Null
$marker=Join-Path $profile 'fixture.txt'
Set-Content $marker 'preserve'
Install-Candidate
if((Get-Content $marker) -ne 'preserve'){throw 'Upgrade lost data'}
$proc=Start-Process -FilePath (Join-Path $program 'Uninstall.exe') -ArgumentList '/S' -PassThru -Wait -WindowStyle Hidden
if($proc.ExitCode -ne 0 -or (Test-Path $key) -or (Test-Path "$program\bin") -or (Get-Content $marker) -ne 'preserve'){throw 'Uninstall failed'}
'PASS install, reinstall and uninstall'
