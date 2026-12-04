@echo off
setlocal
rem 跑测试：本机无独立 Node 时借用 ZCode (Electron) 运行时，有系统 Node 时优先用系统的
rem 用法：scripts\test.bat（同 npm test 的文件集）

set "NODE_EXE="
where node >nul 2>nul
if errorlevel 1 goto probe_zcode
rem 命中 node 还要验证真的能跑：Microsoft Store 的应用执行别名会造出跑不动的存根
node --version >nul 2>nul
if errorlevel 1 goto probe_zcode
set "NODE_EXE=node"
goto run

:probe_zcode
if exist "D:\Program Files\ZCode\ZCode.exe" (
  set "NODE_EXE=D:\Program Files\ZCode\ZCode.exe"
  goto run
)

echo [戏造] 未找到可用的 Node 运行时，请安装 Node.js 18+ 后重试。
exit /b 1

:run
rem ZCode(Electron) 运行时需要此变量才以 Node 模式运行；系统 node 会忽略它，无副作用
set "ELECTRON_RUN_AS_NODE=1"
"%NODE_EXE%" --test "tests/*.test.mjs"
