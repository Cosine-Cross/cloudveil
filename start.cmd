@echo off
chcp 65001 >nul
title CloudVeil
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0src\launcher.ps1" -Mode Start
echo.
if errorlevel 1 pause
