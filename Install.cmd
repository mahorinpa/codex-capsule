@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Install-CodexCapsule.ps1"
set "status=%errorlevel%"
pause
exit /b %status%
