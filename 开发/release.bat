@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

echo ============================================================
echo  五子棋 - 正式发版流程
echo  前端构建 + 代理 exe 重打 + 绿色分发包 + 全量核验
echo  任一步失败即中止，防止「只同步前端、忘了打新 exe」
echo ============================================================
echo.

rem 优先用 py 启动器，回退 python；两者都不存在则中止
set "PY=py"
where py >nul 2>&1 || set "PY=python"
%PY% --version >nul 2>&1
if errorlevel 1 (
  echo [配置] 未找到 Python，请先安装 Python 3.8+ 并加入 PATH
  goto :fail
)

echo [0/7] 校验 PyInstaller（硬性：不允许跳过 exe 重打）
%PY% -c "import PyInstaller" >nul 2>&1
if errorlevel 1 (
  echo       PyInstaller 未安装，正在 pip install ...
  %PY% -m pip install pyinstaller --disable-pip-version-check
  if errorlevel 1 (
    echo       PyInstaller 安装失败，发版中止
    goto :fail
  )
) else (
  echo       PyInstaller 已就绪
)
echo.

echo [1/7] 前端语法门禁
node scripts\check_syntax.js
if errorlevel 1 goto :fail
echo.

echo [2/7] 构建单文件 index.html + index.min.html
%PY% build.py
if errorlevel 1 goto :fail
echo.

echo [3/7] 全量测试门禁（单测 + 一致性 + 代理 + 自对弈 + 文档）
node tests\run_all.js
if errorlevel 1 goto :fail
node scripts\check_docs.js
if errorlevel 1 goto :fail
echo.

echo [4/7] 完整打包：重打 gomoku_server.exe -^> 同步分发包 -^> 从空 Key 模板生成配置
%PY% scripts\make_dist.py
if errorlevel 1 goto :fail
echo.

echo [5/7] 分发包一致性核验（含 index.html / exe / 构建戳 / G2 空 Key）
%PY% scripts\make_dist.py --check
if errorlevel 1 goto :fail
node scripts\check_dist.js
if errorlevel 1 goto :fail
echo.

echo [6/7] 正式版隔离冒烟（启动器门禁 + 临时目录启动 exe + 引擎真实落子）
%PY% scripts\verify_release.py
if errorlevel 1 goto :fail
echo.

echo [7/7] 记录新 exe 指纹，供人工确认不是旧版
for %%F in ("dist\gomoku_server.exe") do echo       dist\gomoku_server.exe  %%~zF 字节  %%~tF
for %%F in ("..\正式版\gomoku_server.exe") do echo       ..\正式版\gomoku_server.exe  %%~zF 字节  %%~tF
echo.

echo [完成] 打包门禁全部通过，可以对外分发。
echo         需要含页面级 E2E 的最终发版：release_full.bat
echo         （release.bat 只做构建/打包/启动器/引擎冒烟，E2E 由 wrapper 另跑）
exit /b 0

:fail
echo.
echo [失败] 发版流程中止，请修复上方问题后重跑 release.bat
exit /b 1
