@echo off
setlocal
cd /d "%~dp0.."

where node >nul 2>&1
if %ERRORLEVEL% neq 0 echo ERROR: Node.js not found. Open the SuperPOS folder in the same terminal you use to start the app.
if %ERRORLEVEL% neq 0 if not defined NOPAUSE pause
if %ERRORLEVEL% neq 0 exit /b 2

if not exist "server\node_modules\better-sqlite3" echo ERROR: server dependencies missing. Run: npm ci
if not exist "server\node_modules\better-sqlite3" if not defined NOPAUSE pause
if not exist "server\node_modules\better-sqlite3" exit /b 3

set "DBDIR=%DATABASE_DIR%"
if not defined DBDIR set "DBDIR=%CD%\server"

if not exist "%DBDIR%\database.sqlite" echo ERROR: database not found at "%DBDIR%\database.sqlite"
if not exist "%DBDIR%\database.sqlite" if not defined NOPAUSE pause
if not exist "%DBDIR%\database.sqlite" exit /b 4

set "BACKUPROOT=%PIN_RESET_BACKUP_DIR%"
if not defined BACKUPROOT set "BACKUPROOT=%USERPROFILE%\SuperPOS-pin-reset-backups"

for /f %%i in ('powershell -NoProfile -Command "Get-Date -Format yyyyMMdd-HHmmss"') do set "TS=%%i"
set "BACKUPDIR=%BACKUPROOT%\%TS%"

mkdir "%BACKUPDIR%" >nul 2>&1
if not exist "%BACKUPDIR%" echo ERROR: Failed to create backup folder: "%BACKUPDIR%"
if not exist "%BACKUPDIR%" if not defined NOPAUSE pause
if not exist "%BACKUPDIR%" exit /b 5

copy /y "%DBDIR%\database.sqlite" "%BACKUPDIR%\database.sqlite" >nul 2>&1
set "CPY_ERR=%ERRORLEVEL%"
if %CPY_ERR% neq 0 echo ERROR: Failed to backup database.sqlite to "%BACKUPDIR%"
if %CPY_ERR% neq 0 if not defined NOPAUSE pause
if %CPY_ERR% neq 0 exit /b 5

if exist "%DBDIR%\database.sqlite-wal" copy /y "%DBDIR%\database.sqlite-wal" "%BACKUPDIR%\database.sqlite-wal" >nul 2>&1
if exist "%DBDIR%\database.sqlite-shm" copy /y "%DBDIR%\database.sqlite-shm" "%BACKUPDIR%\database.sqlite-shm" >nul 2>&1

echo Backup created at: "%BACKUPDIR%"

echo The app may stay open. You will type a NEW temporary 6 to 12-digit PIN twice. Do not use 1111 or 1234.

call npm run reset-admin-pin
set "RC=%ERRORLEVEL%"

if %RC% equ 0 echo DONE. Open the app and log in with the temporary PIN. You will be asked to choose your own PIN.
if %RC% neq 0 echo FAILED (code %RC%). Nothing else was changed. See docs\ADMIN_PIN_RESET_RUNBOOK.md

if not defined NOPAUSE pause
exit /b %RC%
