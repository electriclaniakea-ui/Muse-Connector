[CmdletBinding()]
param([switch]$CheckOnly,[switch]$SkipPython,[switch]$NoLaunch)
$ErrorActionPreference='Stop'
Set-Location -LiteralPath $PSScriptRoot
function Confirm-Step([string]$Text) {
    return (Read-Host "$Text [y/N]") -match '^(y|yes)$'
}
function Find-Program([string]$Name) {
    $app=Get-Command $Name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($app) {return $app.Source}
}
function Get-SetupProgram($Name,$Id,$Link) {
    $exe=Find-Program $Name
    if ($exe) {return $exe}
    Write-Host "未找到 $Name  $Link" -ForegroundColor Yellow
    if ($CheckOnly -or !(Find-Program 'winget.exe')) {return}
    if (!(Confirm-Step "用 WinGet 安装 $Id ？")) {return}
    & winget.exe install --id $Id --exact --source winget | Out-Host
    if ($LASTEXITCODE) {Write-Warning "安装未完成，请参考 $Link";return}
    $env:Path=[Environment]::GetEnvironmentVariable('Path','Machine')+';'+[Environment]::GetEnvironmentVariable('Path','User')+';'+$env:Path
    return Find-Program $Name
}
function Test-Packages($Folder) {
    if (!(Test-Path "$Folder/node_modules")) {return $false}
    & npm.cmd --prefix $Folder ls --depth=0 --include=dev *> $null
    return $LASTEXITCODE -eq 0
}
function Install-Packages($Folder) {
    if (Test-Packages $Folder) {Write-Host "$Folder 依赖已就绪";return}
    if ($CheckOnly) {throw "$Folder 依赖不完整"}
    if (Test-Path "$Folder/node_modules") {
        if (!(Confirm-Step "将按锁文件重建 $Folder/node_modules，请先关闭桌面端。继续？")) {throw '已取消重建'}
    }
    & npm.cmd --prefix $Folder ci --include=dev --no-fund --no-audit
    if ($LASTEXITCODE) {throw "$Folder 依赖安装失败，请检查网络和 npm 报错。"}
}
function Initialize-LocalKey($Directory) {
    $file=Join-Path $Directory 'token.sha256'
    if (Test-Path -LiteralPath $file) {
        if (([IO.File]::ReadAllText($file)).Trim() -notmatch '^[a-fA-F0-9]{64}$') {throw '已有摘要格式无效，未覆盖。请按 README 处理。'}
        Write-Host '保留已有口令。';return
    }
    if ($CheckOnly) {throw '尚未初始化本机口令'}
    Add-Type -AssemblyName System.Windows.Forms
    $bytes=New-Object byte[] 32
    $rng=[Security.Cryptography.RandomNumberGenerator]::Create()
    try {$rng.GetBytes($bytes)} finally {$rng.Dispose()}
    $key=[BitConverter]::ToString($bytes).Replace('-','').ToLowerInvariant()
    $sha=[Security.Cryptography.SHA256]::Create()
    try {$digest=[BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($key))).Replace('-','').ToLowerInvariant()} finally {$sha.Dispose()}
    $form=New-Object Windows.Forms.Form
    $form.Text='Muse Connector · 首次连接口令'
    $form.StartPosition='CenterScreen'
    $form.ClientSize=New-Object Drawing.Size(560,185)
    $label=New-Object Windows.Forms.Label
    $label.SetBounds(18,16,525,55)
    $label.Text="请选中下方口令并用 Ctrl+C 复制到密码管理器。关闭后不能再次查看。只在 Muse 官方凭据输入窗口使用，不要发到聊天里。"
    $box=New-Object Windows.Forms.TextBox
    $box.SetBounds(18,79,520,32)
    $box.ReadOnly=$true
    $box.Text=$key
    $button=New-Object Windows.Forms.Button
    $button.SetBounds(340,125,198,40)
    $button.Text='已保存口令，继续安装'
    $button.DialogResult='OK'
    $form.Controls.AddRange(@($label,$box,$button))
    try {if ($form.ShowDialog() -ne 'OK') {throw '已取消，口令没有写入。'}} finally {$form.Dispose()}
    [IO.Directory]::CreateDirectory($Directory) |Out-Null
    $stream=[IO.File]::Open($file,[IO.FileMode]::CreateNew)
    try {$stream.Write([Text.Encoding]::ASCII.GetBytes($digest),0,64)} finally {$stream.Dispose()}
}
function Test-PrivateNetwork {
    $ts=Get-SetupProgram 'tailscale.exe' 'Tailscale.Tailscale' 'https://tailscale.com/download/windows'
    if (!$ts) {Write-Warning '尚未安装 Tailscale。';return}
    $status=(& $ts status --json | Out-String) | ConvertFrom-Json
    if ($status.BackendState -ne 'Running' -or $status.Self.Online -eq $false) {
        Write-Warning '请在 Tailscale 客户端登录，再运行 Install.cmd。';return
    }
    $serve=& $ts serve status | Out-String
    if ($LASTEXITCODE) {throw '无法读取 Serve 状态'}
    if ($serve -notmatch 'http://127\.0\.0\.1:4097(?!\d)') {
        if ($serve.Trim() -and $serve.Trim() -notmatch '^No serve config\.?$') {
            Write-Warning '已有其他转发配置，未修改。请按 README 核对。';return
        }
        if ($CheckOnly -or !(Confirm-Step '允许通过 Tailscale Serve 将本机 4097 提供给私网中有访问权的设备？')) {
            Write-Warning '尚未配置转发。';return
        }
        & $ts serve --bg http://127.0.0.1:4097
        if ($LASTEXITCODE) {throw '未能启用 Serve'}
        $serve=& $ts serve status | Out-String
        if ($serve -notmatch 'http://127\.0\.0\.1:4097(?!\d)') {throw '未确认转发'}
    }
    Write-Host '已检测到指向 4097 的转发。请确认仅限私网，并将下方 HTTPS 根地址提供给 Muse。'
    Write-Host $serve
}
try {
    Write-Host 'Muse Connector  |  Windows x64' -ForegroundColor Cyan
    foreach ($item in 'runtime/package-lock.json','runtime/cherry-policy/package-lock.json','runtime/desktop.cjs','gateway/gateway.js','docs/MUSE-SETUP.md') {
        if (!(Test-Path -LiteralPath $item)) {throw "缺少 $item，请完整解压项目。"}
    }
    Write-Host '[1/5] Node.js'
    $node=Get-SetupProgram 'node.exe' 'OpenJS.NodeJS.LTS' 'https://nodejs.org/'
    if (!$node -or !(Find-Program 'npm.cmd')) {throw '安装 Node.js 与 npm 后重新运行。'}
    & $node -e "console.log(process.version,process.arch); if(process.arch!=='x64'||parseInt(process.versions.node)<24)process.exit(1)"
    if ($LASTEXITCODE) {throw '此向导使用 x64 Node.js 24 或更高版本，请更新后重试。'}
    Write-Host '[2/5] 桌面端与审批组件'
    Install-Packages 'runtime'
    Install-Packages 'runtime/cherry-policy'
    $electron=Join-Path $PSScriptRoot 'runtime/node_modules/electron/dist/electron.exe'
    if (!$CheckOnly -and !(Test-Path $electron)) {& $node runtime/node_modules/electron/install.js}
    if (!(Test-Path $electron)) {throw 'Electron 下载未完成，检查网络后重试。'}
    if (!$CheckOnly) {[IO.Directory]::CreateDirectory((Join-Path $PSScriptRoot 'Muse-Inbox')) | Out-Null}
    Write-Host '[3/5] 项目 Python'
    if (!$SkipPython) {
        try {
            $python='runtime/.python-local/base/Scripts/python.exe'
            $lock='runtime/project-python.lock'
            $stamp='runtime/.python-local/installed.sha256'
            $hash=(Get-FileHash $lock).Hash
            $ready=(Test-Path $python) -and (Test-Path 'runtime/.python-local/uv.exe') -and (Test-Path 'runtime/.python-local/python/cpython-3.12.16-windows-x86_64-none/python.exe')
            if ($ready) {& $python -I -c 'import ipykernel, jupyter_client, pandas, docx, pptx, openpyxl';$ready=$LASTEXITCODE -eq 0}
            if (!$CheckOnly -and (!$ready -or !(Test-Path $stamp) -or (Get-Content $stamp -Raw).Trim() -ne $hash)) {
                if (!(Test-Path 'runtime/.python-local/uv.exe') -and !(Get-SetupProgram 'uv.exe' 'astral-sh.uv' 'https://docs.astral.sh/uv/')) {throw '缺少 uv'}
                & .\runtime\setup-python.ps1
                & $python -I -c 'import ipykernel, jupyter_client, pandas, docx, pptx, openpyxl'
                if ($LASTEXITCODE) {throw 'Python 导入验证失败'}
                Set-Content $stamp $hash -Encoding ascii
                $ready=$true
            }
            if (!$ready) {throw '环境不完整'}
            Write-Host '项目 Python 已就绪'
        } catch {Write-Warning "项目 Python 暂不可用，可稍后重试。$($_.Exception.Message)"}
    }
    Write-Host '[4/5] 本机口令'
    Initialize-LocalKey (Join-Path $env:LOCALAPPDATA 'MuseConnector')
    Write-Host '[5/5] Tailscale 私网'
    try {Test-PrivateNetwork} catch {Write-Warning "未确认私网连接。$($_.Exception.Message)"}
    Write-Host '桌面端检查完成。请核对上方警告。' -ForegroundColor Green
    if (!$CheckOnly -and !$NoLaunch -and (Confirm-Step '启动 Muse Connector 并定位要发给 Muse 的文档？')) {
        Start-Process -FilePath $electron -ArgumentList 'runtime/desktop.cjs' -WorkingDirectory $PSScriptRoot
        Start-Process explorer.exe -ArgumentList ('/select,"'+(Join-Path $PSScriptRoot 'docs\MUSE-SETUP.md')+'"')
    }
    Write-Host '下一步：按 README 第 3 步选择只读测试目录，再发送 docs\MUSE-SETUP.md。'
} catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    exit 1
}

