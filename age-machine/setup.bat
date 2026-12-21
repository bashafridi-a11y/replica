@echo off
REM Age Machine setup for Windows (UNTESTED - Age Machine is built for Apple Silicon Macs).
cd /d "%~dp0"
where uv >nul 2>nul || (
  echo Age Machine uses 'uv' from astral.sh to install Python.
  set /p ok=Download and install uv now? [y/N]
  if /i not "%ok%"=="y" exit /b 1
  powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"
)
if not exist .venv\Scripts\python.exe uv venv -p 3.11 .venv || exit /b 1
uv pip install --python .venv\Scripts\python.exe -r requirements.txt || exit /b 1
echo Setup done. Start Age Machine with run.bat
