@echo off
setlocal
rem 服务本体启动器：由 start.bat 在独立窗口中调用，也可手动运行。
rem 窗口关闭 = 服务停止；服务退出（崩溃/被杀）时窗口会停留显示提示。

if "%PORT%"=="" set "PORT=4173"

rem ---------- 定位 Node 运行时：优先 start.bat 传入的 S2G_NODE，其次命令行 %1，最后自行探测 ----------
set "NODE_EXE=%S2G_NODE%"
if not defined NODE_EXE set "NODE_EXE=%~1"
if defined NODE_EXE goto run

where node >nul 2>nul
if not errorlevel 1 set "NODE_EXE=node"
if defined NODE_EXE goto run

if exist "D:\Program Files\ZCode\ZCode.exe" (
  set "NODE_EXE=D:\Program Files\ZCode\ZCode.exe"
  goto run
)

echo [戏造] 未找到可用的 Node 运行时，请安装 Node.js 18+ 后重试。
pause
exit /b 1

:run
rem ZCode(Electron) 运行时需要此变量才以 Node 模式运行；系统 node 会忽略它，无副作用
set "ELECTRON_RUN_AS_NODE=1"
title 戏造 server · http://127.0.0.1:%PORT%/
"%NODE_EXE%" "%~dp0..\server.mjs"
echo.
echo [戏造] 服务已退出（被关闭或出错）。按任意键关闭本窗口。
pause >nul
