@echo off
rem Starts NIDS in the background and opens it in the browser. Sign in and press Run to monitor this PC.
rem Stop it with stop-live.cmd. Settings come from backend\.env; data stays on this computer.
title NIDS
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-live.ps1"
if errorlevel 1 (
  if not defined NS_NO_PAUSE pause
  exit /b 1
)
exit /b 0
