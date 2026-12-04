@echo off
setlocal
title 戏造 story2game · 重启

echo [戏造] 正在重启…
call "%~dp0stop.bat" nopause
call "%~dp0start.bat" nopause nobrowser
echo [戏造] 重启完成：http://127.0.0.1:%PORT%/
pause
