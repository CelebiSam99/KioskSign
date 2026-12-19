#Requires -RunAsAdministrator
<#
  KioskSign — Windows kurulumu (Yönetici PowerShell ile çalıştırın)

  Ne yapar:
   1) Proje klasöründe .venv sanal ortamı oluşturur, bağımlılıkları kurar
   2) Güvenlik duvarında panel portunu (TCP) ve mDNS'i (UDP 5353) açar
   3) Ekran kapanmasını / uykuyu kapatır (prizdeyken)
   4) Oturum açılınca launcher.py'yi (pythonw, konsolsuz) başlatan
      "KioskSign" Görev Zamanlayıcı görevini kaydeder (çökerse 1 dk'da bir yeniden dener)

  Kullanım:
    Set-ExecutionPolicy -Scope Process Bypass
    .\scripts\windows\install.ps1            # varsayılan port 8080
    .\scripts\windows\install.ps1 -Port 80
#>
param([int]$Port = 0)

$ErrorActionPreference = "Stop"
$Root = (Resolve-Path "$PSScriptRoot\..\..").Path
Set-Location $Root
Write-Host "Proje klasörü: $Root" -ForegroundColor Cyan

# --- port (config.json ile uyumlu)
$cfgPath = Join-Path $Root "config.json"
$cfg = Get-Content $cfgPath -Raw -Encoding UTF8 | ConvertFrom-Json
if ($Port -gt 0) {
    $cfg.port = $Port
    $cfg | ConvertTo-Json -Depth 5 | Set-Content $cfgPath -Encoding UTF8
}
$Port = [int]$cfg.port

# --- Python
$py = $null
if (Get-Command py -ErrorAction SilentlyContinue) { $py = "py -3" }
elseif (Get-Command python -ErrorAction SilentlyContinue) { $py = "python" }
if (-not $py) {
    Write-Host "Python bulunamadı. https://www.python.org/downloads/ adresinden Python 3.10+ kurun" -ForegroundColor Red
    Write-Host "(kurulumda 'Add python.exe to PATH' kutusunu işaretleyin) ve bu betiği yeniden çalıştırın." -ForegroundColor Red
    exit 1
}

if (-not (Test-Path "$Root\.venv\Scripts\python.exe")) {
    Write-Host "Sanal ortam oluşturuluyor..." -ForegroundColor Cyan
    Invoke-Expression "$py -m venv `"$Root\.venv`""
}
$venvPy  = "$Root\.venv\Scripts\python.exe"
$venvPyw = "$Root\.venv\Scripts\pythonw.exe"
& $venvPy -m pip install --upgrade pip | Out-Null
& $venvPy -m pip install -r "$Root\requirements.txt"
if ($LASTEXITCODE -ne 0) { Write-Host "Bağımlılıklar kurulamadı." -ForegroundColor Red; exit 1 }

# --- ffmpeg kontrolü
$ff = (Test-Path "$Root\tools\ffmpeg.exe") -or [bool](Get-Command ffmpeg -ErrorAction SilentlyContinue)
if (-not $ff) {
    Write-Host "UYARI: ffmpeg bulunamadı. MKV/AVI dönüştürme ve küçük resimler için:" -ForegroundColor Yellow
    Write-Host "  winget install Gyan.FFmpeg   (ya da ffmpeg.exe + ffprobe.exe'yi tools\ klasörüne kopyalayın)" -ForegroundColor Yellow
}

# --- güvenlik duvarı
Unregister-ScheduledTask -TaskName "ScreenSign" -Confirm:$false -ErrorAction SilentlyContinue   # eski adla kurulmuş sürüm varsa
Get-NetFirewallRule -DisplayName "ScreenSign*" -ErrorAction SilentlyContinue | Remove-NetFirewallRule
Get-NetFirewallRule -DisplayName "KioskSign*" -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -DisplayName "KioskSign Panel (TCP $Port)" -Direction Inbound -Protocol TCP -LocalPort $Port -Action Allow -Profile Any | Out-Null
New-NetFirewallRule -DisplayName "KioskSign mDNS (UDP 5353)" -Direction Inbound -Protocol UDP -LocalPort 5353 -Action Allow -Profile Any | Out-Null
Write-Host "Güvenlik duvarı: TCP $Port ve UDP 5353 açıldı." -ForegroundColor Green

# --- güç ayarları (ekran ve uyku kapanmasın)
powercfg /change monitor-timeout-ac 0
powercfg /change standby-timeout-ac 0
powercfg /change hibernate-timeout-ac 0
Write-Host "Güç ayarları: ekran kapanma ve uyku devre dışı (prizde)." -ForegroundColor Green

# --- Görev Zamanlayıcı
$user = "$env:USERDOMAIN\$env:USERNAME"
$action   = New-ScheduledTaskAction -Execute $venvPyw -Argument "`"$Root\launcher.py`"" -WorkingDirectory $Root
$trigger  = New-ScheduledTaskTrigger -AtLogOn -User $user
$trigger.Delay = "PT10S"   # masaüstü ve ağ otursun diye 10 sn gecikme
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
            -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
            -MultipleInstances IgnoreNew -StartWhenAvailable
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName "KioskSign" -Action $action -Trigger $trigger -Settings $settings `
    -Principal $principal -Description "Dijital tabela sunucusu + tam ekran oynatıcı" -Force | Out-Null
Write-Host "Görev Zamanlayıcı: 'KioskSign' görevi $user oturum açınca başlayacak." -ForegroundColor Green

Write-Host ""
Write-Host "KURULUM TAMAM." -ForegroundColor Green
Write-Host "Şimdi başlatmak için:  Start-ScheduledTask -TaskName KioskSign"
Write-Host "Elle (konsollu) test:  .\scripts\windows\start.bat"
Write-Host "Durdurmak için:        .\scripts\windows\stop.bat"
Write-Host ""
Write-Host "ÖNEMLİ: Bilgisayar açılınca şifre sormadan masaüstüne gelmesi için otomatik oturum açmayı" -ForegroundColor Yellow
Write-Host "etkinleştirin (README > Windows > Otomatik oturum açma)." -ForegroundColor Yellow
