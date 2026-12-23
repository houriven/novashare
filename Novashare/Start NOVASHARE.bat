@echo off
cd /d C:\Novashare
start "NOVASHARE Server" cmd /k python server.py
timeout /t 2 /nobreak >nul
start "" "http://127.0.0.1:8080/index.html"
exit