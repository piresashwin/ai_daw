@echo off
rem Starts everything locally: audio host (Tracktion), brain (Node, ENGINE=http) and a chat window.
rem LM Studio must be running with its server on (Developer tab > Start Server) and the model loaded.
setlocal
cd /d "%~dp0"
if not exist logs mkdir logs
set EXE=
if exist audio-host\build for /r audio-host\build %%f in (audio-host.exe audio_host.exe) do if exist "%%f" set EXE=%%f
if "%EXE%"=="" if exist audio-host\bin\audio-host.exe set EXE=%CD%\audio-host\bin\audio-host.exe
if "%EXE%"=="" (
  echo No audio host yet. Run get-binary.cmd ^(download^) or build.cmd ^(build it yourself^).
  pause
  exit /b 1
)
set PROJECT=%USERPROFILE%\Documents\AI DAW\Untitled

echo Starting audio host...  ^(log: logs\audio-host.log^)
start "AI DAW - audio host" /min cmd /c ""%EXE%" --port 7801 --token dev --project "%PROJECT%" > logs\audio-host.log 2>&1"
timeout /t 5 /nobreak > nul

echo Starting brain...       ^(log: logs\brain.log^)
start "AI DAW - brain" /min cmd /c "set ENGINE=http&& npm run start -w @daw/brain > logs\brain.log 2>&1"
timeout /t 6 /nobreak > nul
type logs\brain.log | findstr /c:"brain:"

echo.
echo Type a message for the AI, e.g.  make a 4-bar lo-fi beat at 80 bpm with drums, bass and keys
echo Other words: play, stop, render, undo, exit.   Renders go to %PROJECT%\renders
echo.
call npm run chat --silent
echo Stopping...
taskkill /fi "WINDOWTITLE eq AI DAW - brain*" /t /f > nul 2>&1
taskkill /fi "WINDOWTITLE eq AI DAW - audio host*" /t /f > nul 2>&1
