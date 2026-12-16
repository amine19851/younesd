@echo off
setlocal
cd /d "%~dp0.."

if "%SUPERPOS_API_PORT%"=="" set "SUPERPOS_API_PORT=3000"
if "%SUPERPOS_UI_PORT%"=="" set "SUPERPOS_UI_PORT=5173"

where node >nul 2>nul
if errorlevel 1 echo ERROR: Node.js not found
if errorlevel 1 if not "%NOPAUSE%"=="1" pause
if errorlevel 1 exit /b 2

if not exist "server\node_modules\better-sqlite3" echo ERROR: run npm ci first
if not exist "server\node_modules\better-sqlite3" if not "%NOPAUSE%"=="1" pause
if not exist "server\node_modules\better-sqlite3" exit /b 3

set "HEADSHA=nogit"
for /f %%i in ('git rev-parse HEAD 2^>nul') do set "HEADSHA=%%i"
set "STOREDSHA="
if exist "dist\.build-sha" set /p STOREDSHA=<"dist\.build-sha"
set "DOBUILD=0"
if not exist "dist\index.html" set "DOBUILD=1"
if not "%REBUILD%"=="" set "DOBUILD=1"
if not "%HEADSHA%"=="%STOREDSHA%" set "DOBUILD=1"
if "%DOBUILD%"=="1" echo Building UI (1-2 minutes)...
if "%DOBUILD%"=="1" call npx vite build
if "%DOBUILD%"=="1" if errorlevel 1 echo ERROR: UI build failed
if "%DOBUILD%"=="1" if errorlevel 1 if not "%NOPAUSE%"=="1" pause
if "%DOBUILD%"=="1" if errorlevel 1 exit /b 4
if "%DOBUILD%"=="1" >"dist\.build-sha" echo %HEADSHA%

powershell -NoProfile -Command "if (Get-NetTCPConnection -LocalPort %SUPERPOS_API_PORT% -State Listen -ErrorAction SilentlyContinue) { exit 0 } else { exit 1 }"
set "SERVER_ALREADY_RUNNING=0"
if not errorlevel 1 set "SERVER_ALREADY_RUNNING=1"
if "%SERVER_ALREADY_RUNNING%"=="0" set "PORT=%SUPERPOS_API_PORT%"
if "%SERVER_ALREADY_RUNNING%"=="0" start "SuperPOS Server" /min cmd /c "cd /d server && node index.js"
if "%SERVER_ALREADY_RUNNING%"=="1" echo Server already running

powershell -NoProfile -Command "for ($i = 0; $i -lt 40; $i++) { try { $r = Invoke-WebRequest -Uri 'http://localhost:%SUPERPOS_API_PORT%/api/health' -UseBasicParsing -TimeoutSec 5; if ($r.StatusCode -eq 200) { exit 0 } } catch {} Start-Sleep -Seconds 1 }; exit 1"
if errorlevel 1 echo ERROR: server did not start. Check the SuperPOS Server window and that server\.env contains JWT_SECRET (and AUDIT_CHAIN_KEY >= 32 chars when NODE_ENV=production).
if errorlevel 1 if not "%NOPAUSE%"=="1" pause
if errorlevel 1 exit /b 5

powershell -NoProfile -Command "if (Get-NetTCPConnection -LocalPort %SUPERPOS_UI_PORT% -State Listen -ErrorAction SilentlyContinue) { exit 0 } else { exit 1 }"
set "UI_ALREADY_RUNNING=0"
if not errorlevel 1 set "UI_ALREADY_RUNNING=1"
if "%UI_ALREADY_RUNNING%"=="0" set "VITE_API_PORT=%SUPERPOS_API_PORT%"
if "%UI_ALREADY_RUNNING%"=="0" start "SuperPOS UI" /min cmd /c "npx vite preview --host localhost --port %SUPERPOS_UI_PORT% --strictPort"
if "%UI_ALREADY_RUNNING%"=="1" echo UI already running

powershell -NoProfile -Command "for ($i = 0; $i -lt 20; $i++) { try { $r = Invoke-WebRequest -Uri 'http://localhost:%SUPERPOS_UI_PORT%/' -UseBasicParsing -TimeoutSec 5; if ($r.StatusCode -eq 200) { exit 0 } } catch {} Start-Sleep -Seconds 1 }; exit 1"
if errorlevel 1 echo ERROR: UI did not start
if errorlevel 1 if not "%NOPAUSE%"=="1" pause
if errorlevel 1 exit /b 6

set "BROWSER_LAUNCHED=0"
if "%NOBROWSER%"=="1" set "BROWSER_LAUNCHED=1"

if "%BROWSER_LAUNCHED%"=="0" where msedge >nul 2>nul
if "%BROWSER_LAUNCHED%"=="0" if not errorlevel 1 start "" msedge --app=http://localhost:%SUPERPOS_UI_PORT%
if "%BROWSER_LAUNCHED%"=="0" if not errorlevel 1 set "BROWSER_LAUNCHED=1"

if "%BROWSER_LAUNCHED%"=="0" if exist "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" start "" "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" --app=http://localhost:%SUPERPOS_UI_PORT%
if "%BROWSER_LAUNCHED%"=="0" if exist "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" set "BROWSER_LAUNCHED=1"

if "%BROWSER_LAUNCHED%"=="0" if exist "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" start "" "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" --app=http://localhost:%SUPERPOS_UI_PORT%
if "%BROWSER_LAUNCHED%"=="0" if exist "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" set "BROWSER_LAUNCHED=1"

if "%BROWSER_LAUNCHED%"=="0" where chrome >nul 2>nul
if "%BROWSER_LAUNCHED%"=="0" if not errorlevel 1 start "" chrome --app=http://localhost:%SUPERPOS_UI_PORT%
if "%BROWSER_LAUNCHED%"=="0" if not errorlevel 1 set "BROWSER_LAUNCHED=1"

if "%BROWSER_LAUNCHED%"=="0" if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" start "" "%ProgramFiles%\Google\Chrome\Application\chrome.exe" --app=http://localhost:%SUPERPOS_UI_PORT%
if "%BROWSER_LAUNCHED%"=="0" if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" set "BROWSER_LAUNCHED=1"

if "%BROWSER_LAUNCHED%"=="0" if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" start "" "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" --app=http://localhost:%SUPERPOS_UI_PORT%
if "%BROWSER_LAUNCHED%"=="0" if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" set "BROWSER_LAUNCHED=1"

if "%BROWSER_LAUNCHED%"=="0" start "" "http://localhost:%SUPERPOS_UI_PORT%"
if "%BROWSER_LAUNCHED%"=="0" set "BROWSER_LAUNCHED=1"

echo SuperPOS is running. To stop: press Ctrl+C in the 'SuperPOS Server' window and wait, then close the 'SuperPOS UI' window.
if not "%NOPAUSE%"=="1" pause
exit /b 0
