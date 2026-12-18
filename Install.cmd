@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -STA -File "%~dp0setup.ps1"
set "result=%errorlevel%"
if not "%result%"=="0" echo Setup incomplete. See the message above or README.md.
pause
exit /b %result%
