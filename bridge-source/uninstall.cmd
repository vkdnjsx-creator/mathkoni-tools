@echo off
setlocal
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%LOCALAPPDATA%\MathkoniPdfBridge\manage.ps1" -Action Uninstall
if errorlevel 1 echo An error occurred. Review the message above.
pause
