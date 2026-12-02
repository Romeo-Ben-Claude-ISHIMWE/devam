@echo off
title Deva Medical Center website
where node >nul 2>nul || (echo Node.js is not installed. Download it from https://nodejs.org (version 22 or newer). & pause & exit /b)
cd /d "%~dp0"
if not exist node_modules call npm install
echo.
echo Website:      http://localhost:3000
echo Staff portal: http://localhost:3000/admin
echo Close this window to stop the website.
echo.
start "" http://localhost:3000
node server.js
pause
