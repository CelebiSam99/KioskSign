#Requires -RunAsAdministrator
# KioskSign otomatik başlatma görevini ve güvenlik duvarı kurallarını kaldırır (dosyalara dokunmaz).
Unregister-ScheduledTask -TaskName "KioskSign" -Confirm:$false -ErrorAction SilentlyContinue
Get-NetFirewallRule -DisplayName "KioskSign*" -ErrorAction SilentlyContinue | Remove-NetFirewallRule
& "$PSScriptRoot\stop.bat"
Write-Host "Kaldırıldı. Medya ve ayarlar 'data' klasöründe duruyor." -ForegroundColor Green
