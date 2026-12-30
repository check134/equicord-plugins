@echo off
chcp 65001 >nul
if not exist "%~dp0update.ps1" (
  echo update.ps1 not found. Please keep update.bat and update.ps1 in the same folder.
  pause
  exit /b 1
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0update.ps1"
pause
