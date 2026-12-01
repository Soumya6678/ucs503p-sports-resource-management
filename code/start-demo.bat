@echo off
REM One-click laptop demo: starts the backend (port 3000) and opens the app in Chrome.
REM Close both windows (or press Ctrl+C in them) to stop.
REM To refresh the demo data first (wipes the dev database): run   npm run db:demo

cd /d "%~dp0"

echo Starting the backend on http://localhost:3000 ...
start "SportsHub backend" cmd /k "npm run dev"

REM Give the backend a few seconds to connect to the database.
timeout /t 5 /nobreak >nul

echo Starting the app in Chrome (first start takes 1-2 minutes) ...
start "SportsHub app" cmd /k "cd mobile && flutter run -d chrome --release"

echo.
echo Both are starting in their own windows.
echo In Chrome: press F12, then Ctrl+Shift+M, and pick a phone (e.g. Pixel 7) for phone size.
echo Every demo account's password is Password@123 (list: docs\demo-accounts.md).
