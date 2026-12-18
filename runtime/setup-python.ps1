# Installs a private interpreter and primes the wheel cache for offline project creation.
$ErrorActionPreference='Stop'
$homeDir=Join-Path $PSScriptRoot '.python-local'
New-Item -ItemType Directory -Force -Path $homeDir | Out-Null
$uv=Join-Path $homeDir 'uv.exe'
if (!(Test-Path -LiteralPath $uv)) {
  Copy-Item -LiteralPath (Get-Command uv.exe -CommandType Application -ErrorAction Stop).Source -Destination $uv
}
$env:UV_NO_CONFIG='1'
$env:UV_NO_PROGRESS='1'
$env:UV_CACHE_DIR=Join-Path $homeDir 'cache'
$env:UV_PYTHON_INSTALL_DIR=Join-Path $homeDir 'python'
& $uv python install 3.12.16 --no-registry --no-bin
if ($LASTEXITCODE) { throw 'CPython download failed' }
$baseDir=Join-Path $homeDir 'base'
$base=Join-Path $baseDir 'Scripts\python.exe'
if (!(Test-Path -LiteralPath $base)) {
  & $uv venv --no-project --managed-python --python 3.12.16 $baseDir
  if ($LASTEXITCODE) { throw 'Base environment creation failed' }
}
& $uv pip install --python $base --only-binary :all: -r (Join-Path $PSScriptRoot 'project-python.lock')
if ($LASTEXITCODE) { throw 'Initial package installation failed' }
