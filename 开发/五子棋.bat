@echo off
title Gomoku
cd /d "%~dp0"

REM === 1. ��������������ֱ�Ӵ�ҳ�� ===
curl.exe -s -m 2 http://127.0.0.1:8766/health >nul 2>&1
if not errorlevel 1 goto open

REM === 2. �����ô���õ� gomoku_server.exe�������� Python�� ===
if exist "gomoku_server.exe" (
  start "" "gomoku_server.exe"
  goto wait
)

REM === 3. �����ʵ pythonw.exe���޿���̨���ڣ�===
set "PYW="
REM 3a. ������װ·��ֱ�� if exist�����뼶����ɿ��������� py ��������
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
REM 3b. PATH �е���ʵ pythonw��ע�⣺��Ҫ�� pyw������ py ������ת����������ת��ʧ�ܣ�
for /f "delims=" %%i in ('where pythonw 2^>nul') do (
  set "PYW=%%i"
  goto havepy
)
REM 3c. ��󶵵ף�py ����������ʽ -3��ֱ�� start�������������ű��ⱻ���ɵ���·����
where pyw >nul 2>&1
if not errorlevel 1 (
  start "" pyw -3 gomoku_llm_server.py
  goto wait
)
goto nopy

:havepy
start "" "%PYW%" gomoku_llm_server.py

:wait
REM === 4. �ȴ��������������Լ 30 �룩��ʧ�ܵ��� ===
set /a _n=0
:waitloop
curl.exe -s -m 2 http://127.0.0.1:8766/health >nul 2>&1
if not errorlevel 1 goto open
set /a _n+=1
if %_n% GEQ 15 goto fail
ping -n 2 127.0.0.1 >nul
goto waitloop

:fail
mshta vbscript:Execute("msgbox(""�������������ʧ�ܣ��˿� 8766 ����Ӧ��������ԭ��1) ɱ������������ gomoku_server.exe / pythonw��2) �˿ڱ���������ռ�ã�3) ����Ŀ¼�����������������˫�����ļ���"",48,"" ����������ʧ��"")(window.close)")
exit /b 1

:open
rem app window is opened by launcher VBS (Edge --app)
exit /b 0

:nopy
mshta vbscript:Execute("msgbox(""δ�ҵ� Python���밲װ Python 3.8+ ����ѡ Add to PATH����ȷ�� gomoku_server.exe �� gomoku Ŀ¼�С�"",48,"" ����������ʧ��"")(window.close)")
exit /b 1

