@echo off
rem Downloads the ready-built audio host from this repo's GitHub release (no Visual Studio or CMake needed).
rem Needs the GitHub CLI signed in (push-to-github.cmd does that) and the folder linked to the repo.
setlocal
cd /d "%~dp0"
where gh > nul 2>&1 || (echo GitHub CLI is missing: winget install GitHub.cli & goto :end)
if not exist audio-host\bin mkdir audio-host\bin
echo Downloading the latest audio host build...
gh release download audio-host-latest --pattern audio-host-windows-x64.zip --dir audio-host\bin --clobber
if errorlevel 1 (
  echo.
  echo No build to download yet. After a push, GitHub builds it in about 20-30 minutes:
  gh run list --workflow build-audio-host.yml --limit 3
  goto :end
)
powershell -NoProfile -Command "Expand-Archive -Force audio-host\bin\audio-host-windows-x64.zip audio-host\bin"
del audio-host\bin\audio-host-windows-x64.zip
echo OK  audio-host\bin\audio-host.exe
echo Next: double-click start.cmd
:end
echo.
pause
