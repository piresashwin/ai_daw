@echo off
rem One-time setup on Windows. Double-click it. Writes logs\setup.log.
rem   1. checks Git, CMake, Node and Visual Studio C++ tools
rem   2. downloads Tracktion Engine (with JUCE) into audio-host\external\tracktion_engine
rem   3. installs the Node packages and creates .env
setlocal
cd /d "%~dp0"
if not exist logs mkdir logs
set LOG=logs\setup.log
echo Setup started %date% %time% > %LOG%
set TE_COMMIT=a0d03c5d7f2c6c24c7c25f6e8ead39e7cccf2d99
set MISSING=

call :check git "Git: winget install Git.Git"
call :check node "Node.js 22+: winget install OpenJS.NodeJS.LTS"
if defined MISSING (
  echo.
  echo Install the missing tools above, open a new window, then run setup.cmd again.
  goto :end
)
call :npmsetup || goto :fail

rem The rest is only needed to BUILD the audio host yourself. Without it, use get-binary.cmd.
echo.
echo Checking build tools ^(optional: only for build.cmd^)...
call :check cmake "CMake: winget install Kitware.CMake"
set VSWHERE="%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe"
set VSPATH=
if exist %VSWHERE% for /f "usebackq delims=" %%i in (`%VSWHERE% -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do set VSPATH=%%i
if "%VSPATH%"=="" (
  echo MISSING  Visual Studio 2022 with "Desktop development with C++"  ^(winget install Microsoft.VisualStudio.2022.BuildTools --override "--add Microsoft.VisualStudio.Workload.VCTools --includeRecommended --passive --wait"^) & echo MISSING Visual Studio C++ tools >> %LOG%
  set MISSING=1
) else (
  echo OK       Visual Studio C++: %VSPATH% & echo OK Visual Studio C++: %VSPATH% >> %LOG%
)
if defined MISSING (
  echo.
  echo Build tools are missing, which is fine: get the ready-built audio host with get-binary.cmd.
  echo To build it yourself instead, install the tools above and run setup.cmd again.
  goto :end
)

echo.
if exist audio-host\external\tracktion_engine\modules\juce\CMakeLists.txt (
  echo OK       Tracktion Engine already downloaded
) else (
  echo Downloading Tracktion Engine and JUCE ^(a few hundred MB, takes a few minutes^)...
  git clone https://github.com/Tracktion/tracktion_engine.git audio-host\external\tracktion_engine >> %LOG% 2>&1 || goto :fail
  git -C audio-host\external\tracktion_engine checkout %TE_COMMIT% >> %LOG% 2>&1 || goto :fail
  git -C audio-host\external\tracktion_engine submodule update --init --recursive >> %LOG% 2>&1 || goto :fail
  echo OK       Tracktion Engine downloaded
)

echo.
echo Setup done. Next: double-click build.cmd ^(or get-binary.cmd to skip building^)
echo Setup done >> %LOG%
goto :end

:npmsetup
echo Installing Node packages...
call npm install >> %LOG% 2>&1 || exit /b 1
echo OK       Node packages
if not exist .env (
  copy .env.example .env > nul
  powershell -NoProfile -Command "(Get-Content .env) -replace '^ENGINE=mock','ENGINE=http' | Set-Content .env"
  echo OK       created .env ^(ENGINE=http, LM Studio model google/gemma-4-e2b^)
)
exit /b 0

:check
where %1 > nul 2>&1
if errorlevel 1 (echo MISSING  %~2 & echo MISSING %1 >> %LOG% & set MISSING=1) else (echo OK       %1 & echo OK %1 >> %LOG%)
exit /b

:fail
echo.
echo Setup FAILED. See %LOG%
:end
echo.
pause
