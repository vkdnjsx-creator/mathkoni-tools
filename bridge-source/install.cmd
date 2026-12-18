@echo off
setlocal
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%~dp0manage.ps1" -Action Install
if errorlevel 1 echo An error occurred. Review the message above.
pause
