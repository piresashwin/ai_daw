@echo off
rem Checks a running audio host (start.cmd starts one): builds a groove, renders it, checks for sound, undoes it.
cd /d "%~dp0"
node audio-host\scripts\smoke.mjs > logs\smoke.log 2>&1
type logs\smoke.log
pause
