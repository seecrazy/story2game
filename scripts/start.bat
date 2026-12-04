@echo off
setlocal
title 戏造 story2game · 启动

rem ---------- 参数与配置 ----------
rem 支持参数：nopause（结束不停留）、nobrowser（不自动打开浏览器）
set "NOPAUSE="
set "NOBROWSER="
for %%A in (%*) do (
  if /i "%%A"=="nopause" set "NOPAUSE=1"
  if /i "%%A"=="nobrowser" set "NOBROWSER=1"
)
if "%PORT%"=="" set "PORT=4173"

rem 项目根目录（本脚本位于 scripts\ 下）
for %%I in ("%~dp0..") do set "ROOT=%%~fI"

rem ---------- 已在运行则直接提示 ----------
netstat -ano | findstr /C:":%PORT% " | findstr "LISTENING" >nul 2>nul
if not errorlevel 1 (
  echo [戏造] 服务已在运行：http://127.0.0.1:%PORT%/
  echo        如需重启请运行 restart.bat
  if not defined NOPAUSE pause
  exit /b 0
)

rem ---------- 定位 Node 运行时：系统 node 优先，ZCode 内置运行时兜底 ----------
set "NODE_EXE="
where node >nul 2>nul
if not errorlevel 1 set "NODE_EXE=node"
if not defined NODE_EXE (
  if exist "D:\Program Files\ZCode\ZCode.exe" (
    set "NODE_EXE=D:\Program Files\ZCode\ZCode.exe"
  )
)
if not defined NODE_EXE (
  echo [戏造] 未找到可用的 Node 运行时：
  echo        - 系统未安装 Node.js（不在 PATH）
  echo        - 也未找到 ZCode 自带运行时（D:\Program Files\ZCode\ZCode.exe）
  echo        请安装 Node.js 18+ 后重试。
  if not defined NOPAUSE pause
  exit /b 1
)

rem ---------- 在独立窗口启动服务本体（关闭该窗口 = 停止服务） ----------
rem 运行时路径经环境变量传递（start 的带引号参数会在空格处被截断，不可用）
set "S2G_NODE=%NODE_EXE%"
echo [戏造] 正在启动（端口 %PORT%）…
start "戏造 server" /D "%ROOT%" "%~dp0server-run.bat"

rem 轮询健康接口，等服务就绪（最多 8 秒；ping 兼作 1 秒 sleep）
set /a TRIES=0
:wait
ping -n 2 127.0.0.1 >nul
set /a TRIES+=1
curl -s -m 2 http://127.0.0.1:%PORT%/api/health >nul 2>nul
if errorlevel 1 (
  if %TRIES% lss 8 goto wait
  echo [戏造] 警告：服务窗口已打开，但 %TRIES% 秒内未就绪，请查看该窗口里的报错。
  if not defined NOPAUSE pause
  exit /b 1
)

if not defined NOBROWSER start "" http://127.0.0.1:%PORT%/
echo [戏造] 已启动：http://127.0.0.1:%PORT%/
if not defined NOPAUSE pause
exit /b 0
