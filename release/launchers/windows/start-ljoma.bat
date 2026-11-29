@echo off
REM LJOMA - Music Visualization Studio v1.0.0-rc2
REM
REM Starts the local rendering companion and the Studio, then opens the browser.
REM Nothing leaves this machine: the companion listens on 127.0.0.1 only.
REM
REM Requires: Node.js 20.10+ on PATH (or set NODE to node.exe),
REM           FFmpeg on PATH (or set FFMPEG to ffmpeg.exe). See QUICKSTART.md.

setlocal
cd /d "%~dp0..\.."

if "%NODE%"=="" set NODE=node
where %NODE% >nul 2>nul
if errorlevel 1 (
  echo Node.js was not found. Install Node.js 20.10 or newer from https://nodejs.org
  pause
  exit /b 1
)

if "%LJOMA_PORT%"=="" set LJOMA_PORT=8765
if "%LJOMA_STUDIO_PORT%"=="" set LJOMA_STUDIO_PORT=4177

where ffmpeg >nul 2>nul
if errorlevel 1 (
  if "%FFMPEG%"=="" echo FFmpeg was not found. The Studio opens, but rendering needs it - see docs\FFMPEG.md
)

echo LJOMA v1.0.0-rc2
start "LJOMA Studio" /min %NODE% release\serve-studio.mjs --port %LJOMA_STUDIO_PORT%
start "LJOMA Companion" /min %NODE% companion\dist\companion.mjs serve --port %LJOMA_PORT%

timeout /t 2 /nobreak >nul
set URL=http://127.0.0.1:%LJOMA_STUDIO_PORT%/PKPilot0021/?companion=http://127.0.0.1:%LJOMA_PORT%
echo Studio: %URL%
start "" "%URL%"
echo Close the LJOMA Studio and LJOMA Companion windows to stop.
endlocal
