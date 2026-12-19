@echo off
rem Installs NIDS. Double-click once, then use start-live.cmd.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup.ps1"
set RESULT=%ERRORLEVEL%
if not defined NS_NO_PAUSE pause
exit /b %RESULT%
