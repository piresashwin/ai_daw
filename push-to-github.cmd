@echo off
rem Creates the private GitHub repo "ai-native-daw" and pushes this folder to it, using YOUR GitHub login.
rem Needs Git and the GitHub CLI (gh). Safe to run again: later runs commit and push new changes.
setlocal
cd /d "%~dp0"

where git > nul 2>&1 || (echo Git is missing: winget install Git.Git & goto :end)
where gh > nul 2>&1 || (echo GitHub CLI is missing: winget install GitHub.cli  ^(then open a new window and run this again^) & goto :end)

gh auth status > nul 2>&1
if errorlevel 1 (
  echo Signing in to GitHub ^(a browser window opens^)...
  gh auth login --hostname github.com --git-protocol https --web --scopes workflow || goto :fail
) else (
  rem pushing .github/workflows needs the "workflow" permission
  gh auth status 2>&1 | findstr /c:"workflow" > nul || gh auth refresh --hostname github.com --scopes workflow || goto :fail
)
gh auth setup-git > nul 2>&1

if not exist .git (
  git init -b main || goto :fail
)
for /f "delims=" %%n in ('git config user.name') do set GITNAME=%%n
if "%GITNAME%"=="" (
  git config user.name "piresashwin"
  git config user.email "piresashwin@users.noreply.github.com"
)

rem the CI workflow is kept in tools\ci and copied into place here
if not exist .github\workflows mkdir .github\workflows
copy /y tools\ci\build-audio-host.yml .github\workflows\build-audio-host.yml > nul
git add -A || goto :fail
rem keep the macOS scripts executable when cloned on a Mac
git update-index --chmod=+x setup.sh build.sh start.sh smoke.sh > nul 2>&1
git diff --cached --quiet
if errorlevel 1 (
  git commit -q -m "AI-native DAW prototype: contracts, Node brain with AI agent, Tracktion audio host" -m "Contracts (33 commands), brain (gateway, undo groups, mock and HTTP engines, LM Studio agent, chat CLI), audio host (Tracktion Engine with HTTP + SSE, synths, drum kit, effects, render, MIDI export), P0 eval, Windows scripts, docs and research." -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -m "Claude-Session: https://claude.ai/code/session_01LPLZqzGgQN4F6VD93Gg1n2" || goto :fail
)

git remote get-url origin > nul 2>&1
if errorlevel 1 (
  echo Creating private repo ai-native-daw on GitHub...
  gh repo create ai-native-daw --private --source . --remote origin --push || goto :fail
) else (
  git push -u origin main || goto :fail
)
echo.
gh repo view --json url -q .url
echo Done. GitHub is now building the audio host ^(about 20-30 minutes^).
echo When it finishes, double-click get-binary.cmd, then start.cmd.
goto :end

:fail
echo.
echo Something failed: see the messages above.
:end
echo.
pause
