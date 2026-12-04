@echo off
setlocal
title 戏造 story2game · 停止

rem 支持参数：nopause（结束不停留）
set "NOPAUSE="
for %%A in (%*) do (
  if /i "%%A"=="nopause" set "NOPAUSE=1"
)
if "%PORT%"=="" set "PORT=4173"

rem ---------- 无监听：顺手清掉可能残留的服务窗口 ----------
netstat -ano | findstr /C:":%PORT% " | findstr "LISTENING" >nul 2>nul
if errorlevel 1 (
  taskkill /FI "WINDOWTITLE eq 戏造 server*" /T /F >nul 2>nul
  echo [戏造] 服务未在运行（端口 %PORT% 无监听）。
  if not defined NOPAUSE pause
  exit /b 0
)

rem ---------- 有监听：先关 start.bat 开出的「戏造 server」窗口（连带子进程） ----------
taskkill /FI "WINDOWTITLE eq 戏造 server*" /T /F >nul 2>nul

rem ---------- 兜底：杀掉仍占用端口的进程（例如手动 npm run dev 启动的） ----------
for /f "tokens=5" %%P in ('netstat -ano ^| findstr /C:":%PORT% " ^| findstr "LISTENING"') do (
  echo [戏造] 停止监听进程 PID %%P …
  taskkill /PID %%P /F >nul 2>nul
)

ping -n 2 127.0.0.1 >nul
netstat -ano | findstr /C:":%PORT% " | findstr "LISTENING" >nul 2>nul
if not errorlevel 1 (
  echo [戏造] 停止失败：端口 %PORT% 仍被占用（可能需要管理员权限）。
  if not defined NOPAUSE pause
  exit /b 1
)

echo [戏造] 已停止。
if not defined NOPAUSE pause
exit /b 0
