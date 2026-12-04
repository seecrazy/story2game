@echo off
setlocal
title 戏造 story2game · 状态

rem 支持参数：nopause（结束不停留）
set "NOPAUSE="
for %%A in (%*) do (
  if /i "%%A"=="nopause" set "NOPAUSE=1"
)
if "%PORT%"=="" set "PORT=4173"

set "PID="
for /f "tokens=5" %%P in ('netstat -ano ^| findstr /C:":%PORT% " ^| findstr "LISTENING"') do set "PID=%%P"

if not defined PID (
  echo [戏造] 状态：未运行（端口 %PORT% 无监听）
  echo        启动：双击 scripts\start.bat
  if not defined NOPAUSE pause
  exit /b 1
)

echo [戏造] 状态：运行中（PID %PID%，端口 %PORT%）
curl -s -m 3 http://127.0.0.1:%PORT%/api/health >nul 2>nul
if errorlevel 1 (
  echo [戏造] 网关健康检查：无响应 —— 端口在监听但服务可能仍在启动或已异常。
) else (
  echo [戏造] 网关健康检查：正常
  curl -s -m 3 http://127.0.0.1:%PORT%/api/health
  echo.
)
if not defined NOPAUSE pause
exit /b 0
