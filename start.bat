@echo off
rem Starts the local page server and opens the page in the default browser. Close this window to stop it.
cd /d "%~dp0"
start "" http://127.0.0.1:8765/
python tools\serve.py 8765
pause
