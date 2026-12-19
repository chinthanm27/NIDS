@echo off
title Install NIDS
if not exist "%~dp0app\start-live.ps1" (
  echo Please extract the whole ZIP first: right-click it, choose "Extract All", then open the new folder.
  pause
  exit /b 1
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1"
set RESULT=%ERRORLEVEL%
if not defined NS_NO_PAUSE if not "%RESULT%"=="0" pause
exit /b %RESULT%
