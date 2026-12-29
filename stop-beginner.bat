@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0stop-beginner.ps1"
set "SLIMEVR_STOP_RESULT=%ERRORLEVEL%"
if /i not "%~1"=="--no-pause" pause
exit /b %SLIMEVR_STOP_RESULT%
