@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Uninstall-CodexCapsule.ps1"
set "status=%errorlevel%"
pause
exit /b %status%
