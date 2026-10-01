@echo off
title Gomoku
cd /d "%~dp0"

REM --- 代理已在运行则直接开页面 ---
curl.exe -s -m 2 http://127.0.0.1:8766/health >nul 2>&1
if not errorlevel 1 goto open

REM --- 自动定位 Python（pyw > pythonw > python > 常见安装路径）---
set "PYW="
for /f "delims=" %%i in ('where pyw 2^>nul') do set "PYW=pyw" & goto :havepy
for /f "delims=" %%i in ('where pythonw 2^>nul') do set "PYW=%%i" & goto :havepy
for /f "delims=" %%i in ('where python 2^>nul') do set "PYW=%%i" & goto :havepy
for %%D in ("%LocalAppData%\Programs\Python" "%ProgramFiles%\Python*" "C:\Python*" "%USERPROFILE%\anaconda3" "C:\ProgramData\anaconda3") do (
  for /f "delims=" %%j in ('where /r "%%~D" pythonw.exe 2^>nul') do set "PYW=%%j" & goto :havepy
)
goto nopy

:havepy
set LLM_PORT=8766
if /i "%PYW%"=="pyw" (start "" pyw -3 gomoku_llm_server.py) else (start "" "%PYW%" gomoku_llm_server.py)

set /a _n=0
:waitllm
curl.exe -s -m 2 http://127.0.0.1:8766/health >nul 2>&1
if not errorlevel 1 goto open
set /a _n+=1
if %_n% GEQ 15 goto open
ping -n 2 127.0.0.1 >nul
goto waitllm

:open
start "" "index.html"
exit /b 0

:nopy
mshta vbscript:Execute("msgbox(""未找到 Python：请安装 Python 3.8+ 并加入 PATH，或手动运行：python gomoku_llm_server.py"",48,""Gomoku"")(window.close)")
exit /b 1
