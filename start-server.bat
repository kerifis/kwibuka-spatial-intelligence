@echo off
title Kwibuka Spatial Intelligence - Local Dev Server
color 0A
cd /d "%~dp0"

echo ========================================================================
echo   KWIBUKA SPATIAL INTELLIGENCE // LOCAL DEV SERVER
echo   URL: http://localhost:5173/
echo ========================================================================
echo.

:restart
echo [%date% %time%] Starting Vite dev server...
npm run dev
echo.
echo [%date% %time%] Server stopped. Restarting in 5s (Press Ctrl+C to stop)...
timeout /t 5 /nobreak > nul
goto restart
