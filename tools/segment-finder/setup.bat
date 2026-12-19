@echo off
rem Einmalige Einrichtung des Segment-Finders unter Windows (siehe README.md).
setlocal
cd /d "%~dp0"

set PY=
for %%V in (3.12 3.13 3.11 3.10) do (
    if not defined PY (
        py -%%V -c "import sys" >nul 2>&1 && set PY=%%V
    )
)
if not defined PY (
    echo Python 3.10 bis 3.13 fehlt. Installieren mit:
    echo     winget install --id Python.Python.3.12 -e
    echo und dieses Skript danach erneut starten.
    exit /b 1
)
echo Python %PY% gefunden.

where ffmpeg >nul 2>&1
if errorlevel 1 (
    echo ffmpeg fehlt. Installieren mit:
    echo     winget install --id Gyan.FFmpeg -e
    echo dann ein NEUES Fenster oeffnen und dieses Skript erneut starten.
    exit /b 1
)

if not exist .venv (
    py -%PY% -m venv .venv || exit /b 1
)
.venv\Scripts\python -m pip install --upgrade pip
.venv\Scripts\python -m pip install -r requirements.txt || exit /b 1
.venv\Scripts\python -m pip install --no-deps "inaSpeechSegmenter>=0.8,<0.9" || exit /b 1

if not exist .env (
    > .env echo CT_URL=https://example.church.tools
    >> .env echo CT_TOKEN=
    echo .env angelegt: bitte CT_TOKEN eintragen ^(Login-Token, siehe README.md^).
)
echo.
echo Fertig. Benutzen:  finde.bat LINK --event ID
