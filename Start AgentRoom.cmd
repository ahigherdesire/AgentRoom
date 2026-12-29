@echo off
setlocal
cd /d "%~dp0"
where node.exe >nul 2>&1
if errorlevel 1 (
  echo Install Node.js 24.2 or newer, then run this launcher again.
  pause
  exit /b 1
)
if not exist "node_modules\.package-lock.json" (
  call npm.cmd install --no-fund
  if errorlevel 1 (
    echo Installation failed. Check the npm output above.
    pause
    exit /b 1
  )
)
node server.js --open
if errorlevel 1 pause
