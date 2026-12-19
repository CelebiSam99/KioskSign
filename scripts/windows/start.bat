@echo off
REM KioskSign'i konsol penceresiyle (hata ayıklama için) başlatır. Kapatmak için Ctrl+C.
cd /d "%~dp0\..\.."
if exist ".venv\Scripts\python.exe" (
  ".venv\Scripts\python.exe" launcher.py %*
) else (
  py -3 launcher.py %*
)
pause
