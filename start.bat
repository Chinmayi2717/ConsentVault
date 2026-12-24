@echo off
cd /d "%~dp0"
if not exist venv python -m venv venv
venv\Scripts\python -m pip install -q -r requirements.txt
if errorlevel 1 (pause & exit /b)
venv\Scripts\python -m uvicorn serve:site
pause
