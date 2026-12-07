@echo off
rem Builds the C++ audio host (Release). Double-click it. Writes logs\build.log.
rem The first build compiles Tracktion Engine and JUCE: expect 10-20 minutes. Later builds are quick.
setlocal
cd /d "%~dp0"
if not exist logs mkdir logs
set LOG=logs\build.log
if not exist audio-host\external\tracktion_engine\modules\juce\CMakeLists.txt (
  echo Tracktion Engine is missing. Run setup.cmd first.
  goto :end
)
echo Build started %date% %time% > %LOG%
echo Configuring...
cmake -S audio-host -B audio-host\build -A x64 >> %LOG% 2>&1 || goto :fail
echo Building ^(first time takes a while; progress is in %LOG%^)...
cmake --build audio-host\build --config Release --parallel >> %LOG% 2>&1 || goto :fail
set EXE=
for /r audio-host\build %%f in (audio-host.exe audio_host.exe) do if exist "%%f" set EXE=%%f
echo Built: %EXE%
echo Built: %EXE% >> %LOG%
echo.
echo Build done. Next: double-click start.cmd
goto :end
:fail
echo.
echo Build FAILED. The last lines of %LOG%:
powershell -NoProfile -Command "Get-Content %LOG% | Select-String -Pattern 'error' | Select-Object -Last 15"
:end
echo.
pause
