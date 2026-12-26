"""Kalıcı durum deposu (JSON) — ani elektrik kesintisine dayanıklı atomik yazma.

Yazma sırası:
  1) state.json.tmp dosyasına yaz + flush + fsync
  2) mevcut state.json -> state.json.bak (yedek) kopyala
  3) os.replace(tmp, state.json)  (işletim sistemi düzeyinde atomik)
Okurken state.json bozuksa state.json.bak, o da yoksa varsayılanlar kullanılır.
"""
import copy
import json
import logging
import os
import shutil
import threading
import time
from pathlib import Path

log = logging.getLogger("kiosksign")

DEFAULT_STATE = {
    "version": 1,
    "media": {},        # id -> medya kaydı
    "playlist": [],     # [{uid, media_id, duration}]  (ana ekran)
    "screens": [],      # ek ekranlar: {id, name, local, monitor, volume, muted, playlist, display}
    "logo": {
        "file": None,
        "enabled": True,
        "position": "top-right",   # top-left | top-right | bottom-left | bottom-right
        "size": 12,                # ekran genişliğinin %'si
        "opacity": 0.9,
        "margin": 2,               # kenar boşluğu, ekran genişliğinin %'si
    },
    "ticker": {
        "enabled": False,
        "mode": "scroll", "position": "bottom", "offset": 0, "direction": "left", "speed": 120,
        "seamless": True, "separator": "   •   ", "static_seconds": 6, "static_effect": "fade",
        "align": "center",
        "font_family": "sans", "font_size": 4.5, "font_weight": 600, "italic": False, "uppercase": False,
        "letter_spacing": 0, "color": "#ffffff", "outline_width": 0, "outline_color": "#000000",
        "shadow": True,
        "band_style": "full", "bg_color": "#000000", "bg_opacity": 0.7, "padding": 0.3, "margin_x": 0,
        "radius": 0, "border_width": 0, "border_color": "#ffffff",
        "label_enabled": False, "label_text": "DUYURU", "label_bg": "#d10000", "label_color": "#ffffff",
        "clock_enabled": False, "clock_seconds": False,
        "auto_time": False,       # kayan yazıya otomatik "Saat 14:30 · 20 Aralık Pazar" mesajı ekle
        "auto_weather": False,    # kayan yazıya otomatik hava durumu mesajı ekle (şehir: Bilgi Kutusu)
        "auto_every": 0,          # 0 = sürekli | N = her N dakikada bir görünür
        "auto_for": 30,           # "her N dakikada bir" seçiliyken kaç saniye görünür
        "clock_where": "fixed",   # fixed = sağda sabit | popup = yalnız açılır kutuda
        "popup_enabled": False,   # etiket/saat alanının yanında açılır küçük kutu (saat / hava)
        "popup_content": "both",  # both | time | weather
        "popup_side": "right",    # right | left
        "popup_every": 5,         # dakikada bir açılır
        "popup_for": 10,          # saniye açık kalır
        "messages": [],            # [{id, text, enabled, color, start, end}]
    },
    "emergency": {
        "active": False,
        "title": "ACİL DUYURU",
        "message": "",
        "bg": "#b00020",
        "color": "#ffffff",
        "blink": True,
    },
    "player": {
        "volume": 0.8,
        "muted": False,
        "default_image_duration": 10,
        "show_ip_on_start": True,
        "resume_index": 0,
        "monitor": 0,           # 0 = ana ekran, 1.. = sıradaki monitör
        "screen_name": "Ana ekran",
        "restart_token": 0,     # artınca başlatıcı tarayıcıyı yeniden açar
    },
    "display": {
        "margin_top": 0, "margin_bottom": 0, "margin_left": 0, "margin_right": 0,  # % (TV taşmasına karşı)
        "rotation": 0,             # 0 | 90 | 180 | 270 (dikey ekranlar)
        "fit": "contain",          # contain | cover | fill
        "bg": "#000000",
        "test_pattern": False,
    },
    "menu": {           # haftalık yemek listesi (bkz. web/menu.js)
        "title": "Haftalık Yemek Listesi",
        "subtitle": "",
        "week_start": "",           # YYYY-MM-DD (Pazartesi); boşsa yalnızca gün adları gösterilir
        "theme": "dark",            # dark | light | green | warm
        "slide_seconds": 20,        # çalma listesinde ekranda kalma süresi
        "highlight_today": True,
        "view": "focus",            # focus = bugün + sonraki günler (büyük) | week = tüm hafta | cycle = günleri tek tek döndür
        "days_count": 2,            # focus düzeninde kaç gün (1-5)
        "cycle_seconds": 8,         # cycle düzeninde her günün süresi
        "weekend": "auto",          # auto = yalnız yemek girilmişse | always | never
        "footer": "Afiyet olsun!",
        "days": [{"items": [], "note": ""} for _ in range(7)],   # 0 = Pazartesi … 6 = Pazar
    },
    "info": {           # köşe bilgi kutusu: hava durumu, kur, altın, kripto, namaz vakitleri (bkz. server/info.py)
        "enabled": False,
        "position": "top-right",    # top-left | top-right | bottom-left | bottom-right
        "size": 1.0,                # 0.6 – 2.0
        "theme": "dark",            # dark | light
        "opacity": 0.92,
        "rotate_seconds": 8,        # kartlar arasında dönme süresi
        "refresh_minutes": 15,
        "forecast_days": 3,         # tam ekran slaytta bugünden sonraki kaç gün gösterilsin: 3 | 5 | 7 | 10
        "slide_seconds": 20,        # tam ekran bilgi slaytı çalma listesinde ne kadar kalsın
        "city": {"name": "İstanbul", "lat": 41.0138, "lon": 28.9497, "tz": "Europe/Istanbul"},
        "cards": {"weather": True, "fx": True, "gold": True, "crypto": False, "prayer": False},
        "currencies": ["USD", "EUR", "GBP"],
    },
    "info_data": {"weather": None, "fx": None, "gold": None, "crypto": None, "prayer": None, "errors": {}, "updated": 0},
    "music": {},        # arka plan müzikleri: id -> {id, name, filename, duration, size, builtin, credit}
    "video_jobs": {},   # sunum → video işleri: id -> {id, name, status, progress, ...}
    "schedules": [],    # takvimli yayınlar (bkz. server/scheduler.py)
    "schedule_run": None,   # şu an çalan takvimli yayın
    "trash": [],        # silinemeyen (kilitli) dosyalar, sonra tekrar denenir
}

