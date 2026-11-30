@echo off
cd /d "%~dp0"
echo Khoi dong Tool Nhap Cong Chung tai http://127.0.0.1:3000 ...
start "" http://127.0.0.1:3000
node server.js
pause
