; KioskSign — Windows kurulum sihirbazı (Inno Setup 6)
#define AppName "KioskSign"
#ifndef AppVersion
  #define AppVersion "1.3.0"
#endif

[Setup]
AppId={{6E2C1F0A-3B7D-4C55-9A31-5B1E0C4D7A02}
AppName={#AppName}
AppVersion={#AppVersion}
AppPublisher=Samed ÇELEBİ
DefaultDirName={sd}\KioskSign
DefaultGroupName={#AppName}
DisableProgramGroupPage=yes
PrivilegesRequired=admin
OutputDir=..\dist
OutputBaseFilename=KioskSign-Setup-{#AppVersion}
SetupIconFile=..\web\icons\kiosksign.ico
UninstallDisplayIcon={app}\KioskSign.exe
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
ArchitecturesInstallIn64BitMode=x64compatible

[Languages]
Name: "turkish"; MessagesFile: "compiler:Languages\Turkish.isl"

[Tasks]
Name: "autostart"; Description: "Windows açılınca yayını otomatik başlat"; Flags: checkedonce
Name: "desktopicon"; Description: "Masaüstüne Yönetim Paneli kısayolu ekle"

[Files]
Source: "..\dist\KioskSign\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs; Excludes: "config.json,data\*"
Source: "stop.bat"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\dist\KioskSign\config.json"; DestDir: "{app}"; Flags: onlyifdoesntexist uninsneveruninstall

[Dirs]
Name: "{app}\data"; Permissions: users-modify
Name: "{app}\tools"; Permissions: users-modify

[Icons]
Name: "{commonstartup}\KioskSign"; Filename: "{app}\KioskSign.exe"; WorkingDir: "{app}"; Tasks: autostart
Name: "{group}\KioskSign (yayını başlat)"; Filename: "{app}\KioskSign.exe"; WorkingDir: "{app}"
Name: "{group}\Yönetim Paneli"; Filename: "http://localhost:8080/panel"; IconFilename: "{app}\KioskSign.exe"
Name: "{group}\Yayını durdur"; Filename: "{app}\stop.bat"
Name: "{autodesktop}\KioskSign Paneli"; Filename: "http://localhost:8080/panel"; IconFilename: "{app}\KioskSign.exe"; Tasks: desktopicon

[Run]
Filename: "netsh"; Parameters: "advfirewall firewall add rule name=""KioskSign Panel"" dir=in action=allow protocol=TCP localport=8080 profile=any"; Flags: runhidden
Filename: "netsh"; Parameters: "advfirewall firewall add rule name=""KioskSign mDNS"" dir=in action=allow protocol=UDP localport=5353 profile=any"; Flags: runhidden
Filename: "{app}\KioskSign.exe"; Description: "KioskSign'ı şimdi başlat"; Flags: postinstall nowait skipifsilent; WorkingDir: "{app}"

[UninstallRun]
Filename: "taskkill"; Parameters: "/F /IM KioskSign.exe"; Flags: runhidden; RunOnceId: "KillApp"
Filename: "netsh"; Parameters: "advfirewall firewall delete rule name=""KioskSign Panel"""; Flags: runhidden; RunOnceId: "FwPanel"
Filename: "netsh"; Parameters: "advfirewall firewall delete rule name=""KioskSign mDNS"""; Flags: runhidden; RunOnceId: "FwMdns"
