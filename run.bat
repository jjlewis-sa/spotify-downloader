@echo off
cd /d "%~dp0build_output\SpotifyStreamCapture"

set "PATH=%~dp0;%PATH%"

if not exist "credentials.env" (
    echo NOTE: credentials.env not found.
    echo Spotify API is only needed for fetching playlist metadata.
    echo Recording and capture will work without it.
    echo.
)

:menu
echo ==========================================
echo  Spotify Stream Capture
echo ==========================================
echo.
echo [1] Start server
echo [2] Install Chrome extension
echo [3] Exit
echo.
set /p choice="Select an option (1-3): "

if "%choice%"=="1" goto start_server
if "%choice%"=="2" goto install_extension
if "%choice%"=="3" goto exit
echo Invalid choice. Please try again.
echo.
goto menu

:install_extension
echo.
echo Installing Chrome extension...
echo.
powershell -ExecutionPolicy Bypass -Command "& {Set-ExecutionPolicy Bypass -Scope Process -Force; & '%~dp0install-extension.ps1'}"
echo.
goto menu

:start_server
echo.
echo Starting Spotify Stream Capture server...
echo.
SpotifyStreamCapture.exe
echo.
echo Server exited with code %ERRORLEVEL%
pause
goto end

:exit
exit /b 0

:end
