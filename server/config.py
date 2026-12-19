"""Ortak yapılandırma: config.json okunur, eksik anahtarlar varsayılanlarla tamamlanır."""
import json
import os
import sys
from pathlib import Path

FROZEN = bool(getattr(sys, "frozen", False))
# ROOT: yazılabilir klasör (config.json, data/). Paketli (exe) sürümde exe'nin yanı.
ROOT = Path(sys.executable).resolve().parent if FROZEN else Path(__file__).resolve().parent.parent
# BUNDLE: programla gelen salt-okunur dosyalar (web/, assets/). Paketli sürümde PyInstaller klasörü.
BUNDLE = Path(getattr(sys, "_MEIPASS", ROOT)) if FROZEN else ROOT
CONFIG_PATH = ROOT / "config.json"

DEFAULTS = {
    "host": "0.0.0.0",            # tüm ağ arayüzlerinden erişim
    "port": 8080,
    "mdns_enabled": True,
    "mdns_hostname": "yayin",     # -> http://yayin.local:8080
    "data_dir": "data",
    "browser": "",                # boş = otomatik bul (Chrome / Chromium / Edge)
    "browser_extra_args": [],
    "player_path": "/player?main=1",
    "heartbeat_timeout": 60,      # oynatıcıdan bu kadar saniye ses gelmezse tarayıcı yeniden başlatılır
    "daily_restart_at": "04:00",  # tarayıcı her gün bu saatte yenilenir (ses bozulmasına karşı); "" = kapalı
    "min_free_disk_mb": 500,      # bunun altında yüklemeler reddedilir
}


def load_config() -> dict:
    cfg = dict(DEFAULTS)
    if CONFIG_PATH.exists():
        try:
            cfg.update(json.loads(CONFIG_PATH.read_text(encoding="utf-8-sig")))
        except Exception as exc:  # bozuk config yayını durdurmasın
            print(f"[uyarı] config.json okunamadı, varsayılanlar kullanılıyor: {exc}")
    else:
        try:
            CONFIG_PATH.write_text(json.dumps(DEFAULTS, indent=2, ensure_ascii=False), encoding="utf-8")
        except OSError:
            pass
    if os.environ.get("SCREENSIGN_PORT"):
        cfg["port"] = int(os.environ["SCREENSIGN_PORT"])
    cfg["port"] = int(cfg["port"])
    return cfg


CFG = load_config()

DATA = (ROOT / CFG["data_dir"]).resolve()
MEDIA_DIR = DATA / "media"
THUMB_DIR = DATA / "thumbs"
LOGO_DIR = DATA / "logo"
LOG_DIR = DATA / "logs"
TMP_DIR = DATA / "tmp"
MUSIC_DIR = DATA / "music"          # arka plan müzikleri (örnekler + yüklenenler)
WORK_DIR = DATA / "slides_work"     # sunum → video dönüştürme geçici çalışma klasörü
ASSETS_DIR = BUNDLE / "assets"        # programla birlikte gelen örnek müzikler
STATE_PATH = DATA / "state.json"
WEB_DIR = BUNDLE / "web"

for _d in (DATA, MEDIA_DIR, THUMB_DIR, LOGO_DIR, LOG_DIR, TMP_DIR, MUSIC_DIR, WORK_DIR):
    _d.mkdir(parents=True, exist_ok=True)
