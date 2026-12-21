@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Start-CodexCapsule.ps1" -RunCodex -Notify
