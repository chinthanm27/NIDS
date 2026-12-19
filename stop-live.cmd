@echo off
rem Stops NIDS: monitoring, API and web app.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0stop-live.ps1"
