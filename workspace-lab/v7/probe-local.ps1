# Windows PowerShell 5.1. Preflight only. Never calls Connect.
Add-Type -AssemblyName System.Windows.Forms
$exe=Join-Path $PSScriptRoot 'Muse-Workspace-Lab-v7.exe'
$a=[Reflection.Assembly]::LoadFrom($exe)
$result=$a.GetType('ChildView').GetMethod('Check').Invoke($null,$null)
if($result){$result}else{'Preflight OK'}
$a.GetType("ChildView").GetMethod("Report").Invoke($null,$null)
