@echo off
cd /d "%~dp0"
start "" "runtime\node_modules\electron\dist\electron.exe" "runtime\desktop.cjs"
