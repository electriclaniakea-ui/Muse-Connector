$ErrorActionPreference='Stop'
Set-Location -LiteralPath $PSScriptRoot
$fx=Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319'
& "$fx\csc.exe" /nologo /target:winexe /platform:x64 /out:Muse-Workspace-Lab-v7.exe /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:Microsoft.CSharp.dll /r:"$fx\WPF\UIAutomationClient.dll" /r:"$fx\WPF\UIAutomationTypes.dll" /r:"$fx\WPF\WindowsBase.dll" Desktop.cs Background.cs Lab.cs Tests.cs Light.cs TrayHost.cs DeskFit.cs LightMetrics.cs LightWindow.cs Workbench.cs SessionStats.cs ReuseTests.cs
if($LASTEXITCODE){throw 'Build failed'}