# İkinci kayan yazı: birincinin üst üste yığılan kopyası (aynı ayarlar, ayrı mesajlar)
DEFAULT_STATE["ticker2"] = {**copy.deepcopy(DEFAULT_STATE["ticker"]), "stack": "away"}


def _merge(defaults, data):
    out = copy.deepcopy(defaults)
    if not isinstance(data, dict):
        return out
    for k, v in data.items():
        if k in out and isinstance(out[k], dict) and isinstance(v, dict) and k != "media":
            out[k] = _merge(out[k], v)
        else:
            out[k] = v
    return out


class Store:
    def __init__(self, path: Path):
        self.path = Path(path)
        self.bak = self.path.with_name(self.path.name + ".bak")
        self.tmp = self.path.with_name(self.path.name + ".tmp")
        self.lock = threading.RLock()
        self.data = self._load()

    def _load(self):
        for p in (self.path, self.bak):
            if p.exists():
                try:
                    with open(p, "r", encoding="utf-8") as f:
                        data = json.load(f)
                    if p == self.bak:
                        log.warning("state.json okunamadı; yedekten (state.json.bak) geri yüklendi")
                    return _merge(DEFAULT_STATE, data)
                except Exception as exc:
                    log.error("Durum dosyası bozuk (%s): %s", p.name, exc)
        return copy.deepcopy(DEFAULT_STATE)

    def save(self):
        with self.lock:
            payload = json.dumps(self.data, ensure_ascii=False, indent=1)
            with open(self.tmp, "w", encoding="utf-8") as f:
                f.write(payload)
                f.flush()
                os.fsync(f.fileno())
            if self.path.exists():
                try:
                    shutil.copy2(self.path, self.bak)
                except OSError:
                    pass
            # Windows'ta antivirüs vb. anlık kilit koyabilir: birkaç kez dene
            for attempt in range(5):
                try:
                    os.replace(self.tmp, self.path)
                    break
                except PermissionError:
                    if attempt == 4:
                        raise
                    time.sleep(0.2)
            if hasattr(os, "O_DIRECTORY"):  # POSIX: klasör girdisini de diske işle
                try:
                    fd = os.open(str(self.path.parent), os.O_DIRECTORY)
                    try:
                        os.fsync(fd)
                    finally:
                        os.close(fd)
                except OSError:
                    pass

    def update(self, fn, save=True):
        """fn(data) durumu yerinde değiştirir; ardından atomik kaydedilir."""
        with self.lock:
            result = fn(self.data)
            if save:
                self.save()
            return result

    def snapshot(self):
        with self.lock:
            return copy.deepcopy(self.data)

    def get_media(self, mid):
        with self.lock:
            m = self.data["media"].get(mid)
            return copy.deepcopy(m) if m else None
