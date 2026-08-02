@echo off
setlocal enabledelayedexpansion

echo ==========================================
echo  Spotify Stream Capture - Build Script
echo ==========================================
echo.

REM Check Python is available
python --version >nul 2>&1
if errorlevel 1 (
    echo ERROR: Python is not installed or not in PATH.
    pause
    exit /b 1
)

REM Check ffmpeg is available
ffmpeg -version >nul 2>&1
if errorlevel 1 (
    echo WARNING: ffmpeg not found in PATH.
    echo The built server will need ffmpeg.exe in the same folder or on PATH.
)

set PROJECT_ROOT=%~dp0.
set BUILD_DIR=%PROJECT_ROOT%\build_output
set EXTENSION_DIR=%PROJECT_ROOT%\web_capture\extension

echo [1/4] Installing build dependencies...
pip install -r "%PROJECT_ROOT%\requirements-build.txt" --quiet
if errorlevel 1 (
    echo ERROR: Failed to install build dependencies.
    pause
    exit /b 1
)
echo Dependencies installed.
echo.

echo [2/4] Building Chrome Extension...
set EXT_BUILD=%BUILD_DIR%\chrome-extension
if exist "%EXT_BUILD%" rd /s /q "%EXT_BUILD%"
mkdir "%EXT_BUILD%"

for %%f in ("%EXTENSION_DIR%\*") do (
    echo   Copying %%~nxf
    copy /Y "%%f" "%EXT_BUILD%\" >nul
)
echo Chrome Extension ready at: %EXT_BUILD%
echo.

echo [3/4] Building Windows server executable...
set PY_BUILD_DIR=%BUILD_DIR%\pybuild
if exist "%PY_BUILD_DIR%" rd /s /q "%PY_BUILD_DIR%"
mkdir "%PY_BUILD_DIR%"

REM Clean any stale PyInstaller spec files
del /q "%BUILD_DIR%\*.spec" 2>nul

REM Copy core server files
set WEB_CAPTURE_DIR=%PROJECT_ROOT%\web_capture
copy /Y "%PROJECT_ROOT%\config.py" "%PY_BUILD_DIR%\" >nul
copy /Y "%PROJECT_ROOT%\spotify_client.py" "%PY_BUILD_DIR%\" >nul
copy /Y "%WEB_CAPTURE_DIR%\server.py" "%PY_BUILD_DIR%\" >nul

REM Copy extension files into build dir for bundling
set PY_EXT_DIR=%PY_BUILD_DIR%\extension
mkdir "%PY_EXT_DIR%"
for %%f in ("%EXTENSION_DIR%\*") do (
    copy /Y "%%f" "%PY_EXT_DIR%\" >nul
)

REM Copy requirements
copy /Y "%PROJECT_ROOT%\requirements.txt" "%PY_BUILD_DIR%\" >nul

REM Create merged bundle to avoid PyInstaller import issues
echo   Merging source files into single bundle...
python "%PROJECT_ROOT%\merge_bundle.py"

REM Run PyInstaller
echo Running PyInstaller...
python -m PyInstaller ^
    --name "SpotifyStreamCapture" ^
    --onedir ^
    --console ^
    --clean ^
    --distpath "%BUILD_DIR%\server" ^
    --workpath "%BUILD_DIR%\pyinstaller_work" ^
    --specpath "%BUILD_DIR%" ^
    --additional-hooks-dir "%PROJECT_ROOT%" ^
    --add-data "%PY_EXT_DIR%;extension" ^
    --add-data "%PY_BUILD_DIR%\requirements.txt%;." ^
    --add-data "C:\Python313\Lib;Lib" ^
    --add-data "C:\Python313\DLLs;DLLs" ^
    --hidden-import aiohttp ^
    --hidden-import spotipy ^
    --hidden-import mutagen ^
    --hidden-import numpy ^
    --hidden-import sounddevice ^
    --hidden-import yt_dlp ^
    "%PY_BUILD_DIR%\bundle.py"

if errorlevel 1 (
    echo ERROR: PyInstaller build failed.
    pause
    exit /b 1
)
echo Server executable ready at: %BUILD_DIR%\server\SpotifyStreamCapture\
echo.

echo [4/4] Assembling final build package...
set FINAL_DIR=%BUILD_DIR%\SpotifyStreamCapture
if exist "%FINAL_DIR%" rd /s /q "%FINAL_DIR%"
mkdir "%FINAL_DIR%"

REM Copy server exe and dependencies (onedir mode)
echo   Copying server...
xcopy /E /I /Y "%BUILD_DIR%\server\SpotifyStreamCapture\*" "%FINAL_DIR%\" >nul

REM Copy extension
echo   Copying chrome extension...
xcopy /E /I /Y "%EXT_BUILD%\*" "%FINAL_DIR%\chrome-extension\" >nul

REM Copy ffmpeg if available locally
echo   Copying ffmpeg...
if exist "%PROJECT_ROOT%\ffmpeg.exe" (
    copy /Y "%PROJECT_ROOT%\ffmpeg.exe" "%FINAL_DIR%\" >nul
    echo     ffmpeg.exe included.
) else (
    echo     ffmpeg.exe not found in project root, skipping.
    echo     User must install ffmpeg separately or add it to PATH.
)

REM Copy sample credentials file
echo   Copying credentials template...
if exist "%PROJECT_ROOT%\credentials.env" (
    copy /Y "%PROJECT_ROOT%\credentials.env" "%FINAL_DIR%\credentials.env.example" >nul
) else if exist "%PROJECT_ROOT%\.env.example" (
    copy /Y "%PROJECT_ROOT%\.env.example" "%FINAL_DIR%\credentials.env.example" >nul
)

REM Copy README snippet
echo   Copying README...
copy /Y "%PROJECT_ROOT%\README.md" "%FINAL_DIR%\README.txt" >nul

REM Copy run script
echo   Copying run script...
copy /Y "%PROJECT_ROOT%\run.bat" "%FINAL_DIR%\run.bat" >nul

REM Copy extension install script
echo   Copying extension install script...
copy /Y "%PROJECT_ROOT%\install-extension.ps1" "%FINAL_DIR%\install-extension.ps1" >nul

echo.
echo ==========================================
echo  Build complete!
echo ==========================================
echo.
echo Output: %FINAL_DIR%
echo.
echo Contents:
dir /B "%FINAL_DIR%"
echo.
echo To run the server in development:
echo   python main.py
echo.
echo To run the built server:
echo   cd /d build_output\SpotifyStreamCapture
echo   SpotifyStreamCapture.exe
echo.
pause
