@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

echo ============================================================
echo  五子棋 - 最终发版（含页面级 E2E）
echo  release.bat 快速发版 -^> run_e2e.py 全量页面回归
echo  任一步失败即中止；E2E 使用 headless，不抢占桌面
echo ============================================================
echo.

set "PY=py"
where py >nul 2>&1 || set "PY=python"
%PY% --version >nul 2>&1
if errorlevel 1 (
  echo [配置] 未找到 Python，请先安装 Python 3.8+ 并加入 PATH
  exit /b 1
)

echo [1/2] 快速发版（构建 / 打包 / 启动器 / 引擎冒烟）
call release.bat
if errorlevel 1 goto :fail
echo.

echo [2/2] 页面级全量 E2E（23 组 243 条 + 移动端门禁，headless）
%PY% scripts\run_e2e.py
if errorlevel 1 goto :fail
echo.

echo ============================================================
echo  [完成] 最终发版通过：包已生成，页面 E2E 已通过。
echo         产物：..\正式版.zip
echo         报告：docs\TEST_REPORT_FULL_^<日期^>.md
echo ============================================================
exit /b 0

:fail
echo.
echo [失败] 最终发版中止，请修复上方问题后重跑 release_full.bat
exit /b 1
