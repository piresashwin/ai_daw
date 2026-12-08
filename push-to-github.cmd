@echo off
rem Commits everything in this folder and pushes it to GitHub, using YOUR GitHub login.
rem First run: creates the GitHub repo (needs the GitHub CLI, gh). Later runs: commit + push.
rem Commit message: logs\commit-message.txt if it exists (used once, then removed), otherwise "Update".
setlocal
cd /d "%~dp0"
if not exist logs mkdir logs
set LOG=logs\push.log
echo Push started %date% %time% > %LOG%

where git > nul 2>&1 || (echo Git is missing: winget install Git.Git & goto :end)
if not exist .git (
  git init -b main >> %LOG% 2>&1 || goto :fail
)
for /f "delims=" %%n in ('git config user.name') do set GITNAME=%%n
if "%GITNAME%"=="" (
  git config user.name "piresashwin"
  git config user.email "piresashwin@users.noreply.github.com"
)

rem the CI workflow is kept in tools\ci and copied into place here
if not exist .github\workflows mkdir .github\workflows
copy /y tools\ci\build-audio-host.yml .github\workflows\build-audio-host.yml > nul

git add -A >> %LOG% 2>&1 || goto :fail
rem keep the macOS scripts executable when cloned on a Mac
git update-index --chmod=+x setup.sh build.sh start.sh smoke.sh > nul 2>&1
git diff --cached --quiet
if errorlevel 1 (
  if exist logs\commit-message.txt (
    git commit -q -F logs\commit-message.txt >> %LOG% 2>&1 || goto :fail
    del logs\commit-message.txt
  ) else (
    git commit -q -m "Update" >> %LOG% 2>&1 || goto :fail
  )
  echo Committed:
  git log --oneline -1
) else (
  echo Nothing new to commit.
)

git remote get-url origin > nul 2>&1
if errorlevel 1 (
  where gh > nul 2>&1 || (echo To create the GitHub repo the first time, install the GitHub CLI: winget install GitHub.cli & goto :end)
  gh auth status > nul 2>&1 || gh auth login --hostname github.com --git-protocol https --web --scopes workflow || goto :fail
  echo Creating private repo ai-native-daw on GitHub...
  gh repo create ai-native-daw --private --source . --remote origin --push >> %LOG% 2>&1 || goto :fail
) else (
  echo Pushing to:
  git remote get-url origin
  git push -u origin main >> %LOG% 2>&1 || goto :fail
)
echo.
echo Done. Pushed to GitHub.
echo Done >> %LOG%
goto :end

:fail
echo.
echo Something failed. Last lines of %LOG%:
powershell -NoProfile -Command "Get-Content %LOG% -Tail 15"
:end
echo.
pause
