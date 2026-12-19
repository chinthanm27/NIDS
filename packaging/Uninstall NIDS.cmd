@echo off
title Uninstall NIDS
copy /y "%~dp0uninstall.ps1" "%TEMP%\nids-uninstall.ps1" >nul
cd /d "%TEMP%"
rem one line: this file is deleted while it runs
powershell -NoProfile -ExecutionPolicy Bypass -File "%TEMP%\nids-uninstall.ps1" "%~dp0." & (if not defined NS_NO_PAUSE pause) & exit
