@echo off
REM KioskSign'i durdurur (Görev Zamanlayıcı görevi + başlatıcı, sunucu ve kiosk tarayıcı)
cd /d "%~dp0\..\.."
schtasks /End /TN "KioskSign" >nul 2>&1
powershell -NoProfile -Command ^
  "$r=(Resolve-Path '.').Path; Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and ( $_.CommandLine -like '*launcher.py*' -or $_.CommandLine -like '*server.main:app*' -or $_.CommandLine -like ('*' + $r + '\data\browser-profile*') ) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"
echo KioskSign durduruldu.
