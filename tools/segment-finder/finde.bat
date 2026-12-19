@echo off
rem Startet den Segment-Finder mit der eingerichteten Umgebung, z. B.:
rem   finde.bat https://www.youtube.com/watch?v=testVideo04 --event 1234
cd /d "%~dp0"
if not exist .venv\Scripts\python.exe (
    echo Noch nicht eingerichtet: zuerst setup.bat ausfuehren.
    exit /b 1
)
.venv\Scripts\python find_segments.py %*
