@echo off
chcp 65001 >nul
title Gomoku - run tests
cd /d "%~dp0"

REM --- 自动定位 Python（python 优先，缺失则用 py -3），不再硬编码 anaconda 路径 ---
set "PYTHON_EXE=python"
where python >nul 2>&1 || set "PYTHON_EXE=py -3"

node tests\run_all.js
echo.
pause
