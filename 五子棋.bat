@echo off
title Gomoku
cd /d "%~dp0gomoku"

REM === 1. 代理已在运行则直接打开页面 ===
curl.exe -s -m 2 http://127.0.0.1:8766/health >nul 2>&1
if not errorlevel 1 goto open

REM === 2. 优先用打包好的 gomoku_server.exe（不依赖 Python） ===
if exist "gomoku_server.exe" (
  start "" "gomoku_server.exe"
  goto wait
)

REM === 3. 检测真实 pythonw.exe（无控制台窗口）===
set "PYW="
REM 3a. 常见安装路径直接 if exist（毫秒级，最可靠；优先于 py 启动器）
if exist "%USERPROFILE%\anaconda3\pythonw.exe" (
  set "PYW=%USERPROFILE%\anaconda3\pythonw.exe"
  goto havepy
)
if exist "%ProgramData%\anaconda3\pythonw.exe" (
  set "PYW=%ProgramData%\anaconda3\pythonw.exe"
  goto havepy
)
if exist "%USERPROFILE%\miniconda3\pythonw.exe" (
  set "PYW=%USERPROFILE%\miniconda3\pythonw.exe"
  goto havepy
)
for /d %%D in ("%LOCALAPPDATA%\Programs\Python\Python*") do (
  if exist "%%~D\pythonw.exe" (
    set "PYW=%%~D\pythonw.exe"
    goto havepy
  )
)
for /d %%D in ("%ProgramFiles%\Python*") do (
  if exist "%%~D\pythonw.exe" (
    set "PYW=%%~D\pythonw.exe"
    goto havepy
  )
)
for /d %%D in ("C:\Python*") do (
  if exist "%%~D\pythonw.exe" (
    set "PYW=%%~D\pythonw.exe"
    goto havepy
  )
)
REM 3b. PATH 中的真实 pythonw（注意：不要用 pyw，那是 py 启动器转发器，可能转发失败）
for /f "delims=" %%i in ('where pythonw 2^>nul') do (
  set "PYW=%%i"
  goto havepy
)
REM 3c. 最后兜底：py 启动器（显式 -3；直接 start，参数不套引号避免被当成单个路径）
where pyw >nul 2>&1
if not errorlevel 1 (
  start "" pyw -3 gomoku_llm_server.py
  goto wait
)
goto nopy

:havepy
start "" "%PYW%" gomoku_llm_server.py

:wait
REM === 4. 等待代理就绪（最多约 30 秒），失败弹窗 ===
set /a _n=0
:waitloop
curl.exe -s -m 2 http://127.0.0.1:8766/health >nul 2>&1
if not errorlevel 1 goto open
set /a _n+=1
if %_n% GEQ 15 goto fail
ping -n 2 127.0.0.1 >nul
goto waitloop

:fail
mshta vbscript:Execute("msgbox(""五子棋代理启动失败（端口 8766 无响应）。可能原因：1) 杀毒软件拦截了 gomoku_server.exe / pythonw；2) 端口被其他程序占用；3) 引擎目录不完整。请检查后重新双击本文件。"",48,"" 五子棋启动失败"")(window.close)")
exit /b 1

:open
rem app window is opened by launcher VBS (Edge --app)
exit /b 0

:nopy
mshta vbscript:Execute("msgbox(""未找到 Python。请安装 Python 3.8+ 并勾选 Add to PATH，或确保 gomoku_server.exe 在 gomoku 目录中。"",48,"" 五子棋启动失败"")(window.close)")
exit /b 1

