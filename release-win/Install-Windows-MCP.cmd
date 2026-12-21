@echo off
setlocal
echo Optional Windows-MCP 0.8.5 for the main desktop. Downloads Python and dependencies.
echo This does not grant access to projects. Exit Muse Connector Release before continuing.
choice /M "Install Windows-MCP"
if errorlevel 2 exit /b 1
set "UV_NO_CONFIG=1"
set "UV_PYTHON_INSTALL_DIR=%LOCALAPPDATA%\MuseConnectorRelease\python\python"
set "UV_CACHE_DIR=%LOCALAPPDATA%\MuseConnectorRelease\python\cache"
set "TARGET=%LOCALAPPDATA%\MuseConnectorRelease\windows-mcp"
set "UV=%~dp0resources\app\runtime\uv.exe"
"%UV%" python install 3.12.16 --no-registry --no-bin || goto failed
if not exist "%TARGET%\Scripts\python.exe" "%UV%" venv --managed-python --python 3.12.16 "%TARGET%" || goto failed
"%UV%" pip install --index-url https://pypi.org/simple --python "%TARGET%\Scripts\python.exe" --only-binary :all: windows-mcp==0.8.5 || goto failed
echo Installed. Restart Muse Connector Release, then check Settings - MCP.
pause
exit /b 0
:failed
echo Installation failed. Check the messages above.
pause
exit /b 1
