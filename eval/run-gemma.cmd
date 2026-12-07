@echo off
rem Runs the Milestone 0 eval against LM Studio (server must be started with the model loaded).
cd /d "%~dp0"
node run.mjs --model google/gemma-4-e2b %*
echo.
pause
