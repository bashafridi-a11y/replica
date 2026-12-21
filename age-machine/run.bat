@echo off
REM Start Age Machine on Windows (UNTESTED).
cd /d "%~dp0"
if not exist .venv\Scripts\python.exe (echo Run setup.bat first. & exit /b 1)
set HF_HUB_OFFLINE=1
set TRANSFORMERS_OFFLINE=1
set HF_DATASETS_OFFLINE=1
set HF_HUB_DISABLE_TELEMETRY=1
set DO_NOT_TRACK=1
set PYTHONPATH=backend
start "" http://127.0.0.1:8765
.venv\Scripts\python.exe -m agemachine.main
