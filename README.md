<p align="center"><img src="web/icons/icon-192.png" width="96" alt="KioskSign logosu"></p>

# KioskSign

Yerel ağ için dijital tabela / yayın oynatıcı. Yayın bilgisayarında tam ekran bir oynatıcı çalışır. Aynı ağdaki herhangi bir telefon, tablet veya bilgisayardan tarayıcıyla açılan bir yönetim paneliyle içeriği değiştirirsiniz. İnternet gerekmez, parola yoktur. Python, FastAPI, Chrome/Edge ve ffmpeg üzerine kuruludur.

Samed ÇELEBİ tarafından yapılmıştır.

![Yayın ekranı: bugünün ve yarının yemeği, iki kayan yazı](docs/screenshots/1-yayin-ekrani.png)

> **Sürüm 2.1 — Modern arayüz:** Panelin yanına, istenirse açılan yeni bir **Modern** tasarım eklendi (sol menü, yumuşak kartlar, açık/koyu tema). Klasik arayüz aynen durur. Ayrıntı: [bölüm 10.11](#1011-sürüm-21-notları-modern-arayüz).
>
> **Sürüm 2.0 — Çoklu ekran:** Bu dal (`multiscreen`, etiket `v2.0.0`) her ekranda farklı video/içerik oynatmayı ekler. Ayrıntı: [bölüm 10.10](#1010-sürüm-20-notları-çoklu-ekran). Tek ekranlı kararlı sürüm `main` dalında (v1.8.0) durur.

## Özellikler

- **Haftalık yemek listesi:** Günlere göre yemekleri yazarsınız, ekran anında güncellenir. Görünüm seçenekleri: bugün + sonraki günler (büyük yazı, 1–5 gün), günleri tek tek sırayla veya tüm hafta. Dört tema, hafta sonu gösterimi, "sonraki haftaya geç" düğmesi.
- **Sunum → video:** PowerPoint (PPTX/PPT/PPSX/ODP) veya PDF dosyasını yükleyin, MP4'e dönüşsün. PowerPoint'teki slayt süreleri kullanılabilir. Geçiş efekti, 720p/1080p, ilerleme çubuğu.
- **Arka plan müziği:** Sakin, sözsüz hazır parçalar (programla gelir) ve kendi müziğinizi yükleme. Ses seviyesi ayarı, açılış-kapanışta yumuşak geçiş.
- **Medya oynatma listesi:** Video ve görsel, sürükle-bırak sıralama, kesintisiz geçiş (çift tampon). MKV/AVI gibi biçimler arka planda ffmpeg ile dönüştürülür.
- **Tam ekran bilgi slaytı:** Hava, döviz, altın, kripto ve namaz vakitleri, yemek listesi gibi tüm ekranı kaplayan bir slayt olarak çalma listesine eklenebilir.
- **İki kayan yazı:** Üst üste dizilebilir. Otomatik saat ve hava durumu mesajı eklenebilir, sürekli ya da "her N dakikada bir N saniye" görünecek şekilde. Mesajlara `{saat}` ve `{tarih}` yazılırsa canlı güncellenir. Her biri için yazı tipi, renk, hız, bant stili, etiket, saat ve zamanlanmış mesaj ayarı. Kaydetmeden önce canlı önizleme.
- **Bilgi kutusu:** Ekranın köşesinde dönen küçük kutu: hava durumu (3 günlük tahmin), döviz kurları, altın (gram/çeyrek), kripto (Bitcoin, Ethereum) ve namaz vakitleri. Şehir panelden aranıp seçilir. Köşe, boyut, opaklık, tema ve kart süresi ayarlanır. Veriler ücretsiz ve anahtarsız servislerden çekilir ([public-apis](https://github.com/public-apis/public-apis) listesinden): [Open-Meteo](https://open-meteo.com), [Currency-api](https://github.com/fawazahmed0/exchange-api), [Frankfurter](https://frankfurter.dev), [CoinGecko](https://www.coingecko.com), [Aladhan](https://aladhan.com). Yayın bilgisayarının internete çıkması yeterlidir.
- **Acil duyuru:** Tek tuşla tüm ekranı kaplayan uyarı.
- **Logo ve takvim:** Köşe logosu, saat/tarih, zamanlama.
- **Çoklu monitör:** Yayının hangi monitörde açılacağı panelden seçilir.
- **Kendini toparlar:** Sunucu veya tarayıcı çökerse otomatik yeniden başlar, her gün belirlenen saatte tarayıcıyı yenileyerek ses bozulmasını önler, ekranın kapanmasını engeller.
- **Dikey ekran** desteği, ekran kenar boşluğu ayarı (TV taşmasına karşı).
- **Sabit canlı önizleme:** Panelde hangi sekmede olursanız olun, sağ altta küçük canlı ekran durur.

| Yemek listesi paneli | Sunum → video |
|---|---|
| ![](docs/screenshots/2-yemek-listesi-paneli.png) | ![](docs/screenshots/3-sunum-video.png) |

| Bilgi kutusu: hava | Bilgi kutusu: altın | Bilgi kutusu paneli |
|---|---|---|
| ![](docs/screenshots/5-bilgi-kutusu-hava.png) | ![](docs/screenshots/6-bilgi-kutusu-altin.png) | ![](docs/screenshots/7-bilgi-kutusu-paneli.png) |

## Kurulum

### Seçenek 1: Windows kurulum dosyası (önerilen)

1. [Releases](../../releases) sayfasından `KioskSign-Setup-….exe` dosyasını indirin.
2. Çalıştırın ve sihirbazı izleyin. Kurulum `C:\KioskSign` klasörüne yapılır, güvenlik duvarı izinlerini ekler, ffmpeg dahildir.
3. "Windows açılınca otomatik başlat" kutusunu işaretli bırakın. Bitince yayın tam ekran açılır.
4. Paneli açın: yayın bilgisayarında `http://localhost:8080/panel`, ağdaki diğer cihazlarda `http://yayin.local:8080/panel` veya yayın ekranında açılışta görünen IP adresi.

Sunumu videoya çevirme özelliği için bilgisayarda [LibreOffice](https://www.libreoffice.org/) kurulu olmalıdır. Diğer her şey kurulum dosyasıyla gelir. Chrome veya Edge bilgisayarda yüklü olmalıdır.

> Release henüz yoksa **Actions** sekmesinden "Windows kurulum dosyası" iş akışını çalıştırın, çıkan dosya iş akışının "Artifacts" bölümündedir. Bir sürüm yayınlamak için `git tag v1.3.0 && git push --tags` yeterlidir.

### Seçenek 2: Kaynak koddan (Windows / Linux)

Python 3.10+ ve Chrome/Edge gerekir.

```powershell
# Windows (Yönetici PowerShell)
git clone https://github.com/CelebiSam99/KioskSign.git C:\KioskSign
cd C:\KioskSign
Set-ExecutionPolicy -Scope Process Bypass
.\scripts\windows\install.ps1
Start-ScheduledTask -TaskName KioskSign
```

```bash
# Linux
git clone https://github.com/CelebiSam99/KioskSign.git && cd KioskSign
bash scripts/linux/install.sh
```

Ayrıntılı kurulum, ffmpeg ve sorun giderme için aşağıdaki bölümlere bakın. Geliştirme için: `pip install -r requirements.txt && python launcher.py --server-only`.

### Kendi exe'nizi derlemek

```powershell
pip install -r requirements.txt pyinstaller
python packaging\build_exe.py        # dist\KioskSign\KioskSign.exe
# ffmpeg.exe ve ffprobe.exe dosyalarını dist\KioskSign\tools\ içine koyun
# Kurulum sihirbazı için Inno Setup 6: iscc packaging\KioskSign.iss
```

---

## 1. Mimari

```
                         YAYIN PC'si
 ┌──────────────────────────────────────────────────────────────┐
 │  launcher.py  (başlatıcı + bekçi / watchdog)                 │
 │   ├─ uvicorn ─► server/main.py  (FastAPI, 0.0.0.0:8080)       │
 │   │              ├─ REST API  (/api/...)                      │
 │   │              ├─ WebSocket (/ws)  ◄── anlık komut/durum    │
 │   │              ├─ /media /thumbs /logo  (statik dosyalar)   │
 │   │              ├─ MediaWorker (ffmpeg: MKV/AVI → MP4)       │
 │   │              ├─ mDNS (zeroconf → http://yayin.local:8080) │
 │   │              └─ data/state.json  (atomik yazma + .bak)    │
 │   └─ Chrome/Edge --kiosk ─► /player?main=1  (tam ekran)       │
 │          iki <video> katmanı (önyükleme, kesintisiz geçiş)    │
 │          + logo + kayan yazı + acil duyuru katmanları         │
 └──────────────────────────────────────────────────────────────┘
          ▲  http://192.168.x.x:8080   veya   http://yayin.local:8080
          │
   Ağdaki diğer PC / tablet / telefon → /panel (yönetim paneli)
```

**Çalışma şekli**

- Panelde yapılan her değişiklik önce sunucuya, sonra WebSocket ile oynatıcıya anında gider. Sayfayı yenilemeye gerek yoktur.
- Oynatıcı iki video katmanı kullanır. Bir öğe oynarken sıradaki öğe arka katmanda yüklenir. Geçiş 0,35 sn'lik bir çapraz geçişle yapılır, böylece siyah ekran ve takılma en aza iner. Liste bitince başa döner.
- Oynatıcı 2 sn'de bir durumunu sunucuya bildirir (kalp atışı). Panel bu sayede "şu an yayında" bilgisini ve ilerlemeyi gösterir.
- **Bekçi (launcher.py):**
  - Sunucu çökerse yeniden başlatır.
  - Tarayıcı kapanırsa ya da 60 sn boyunca kalp atışı gelmezse (donma) tarayıcıyı öldürüp yeniden açar.
  - Bekçinin kendisi de Windows Görev Zamanlayıcı veya systemd tarafından yeniden başlatılır.
- **Kalıcılık:**
  - Çalma listesi, sıra, logo, kayan yazı, ses ve "kaldığı öğe" bilgisi `data/state.json` dosyasında tutulur.
  - Dosya önce geçici bir dosyaya yazılır, `fsync` ile diske işlenir, sonra `os.replace` ile atomik olarak değiştirilir.
  - Bir önceki sürüm `state.json.bak` olarak saklanır. Ana dosya bozulursa otomatik olarak yedekten yüklenir.
- **Video uyumluluğu:**
  - Tarayıcı H.264, VP9 ve AV1 kodekli videoları oynatır.
  - AVI, WMV, HEVC gibi uyumsuz dosyalar yüklendiğinde arka planda ffmpeg ile H.264/AAC MP4'e çevrilir. Panelde yüzde olarak ilerleme görünür.
  - Yalnızca kabı uyumsuz olan dosyalar (örneğin H.264 içeren MKV) birkaç saniyede yeniden paketlenir, yeniden kodlanmaz.

## 2. Klasör yapısı

```
kiosksign/
├── launcher.py              # başlatıcı + bekçi (sunucu + kiosk tarayıcı)
├── config.json              # port, mDNS adı, tarayıcı yolu vb.
├── requirements.txt
├── server/
│   ├── main.py              # FastAPI: API, WebSocket, statik dosyalar, loglar
│   ├── state.py             # atomik JSON durum deposu
│   ├── media.py             # ffprobe/ffmpeg: analiz, dönüştürme, küçük resim
│   ├── net.py               # IP tespiti + mDNS (yayin.local)
│   ├── scheduler.py         # takvimli yayın zamanlayıcısı
│   └── config.py            # ortak yapılandırma ve klasörler
├── web/
│   ├── player.html/.css/.js # tam ekran oynatıcı (?preview=1 → panel içi canlı önizleme)
│   └── panel.html/.css/.js  # yönetim paneli
├── scripts/
│   ├── windows/  install.ps1 · start.bat · stop.bat · uninstall.ps1
│   └── linux/    install.sh  · kiosksign.service
├── tools/                   # (Windows) ffmpeg.exe / ffprobe.exe buraya konabilir
└── data/                    # çalışırken oluşur
    ├── media/  thumbs/  logo/  tmp/
    ├── logs/   server.log · launcher.log · *-console.log
    ├── browser-profile/     # kiosk tarayıcının ayrı profili
    └── state.json (+ .bak)
```

## 3. Gereksinimler

| Bileşen | Not |
|---|---|
| Python 3.10+ | Windows: python.org kurucusu, kurulumda **"Add python.exe to PATH"** işaretlenmeli |
| Google Chrome, Chromium veya Microsoft Edge | Windows 10/11'de Edge zaten yüklü; Chrome varsa o tercih edilir |
| ffmpeg (önerilir) | MKV/AVI dönüştürme, video süresi ve küçük resimler için. Yoksa MP4/WEBM/MOV yine oynar |

`config.json` alanları:

- `port`: varsayılan 8080.
- `mdns_hostname`: varsayılan `yayin`, yani adres `http://yayin.local:8080` olur.
- `browser`: boş bırakılırsa tarayıcı otomatik bulunur. İsterseniz tam yolunu yazabilirsiniz.
- `heartbeat_timeout`: oynatıcıdan bu kadar saniye kalp atışı gelmezse tarayıcı yeniden başlatılır. Varsayılan 60.
- `min_free_disk_mb`: diskte bundan az boş alan kalınca yükleme reddedilir.

---

## 4. Windows kurulumu (yayın PC'si)

1. **Python'u kurun** (https://www.python.org/downloads/). Kurulumda "Add python.exe to PATH" kutusunu işaretleyin.
2. **ffmpeg'i kurun** (önerilir). Komut İstemi'nde `winget install Gyan.FFmpeg` çalıştırın. Alternatif olarak `ffmpeg.exe` ve `ffprobe.exe` dosyalarını projenin `tools\` klasörüne kopyalayın.
3. Proje klasörünü kalıcı bir yere kopyalayın, örneğin `C:\KioskSign`.
4. **Başlat menüsü → "PowerShell" → sağ tık → Yönetici olarak çalıştır**, ardından:
   ```powershell
   cd C:\KioskSign
   Set-ExecutionPolicy -Scope Process Bypass
   .\scripts\windows\install.ps1          # farklı port için: -Port 80
   ```
   Betik şunları yapar:
   - sanal ortamı oluşturur ve bağımlılıkları kurar,
   - güvenlik duvarında TCP 8080 ve UDP 5353 portlarını açar,
   - ekran kapanmasını ve uykuyu kapatır,
   - oturum açılınca konsolsuz (`pythonw`) başlayan **KioskSign** görevini Görev Zamanlayıcı'ya kaydeder.
5. **Otomatik oturum açma.** Gece kapanıp sabah açılan PC'nin parola sormadan masaüstüne gelmesi gerekir:
   - `Win+R` → `netplwiz` → "Kullanıcıların bu bilgisayarı kullanmak için…" kutusunun işaretini kaldırın → parolayı girin.
   - Kutu görünmüyorsa: Ayarlar → Hesaplar → Oturum açma seçenekleri → "Windows Hello oturum açmayı zorunlu kıl" seçeneğini kapatın.
   - Alternatif olarak Microsoft'un ücretsiz **Sysinternals Autologon** aracını kullanabilirsiniz.
6. **Bildirimleri kapatın:** Ayarlar → Sistem → Bildirimler → kapalı (veya "Rahatsız etme": açık). Windows Update için Ayarlar → Windows Update → Etkin saatler bölümünden yayın saatlerini tanımlayın.
7. Şimdi başlatın: `Start-ScheduledTask -TaskName KioskSign` (ya da PC'yi yeniden başlatın).

| İşlem | Komut |
|---|---|
| Konsollu hata ayıklama | `scripts\windows\start.bat` |
| Durdurma | `scripts\windows\stop.bat` |
| Otomatik başlatmayı kaldırma | `scripts\windows\uninstall.ps1` (Yönetici) |
| Görev durumu | Görev Zamanlayıcı → "KioskSign" → Geçmiş |

> Kiosk penceresinden çıkmak için `Alt+F4` kullanın. Bekçi 10–20 sn içinde pencereyi yeniden açar. Tamamen durdurmak için `stop.bat` çalıştırın.

## 5. Linux kurulumu (Ubuntu / Debian / Mint)

1. Projeyi ev klasörünüze kopyalayın, örneğin `~/kiosksign`.
   - Ubuntu'daki snap paketli Chromium yalnızca ev klasörüne erişebilir. Bu yüzden `/opt` gibi bir yer yerine ev klasörünü kullanın. Ya da Google Chrome'un .deb paketini kurun.
2. Yayın kullanıcısıyla (sudo **olmadan**) çalıştırın:
   ```bash
   cd ~/kiosksign
   bash scripts/linux/install.sh            # systemd kullanıcı servisi
   # GNOME/KDE dışı masaüstü (XFCE, LXDE, Raspberry Pi OS): 
   bash scripts/linux/install.sh --desktop  # ~/.config/autostart girdisi
   ```
3. **Otomatik oturum açma:**
   - Ubuntu/GNOME: Ayarlar → Kullanıcılar → "Otomatik Oturum Aç" açık. Alternatif olarak `/etc/gdm3/custom.conf` dosyasına `AutomaticLoginEnable=true` ve `AutomaticLogin=kullanici` satırlarını ekleyin.
   - LightDM: `/etc/lightdm/lightdm.conf` dosyasına `autologin-user=kullanici` ekleyin.
   - Raspberry Pi: `raspi-config` → System → Boot/Auto Login → Desktop Autologin.
4. Şimdi başlatın: `systemctl --user start kiosksign`. Durumu görmek için `systemctl --user status kiosksign`, canlı logları izlemek için `journalctl --user -u kiosksign -f` kullanın.

Bu kurulumda üç katmanlı yeniden başlatma vardır:

- systemd servisi `Restart=always` ile çalışır, bekçi kapanırsa 5 sn sonra yeniden başlatır.
- Bekçi, sunucuyu ve tarayıcıyı ayrı ayrı izler.
- Oynatıcı sayfası, sunucu bağlantısı koparsa kendi kendine yeniden bağlanır.

> Wayland kullanan bazı sistemlerde tarayıcı imleci tam gizlenmeyebilir. Gerekirse `sudo apt install unclutter` kurun ya da oturum ekranında "Ubuntu on Xorg" seçin.

## 6. Yerel ağdan erişim ve test (adım adım)

1. **Adresi öğrenin.** Yayın PC'si açılınca ekranın sol üstünde 30 sn boyunca panel adresi görünür, örneğin `http://192.168.1.50:8080`. Çalma listesi boşken bu adres saatle birlikte sürekli görünür. Adres ayrıca şu yerlerden öğrenilebilir:
   - `data/logs/server.log` dosyasının başı,
   - konsollu başlatmada (`start.bat` / `python launcher.py`) çıkan büyük adres kutusu,
   - Windows'ta `ipconfig`, Linux'ta `hostname -I` komutu.
2. **Başka bir PC'den bağlanın.** Aynı ağdaki bir PC'nin, tabletin veya telefonun tarayıcısında şu adreslerden birini açın:
   - `http://192.168.1.50:8080`: her zaman çalışır.
   - `http://yayin.local:8080`: Windows 10/11, macOS, iOS ve Linux'ta (avahi ile) genelde çalışır. Bazı Android cihazlar ve kurumsal ağlar mDNS'i engeller. O durumda IP adresini kullanın.
3. **Bağlantı kontrolü.** Panelin sağ üstünde **Sunucu: Bağlı** ve **Oynatıcı: Çevrimiçi** rozetleri yeşil olmalı.
4. **Video testi.** Yayın sekmesinde kütüphaneye bir MP4 ve bir AVI/MKV sürükleyin.
   - Yükleme çubuğu dolunca dosya "İşleniyor %…" olarak görünür, ardından süresi ve küçük resmiyle "hazır" olur.
   - **+ Listeye** ile ikisini de çalma listesine ekleyin. Yayın ekranında oynamaya başlar ve "Şu an yayında" kartı güncellenir.
5. **Kontrol testi.**
   - ⏭ ve ⏮ düğmeleri öğe değiştirir, ⏸ duraklatır, ses kaydırıcısı sesi ayarlar.
   - Listedeki satırların sırasını sürükleyerek değiştirin. Yeni sıra bir sonraki geçişte uygulanır.
   - Bir satırdaki ▶ düğmesi o öğeye hemen atlar.
6. **Görsel testi.** Bir JPG/PNG ekleyin. Listede yanındaki kutuya ekranda kalma süresini (sn) yazın. Kutu boş kalırsa Sistem sekmesindeki varsayılan süre kullanılır.
7. **Logo testi.** Logo sekmesinde şeffaf bir PNG yükleyin. Köşe, boyut ve opaklık değişiklikleri ekrana anında yansır. Önizleme kutusu da konumu gösterir.
8. **Kayan yazı testi.** Kayan Yazı sekmesini açın.
   - Soldaki **Taslak Önizleme** yaptığınız her değişikliği anında gösterir. Bu değişiklikler **Kaydet ve Yayına Gönder**'e basana kadar yayına gitmez.
   - **Hazır temalar** tek tıkla görünümü değiştirir, mesajlara dokunmaz: Haber bandı, Kurumsal mavi, Sinema altyazısı, Konturlu yazı, Sarı uyarı, Yüzen kapsül, Zarif serif, Dijital saat.
   - **Görünüm ayarları:**
     - *Gösterim:* kayan yazı ya da sırayla değişen sabit altyazı, alt/üst konum, kenardan uzaklık, akış yönü, hız, boşluksuz akış, ayraç sembolü, geçiş efekti, hizalama.
     - *Yazı:* yazı tipi, kalınlık, boyut, harf aralığı, renk, italik, büyük harf, kontur, gölge.
     - *Bant:* tam bant, metne göre kutu ya da arka plansız; renk, opaklık, yükseklik, yan boşluk, köşe yuvarlaklığı, çerçeve/vurgu çizgisi.
     - *Etiket ve Saat:* solda "SON DAKİKA" gibi sabit bir etiket, sağda saat.
   - **Mesaj başına:** açma/kapama, sıralama, tüm mesaja tek renk, başlangıç/bitiş zamanı. Zamanı gelmeyen ya da süresi dolan mesaj kendiliğinden gizlenir.
   - **Biçimlendirme:** metni seçip **K** düğmesiyle `**kalın**`, **🎨** düğmesiyle `[#ffcc00]renkli[/]` yapabilirsiniz.
   - "Yayında" anahtarı yazıyı anında açıp kapatır.
9. **Acil duyuru testi.** Başlıktaki kırmızı **⚠ Acil Duyuru** düğmesine basın, bir şablon seçin ve **YAYINLA**'ya basın. Video duraklar ve tam ekran uyarı çıkar. **Normale Dön** ile yayın kaldığı yerden devam eder.
10. **Dayanıklılık testi.**
    - Yayın PC'sinde `Alt+F4` ile tarayıcıyı kapatın. Yaklaşık 15 sn içinde yeniden açılır.
    - PC'yi fişten çekip yeniden açın. Oturum otomatik açılır, sistem kendiliğinden başlar ve listede kaldığı öğeden devam eder.
    - Sistem sekmesindeki **Kayıtlar** bölümünde "Başlatıcı / bekçi" logunda bu olayları görebilirsiniz.
11. **Canlı önizleme.** Yayın sekmesinin üstündeki **Canlı Önizleme**, yayın ekranında oynayan öğeyi aynı anda gösterir (aynı öğe, aynı saniye, duraklatma durumu).
    - **⛶ Tam ekran** düğmesi ya da önizlemeye çift tıklama tam ekrana geçirir. Çıkmak için Esc'ye basın.
    - Önizleme varsayılan olarak sessizdir. **🔇/🔊** düğmesi yalnız sizin tarayıcınızdaki sesi açar.
    - **✕** düğmesi önizlemeyi gizler; zayıf cihazlarda kaynak tasarrufu sağlar.
12. **Ayrı ön izleme.** Herhangi bir cihazda `http://<ip>:8080/player` açarak yayının bir kopyasını izleyebilirsiniz. Ana ekran sayılmaz ve bekçiyi etkilemez. Sesli otomatik oynatma tarayıcı tarafından engellenirse ekrana bir kez tıklayın.

## 6a. Ekran ayarı (alt/üst kısım görünmüyorsa)

Panelde **Ekran** sekmesini açın.

1. **▦ Test desenini göster** düğmesine basın. Yayın ekranında kırmızı bir çerçeve, sarı köşe işaretleri ve "ÜST / ALT / SOL / SAĞ" kenar yazıları belirir.
2. Görünmeyen kenarın kaydırıcısını, o kenardaki yazı tam görünene kadar artırın. Hızlı ayar için **TV taşması %2,5 / %5** ve **Alt +0,5** düğmeleri var. Video, logo, kayan yazı ve acil duyuru birlikte bu alanın içine sığdırılır.
3. İşiniz bitince test desenini kapatın. Desen, sistem yeniden başlayınca kendiliğinden kapanır.

Aynı sekmedeki diğer ayarlar:

- **Ekran yönü:** dikey monitörler için 90° ve 270°, ters monitörler için 180°.
- **Sığdırma:** tamamını göster, alanı doldur ya da esnet.
- **Boşluk rengi:** kenar boşluklarının rengi.
- **Ölçülen değerler:** yayın ekranının bildirdiği çözünürlük, pencere boyutu ve Windows ölçekleme oranı da bu sekmede görünür.

> Asıl sebep çoğunlukla TV'nin "overscan" özelliğidir. TV menüsünde **Ekrana Sığdır / Just Scan / Tam Piksel / 16:9 Orijinal** seçeneği varsa onu açmak en temiz çözümdür; o zaman kenar boşluğuna gerek kalmaz. Windows'ta ayrıca Ayarlar → Sistem → Ekran bölümünde "(Önerilen)" çözünürlüğün seçili olduğunu kontrol edin.

## 6b. Takvimli yayın

Panelde **Takvim** sekmesini açıp **+ Yeni takvim**'e basın.

- **Tekrar:** tek sefer (tarih + saat), her gün ya da haftanın seçili günleri.
- **Başlarken:**
  - *Hemen başla:* oynayan videoyu keser.
  - *Oynayan video bitince başla:* araya girmez, mevcut video bitince başlar.
- **Oynatma:**
  - *Belirli sayıda tur:* listeyi N kez oynatır ve biter.
  - *Bitiş saatine kadar döngü:* listeyi o saate kadar tekrar eder.
- **İçerik:** kütüphaneden videolar ya da görseller, sırasıyla. Görseller için ekranda kalma süresi verilebilir.

Takvim bitince normal çalma listesi **kesildiği videodan ve saniyeden** devam eder. "Oynayan video bitince" modunda ise sıradaki videodan devam eder.

Sekmede ayrıca şunlar bulunur:

- **Önümüzdeki 7 gün** listesi; çakışan takvimler ⚠ ile işaretlenir. Sonra başlayan takvim öncekini keser.
- **▶ Şimdi oynat:** takvimi hemen deneme amaçlı başlatır.
- **Durdur ve normal yayına dön:** çalan takvimli yayını sonlandırır.

Takvimler şöyle çalışır:

- **Saat kaynağı:** saatler yayın PC'sinin saatine göredir. Sekmenin altında bu saat görünür.
- **Geç açılan PC:** PC planlanan saatten sonra açılırsa, takvim en fazla **10 dakika** gecikmeyle yine başlar. Daha eskiyse o seferlik atlanır.
- **Oynatıcı kapalıysa:** oynatıcı kapalı ya da donmuşsa sunucu, beklenen süre dolduktan sonra takvimi kendiliğinden kapatır. Böylece yayın takvimde takılı kalmaz.

### DHCP ile IP değişmesine karşı

- `http://yayin.local:8080` adı IP değişse de çalışır. mDNS kaydı her 30 sn'de bir yenilenir.
- Kalıcı çözüm olarak modem/router arayüzünde yayın PC'sinin MAC adresine **DHCP rezervasyonu (sabit IP)** tanımlayın. Böylece adres hiç değişmez.
- Bir cihazdaki eski adres çalışmazsa yayın ekranına bakın. Çalma listesi boşken ya da açılışta yeni adres görünür. Panelde Sistem → "Ekranda adresi göster" düğmesi de adresi ekrana getirir.

## 7. Sorun giderme

| Belirti | Çözüm |
|---|---|
| Diğer PC'den panel açılmıyor | Yayın PC'sinde `http://localhost:8080` açılıyor mu, kontrol edin. Açılıyorsa sorun güvenlik duvarındadır: `install.ps1`'i Yönetici olarak yeniden çalıştırın. Ağ profili "Ortak" olabilir; kurallar tüm profillere açılır. Misafir Wi-Fi ağları cihazların birbirine erişimini engeller. |
| `yayin.local` açılmıyor | IP adresini kullanın. mDNS UDP 5353 portunu kullanır ve bazı ağlarda engellidir. |
| Video "Hata" durumunda | ffmpeg kurulu değildir ya da dosya bozuktur. Sistem sekmesinde ffmpeg durumuna ve loglara bakın. |
| Yayında ses yok | Ses kaydırıcısını ve 🔇 düğmesini kontrol edin. Kiosk modunda `--autoplay-policy` bayrağı sesi açar. Normal tarayıcıda ekrana bir tık gerekir. |
| Tarayıcı bulunamadı | `config.json` içindeki `"browser"` alanına tam yolu yazın, örneğin `"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"`. |
| Port kullanımda | `config.json` içinde `port` değerini değiştirip `install.ps1 -Port <yeni>` komutunu yeniden çalıştırın. Linux'ta port değişince `ufw` kuralını da güncelleyin. |

Log dosyaları `data/logs/` klasöründedir: `server.log` (olaylar), `launcher.log` (bekçi), `server-console.log` (sunucu çıktısı/hata dökümü). Bu loglar panelde Sistem → Kayıtlar bölümünden de okunabilir.

## 8. Yedekleme ve taşıma

`data/` klasörünü kopyalamak yeterlidir. Medya, ayarlar ve çalma listesi bu klasördedir. Başka bir PC'ye taşırken projeyi ve `data/` klasörünü kopyalayıp kurulum betiğini yeniden çalıştırın.

## 9. API özeti (otomasyon için)

| Yöntem | Yol | Açıklama |
|---|---|---|
| GET | `/api/state` · `/api/status` · `/api/info` · `/api/health` | durum, oynatıcı, ağ/disk, sağlık |
| POST | `/api/media/upload` (multipart `files`) | medya yükleme |
| DELETE | `/api/media/{id}` | medya silme |
| PUT | `/api/playlist?screen=ID` `[{media_id, duration?, uid?}]` | çalma listesini tümüyle ayarla (`screen` yoksa ana ekran) |
| POST | `/api/control` `{cmd: play\|pause\|toggle\|next\|prev\|goto\|restart\|reload\|identify, uid?, screen?}` | anlık kontrol (`screen`: ekran kimliği, `"all"` hepsi, yoksa ana ekran) |
| PUT | `/api/player` `{volume, muted, default_image_duration, show_ip_on_start}` | oynatma ayarları |
| POST/PUT/DELETE | `/api/logo/upload` · `/api/logo` | logo |
| PUT | `/api/ticker` | kayan yazı (tüm nesne) |
| PUT | `/api/display?screen=ID` `{margin_top, margin_bottom, margin_left, margin_right, rotation, fit, bg, test_pattern}` | ekran alanı |
| PUT | `/api/schedules` (tüm liste) · POST `/api/schedules/{id}/run` · POST `/api/schedule-run/stop` | takvimli yayın |
| PUT | `/api/emergency` `{active, title, message, bg, color, blink}` | acil duyuru |
| GET/POST | `/api/screens` · PUT/DELETE `/api/screens/{id}` · POST `/api/screens/{id}/copy` `{from}` | ek ekranlar (çoklu ekran) |
| GET | `/api/logs?name=server\|launcher` | log kuyruğu |

Örnek: `curl -X POST http://yayin.local:8080/api/control -H "Content-Type: application/json" -d "{\"cmd\":\"next\"}"`

## 10. Yeni özellikler (sürüm 1.1)

### 10.1 Haftalık yemek listesi
Panelde **Yemek Listesi** sekmesi: her güne satır satır yemek yazın, sağdaki önizlemede ekranın nasıl görüneceğini anında görün, **Kaydet ve Yayına Gönder** ile ekrana gönderin. Yemek değişirse yalnız o satırı düzeltip yeniden kaydetmeniz yeter. Hafta başlangıcı girilirse günlerin tarihi ve **BUGÜN** vurgusu görünür; **Sonraki haftaya geç** tarihi 7 gün ilerletip listeyi temizler. 4 renk teması, hafta sonu seçeneği, günlük özel not (ör. tatil) ve dikey ekran desteği vardır. Liste, medya kütüphanesinde "Haftalık Yemek Listesi" öğesi olarak durur; çalma listesine ve takvimli yayına diğer içerikler gibi eklenir.

### 10.2 Sunum → video (+ arka plan müziği)
**Sunum → Video** sekmesinde PPTX/PPT/PPSX/ODP/PDF yükleyin; slayt süresi, geçiş efekti, kalite ve müziği seçin. PowerPoint'te slayt başına "otomatik ilerleme" süresi tanımlıysa o süreler kullanılır. Hazır video medya kütüphanesine eklenir. Müzik videonun süresine uyarlanır (kısaysa döngü, uzunsa kesme, başta/sonda yumuşak geçiş).
- **Gereksinim:** LibreOffice (PPTX için; Windows: `winget install TheDocumentFoundation.LibreOffice`), ffmpeg, `pip install -r requirements.txt` (PyMuPDF). LibreOffice yoksa sunumu PowerPoint'ten PDF olarak kaydedip yükleyebilirsiniz.
- **Müzik:** 3 sözsüz örnek parça hazır gelir (`assets/music`, `tools/generate_samples.py` ile sentezlendi; telifsizdir). **Kendi müziğinizi yükleyin** düğmesiyle MP3/WAV/M4A/OGG/FLAC ekleyebilirsiniz.
- API: `POST /api/slides/convert`, `DELETE /api/slides/jobs/{id}`, `POST /api/music/upload`, `DELETE /api/music/{id}`, `PUT /api/menu`.

### 10.3 Sürüm 1.2 notları
- **Yemek listesi düzenleri:** *Bugün + sonraki günler* (varsayılan, 1–5 gün, büyük yazı), *günleri tek tek sırayla* ve *tüm hafta*. Kayan yazı varsa liste onun üstünde kalır.
- **İki kayan yazı:** Kayan Yazı sekmesinde "Kayan yazı 1 / 2" seçilir; ikisi de yayındaysa aynı kenarda üst üste dizilir (`PUT /api/ticker2`).
- **Sabit mini canlı ekran:** Ekran Önizlemesi olmayan sekmelerde (ve Yayın sekmesinde büyük önizleme görünümden çıkınca) sağ altta küçük bir canlı ekran durur; – ile küçültülür, ✕ ile kapatılır.
- Sistem sekmesinde imza satırı eklendi.

### 10.4 Sürüm 1.3 notları
- **İkinci monitör:** Sistem → Oynatma Ayarları → "Yayın hangi monitörde açılsın?". Seçim değişince başlatıcı tarayıcıyı o monitörde yeniden açar.
- **Ses bozulması:** Tarayıcı her gün `config.json` içindeki `daily_restart_at` saatinde (varsayılan 04:00) otomatik yenilenir. Sistem sekmesindeki "Tarayıcıyı baştan aç" düğmesiyle elle de yenilenebilir.


### 10.5 Sürüm 1.4 notları: bilgi kutusu
- **Sekme:** Bilgi Kutusu. Açma/kapama, köşe, boyut, opaklık, tema, kart süresi, veri yenileme süresi (varsayılan 15 dk) ve şehir.
- **Servisler:** hava (Open-Meteo), döviz + altın (Currency-api, yedek: Frankfurter), kripto (CoinGecko, yedek: Currency-api), namaz vakitleri (Aladhan, Diyanet yöntemi `method=13`). Hiçbiri anahtar istemez.
- **Altın:** Ons fiyatından hesaplanır (gram = ons ÷ 31,1035). Çeyrek altın 1,75 g × 22 ayar ≈ 1,603 g saf altın kabul edilir. Kuyumcu fiyatından farklı olabilir.
- **Hata durumu:** Servis çalışmazsa son başarılı veri gösterilir, hata Bilgi Kutusu sekmesindeki "Veri Durumu" tablosunda ve `data/logs` içinde görünür.
- **API'ler:** `PUT /api/info`, `GET /api/info/geocode?q=`, `POST /api/info/refresh`.

### 10.6 Sürüm 1.5 notları: kayan yazıda otomatik saat ve hava
- **Kayan Yazı → Otomatik Saat ve Hava:** "Saat 14:30 · 20 Aralık Pazar" ve "Kütahya 3°C, Yağmurlu · Yarın 4°/0° Kapalı" mesajları kendiliğinden eklenir. Şehir, Bilgi Kutusu sekmesindeki şehirdir. Bilgi Kutusu kapalı olsa da hava verisi çekilir.
- **Döngü:** "Kaç dakikada bir görünsün" 0 ise mesajlar sürekli akar. 10 yazılırsa her 10 dakikada bir (saat başından itibaren hizalı) "her seferinde kaç saniye" boyunca görünür, sonra yalnızca normal mesajlar kalır. Hiç normal mesaj yoksa o aralıkta bant gizlenir.
- **Yer tutucular:** Mesaj metnine `{saat}` ve `{tarih}` yazılırsa saniyede bir güncellenir.

### 10.7 Sürüm 1.6 notları: açılır küçük kutu
- **Kayan Yazı → Etiket ve Saat → "Açılır küçük kutu":** Etiketin ya da saatin hemen üstünde (üst bantta altında) küçük bir kutu açılır ve saat/tarih ve/veya hava durumunu gösterir. Kutunun rengi etiket/saat rengiyle aynıdır.
- **Ayarlar:** içerik (saat ve hava sırayla / yalnız saat / yalnız hava), taraf (sağ: saatin üstü, sol: etiketin üstü), "kaç dakikada bir" ve "kaç saniye açık kalsın". Zamanlama saat başından hizalıdır (ör. 5 dk: :00, :05, :10…).
- Hava verisi Bilgi Kutusu sekmesindeki şehirden gelir.

![Açılır kutu](docs/screenshots/8-acilir-kutu.png)

- **Saat nerede görünsün (1.6.1):** "Sağda saat göster" açıkken "Saat nerede görünsün?" seçilir: *Sağda sabit* (her zaman) ya da *Yalnız açılır kutuda* (sabit saat gizlenir, saat ve tarih belli aralıklarla açılır kutuda görünür).

### 10.8 Sürüm 1.7 notları: tam ekran bilgi slaytı
- **Bilgi Kutusu → Tam Ekran Yayın:** "Çalma listesine ekle" ile "Bilgi Ekranı" kütüphaneye ve listeye girer; diğer içeriklerle sırayla tam ekran gösterilir. Süre ayrı ayarlanır (varsayılan 20 sn), liste satırından da değiştirilebilir.
- Açık olan kartların hepsi tek ekranda ızgara düzeninde görünür (1–5 kart, yazı boyutu otomatik uyar). Tam ekran slayt ekrandayken köşe kutusu gizlenir. Köşe kutusu kapalı olsa da slayt için veri çekilir.

![Tam ekran bilgi slaytı](docs/screenshots/9-bilgi-tam-ekran.png)

### 10.9 Sürüm 1.8 notları: 3 / 5 / 7 / 10 günlük tahmin
- **Bilgi Kutusu → Tam Ekran Yayın → "Hava tahmini kaç gün gösterilsin?"** 3, 5, 7 veya 10 gün seçilir (Open-Meteo en fazla 16 gün verir). Veri seçime göre çekilir (`forecast_days` = seçilen gün + 1).
- 3 günden fazlasında tam ekran slaytta hava kartı üstte geniş bir şerit olur, diğer kartlar altında tek satırda dizilir. Köşe kutusu her zaman 3 günü gösterir.

![10 günlük tahmin](docs/screenshots/10-bilgi-10-gun.png)

### 10.10 Sürüm 2.0 notları: çoklu ekran
Her ekran kendi çalma listesini, ekran ayarını (kenar boşlukları, döndürme, sığdırma, test deseni) ve sesini kullanır. Ekran sayısı ana ekran dışında en fazla 12'dir.

**Ekran ekleme**
1. Panelde **Ekranlar** sekmesi → **+ Ekran ekle**. Ekrana ad verin (ör. "Lobi", "Kantin").
2. Ekranı gösterecek yolu seçin:
   - **Bu bilgisayarın başka monitörü:** karttaki "Bu bilgisayarda aç" kutusunu işaretleyip monitörü seçin. Başlatıcı her ekran için ayrı, tam ekran bir tarayıcı penceresi açar ve çökerse yeniden başlatır.
   - **Ağdaki başka cihaz (TV, mini PC, tablet):** karttaki adresi (`http://SUNUCU:8080/player?screen=2`) o cihazın tarayıcısında açın. Tam ekran için F11 kullanın.
3. **Listeyi düzenle** ile o ekranı seçin. Üstteki ekran seçici (birden çok ekran varsa görünür) Yayın, Ekran Ayarı ve Sunum → Video sekmelerinin hangi ekran için çalıştığını belirler. Canlı önizleme de seçili ekranı gösterir.
4. Başka bir ekranın listesinden başlamak için **Ana ekranın listesini kopyala**; ekranları ayırt etmek için **Kimliklendir**.

**Ortak ve ayrı olanlar**
- Ekrana özel: çalma listesi, ekran ayarı (boşluk/döndürme/sığdırma/zemin/test deseni), ses ve sessiz, monitör seçimi.
- Tüm ekranlarda ortak: logo, kayan yazılar, bilgi kutusu ve bilgi/yemek slaytlarının içeriği, acil duyuru, müzik kütüphanesi, medya kütüphanesi.
- Yalnız ana ekranı etkiler: takvimli yayın ve kaldığı yerden devam özelliği. Ek ekranlar varsayılan olarak sessiz başlar.
- Günlük yenileme ve "Tarayıcıyı baştan aç" tüm yerel ekran pencerelerini yeniler.

**Güncelleme ve geri dönüş:** 1.8.0'dan geçişte `data/state.json` otomatik uyumlu olur (ek ekran yoksa davranış öncekiyle aynıdır). Eski sürüme dönmek için `main` dalını veya v1.8.0 etiketini kullanın.

**Bilinen sınırlar:** Gerçek çoklu monitör ve Windows kurulumu geliştirici ortamında denenemedi; ilk kurulumda monitör sıralamasını (Monitör 1, 2…) kontrol edin.

### 10.11 Sürüm 2.1 notları: modern arayüz
- Panelin sağ üstündeki **Klasik | Modern** anahtarı arayüzü değiştirir. Seçim tarayıcıda hatırlanır; varsayılan **Klasik**'tir, yani mevcut kullanım değişmez.
- Adresle de seçilebilir: `http://SUNUCU:8080/panel?ui=modern` veya `?ui=klasik`. Telefondaki ve bilgisayardaki panel ayrı ayrı seçilebilir.
- Modern tasarım: masaüstünde sol menü, telefonda yatay hap biçimli sekmeler; yumuşak köşeli kartlar, turkuaz vurgu rengi, **Tema** düğmesiyle açık/koyu.
- Tüm işlevler (ekranlar, çalma listesi, ön izleme…) iki arayüzde aynıdır; fark yalnız `web/panel-modern.css` dosyasındadır. Klasik tasarım `web/panel.css` olarak değişmemiştir.
