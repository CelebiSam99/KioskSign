"""KioskSign — yerel ağ dijital tabela sunucusu (FastAPI).

Çalıştırma (geliştirme):  python -m uvicorn server.main:app --host 0.0.0.0 --port 8080
Normal kullanımda launcher.py bu sunucuyu ve tam ekran oynatıcıyı birlikte başlatır.
"""
import asyncio
import copy
import json
import logging
import os
import shutil
import socket
import threading
import time
import uuid
from contextlib import asynccontextmanager
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import List, Optional

from fastapi import Body, FastAPI, File, Form, HTTPException, Request, UploadFile, WebSocket
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import media as M
from . import music as MU
from . import scheduler as SCH
from . import slides as SL
from .config import (CFG, DATA, LOG_DIR, LOGO_DIR, MEDIA_DIR, MUSIC_DIR, STATE_PATH, THUMB_DIR, TMP_DIR, WEB_DIR,
                     WORK_DIR)
from .net import MDNS, get_ips
from .state import DEFAULT_STATE, Store

VERSION = "2.1.0"
log = logging.getLogger("kiosksign")


def setup_logging():
    if log.handlers:
        return
    log.setLevel(logging.INFO)
    fmt = logging.Formatter("%(asctime)s [%(levelname)s] %(message)s", "%Y-%m-%d %H:%M:%S")
    fh = RotatingFileHandler(LOG_DIR / "server.log", maxBytes=1_000_000, backupCount=5, encoding="utf-8")
    fh.setFormatter(fmt)
    log.addHandler(fh)
    sh = logging.StreamHandler()
    sh.setFormatter(fmt)
    log.addHandler(sh)


setup_logging()
store = Store(STATE_PATH)
mdns = MDNS(CFG["mdns_hostname"], CFG["port"], CFG["mdns_enabled"])
STARTED = time.time()


def new_id(n=10):
    return uuid.uuid4().hex[:n]


# ---------------------------------------------------------------- çoklu ekran
MAIN = "main"            # ana ekran: state["playlist"], state["display"], takvim vb.
MAX_SCREENS = 12         # ana ekran dışındaki ek ekran sayısı sınırı


def find_screen(s, sid):
    return next((x for x in s.get("screens", []) if x["id"] == sid), None)


def screen_view(snap, sid):
    """Bir oynatıcının/önizlemenin göreceği durum. Ana ekran her şeyi görür; ek ekranlar kendi çalma listesi,
    ekran ayarı ve ses ayarıyla görür. Logo, kayan yazı, bilgi kutusu, acil duyuru, yemek listesi ortaktır."""
    if sid == MAIN:
        return snap
    scr = find_screen(snap, sid)
    v = dict(snap)
    v["screen_id"] = sid
    v["schedule_run"] = None            # takvimli yayın yalnız ana ekranda
    if not scr:
        v["playlist"] = []
        v["screen_missing"] = True
        return v
    v["playlist"] = scr["playlist"]
    v["display"] = scr["display"]
    v["screen_name"] = scr["name"]
    v["player"] = {**snap["player"], "volume": scr.get("volume", 1.0), "muted": scr.get("muted", True),
                   "resume_index": 0}
    return v


# ---------------------------------------------------------------- WebSocket merkezi
class Hub:
    def __init__(self):
        self.players = {}       # ws -> bilgi (screen, main, kiosk, ...)
        self.panels = set()
        self.previews = {}      # ws -> ekran kimliği (panel içindeki canlı önizlemeler)
        self.loop = None
        self.main_last_seen = None
        self.screen_seen = {}   # ekran kimliği -> tam ekran (kiosk) oynatıcıdan son haber zamanı
        self.screen_names = {MAIN: "Ana ekran"}

    def sync_screens(self):
        snap = store.snapshot()
        names = {MAIN: snap["player"].get("screen_name") or "Ana ekran"}
        for x in snap["screens"]:
            names[x["id"]] = x["name"]
        self.screen_names = names
        for sid in list(self.screen_seen):
            if sid not in names:
                self.screen_seen.pop(sid, None)

    async def send(self, ws, msg):
        try:
            await asyncio.wait_for(ws.send_text(json.dumps(msg, ensure_ascii=False)), 5)
        except Exception:
            pass

    async def broadcast(self, msg, players=True, panels=True):
        targets = (list(self.players) if players else []) + \
                  (list(self.panels) + list(self.previews) if panels else [])
        if targets:
            await asyncio.gather(*(self.send(w, msg) for w in targets))

    async def push_state(self):
        snap = store.snapshot()
        jobs = [self.send(ws, {"type": "state", "state": screen_view(snap, i["screen"])}) for ws, i in list(self.players.items())]
        jobs += [self.send(ws, {"type": "state", "state": screen_view(snap, sid)}) for ws, sid in list(self.previews.items())]
        jobs += [self.send(ws, {"type": "state", "state": snap}) for ws in list(self.panels)]
        if jobs:
            await asyncio.gather(*jobs)

    async def push_status(self):
        await self.broadcast({"type": "status", "status": status_payload()}, players=False)

    async def command(self, cmd, screen=None, **kw):
        targets = [ws for ws, i in self.players.items() if screen in (None, "all") or i["screen"] == screen]
        if targets:
            await asyncio.gather(*(self.send(w, {"type": "cmd", "cmd": cmd, **kw}) for w in targets))

    def push_state_threadsafe(self):
        if self.loop and not self.loop.is_closed():
            asyncio.run_coroutine_threadsafe(self.push_state(), self.loop)


hub = Hub()
worker = M.MediaWorker(store, hub.push_state_threadsafe)
slides_worker = SL.SlidesWorker(store, hub.push_state_threadsafe)


def status_payload():
    infos = list(hub.players.values())

    def pick(sid):
        c = [i for i in infos if i["screen"] == sid]
        return next((i for i in c if i["kiosk"]), None) or (c[0] if c else None)

    main = pick(MAIN)
    screens = {}
    for sid, name in hub.screen_names.items():
        c = [i for i in infos if i["screen"] == sid]
        one = pick(sid)
        screens[sid] = {"id": sid, "name": name, "online": bool(c), "kiosk": any(i["kiosk"] for i in c),
                        "count": len(c), "ip": one["ip"] if one else None,
                        "status": one["status"] if one else None}
    return {
        "player_online": bool(infos),
        "main_online": any(i["main"] for i in infos),
        "player_count": len(infos),
        "player": None if not main else {
            "ip": main["ip"], "main": main["main"], "ua": main["ua"],
            "connected": main["connected"], "status": main["status"],
        },
        "screens": screens,
        "server_time": time.time(),
    }


# ---------------------------------------------------------------- yaşam döngüsü
def _purge_trash():
    """Önceden kilitli olduğu için silinemeyen dosyaları tekrar silmeyi dene."""
    snap = store.snapshot()["trash"]
    if not snap:
        return
    left = []
    for p in snap:
        try:
            Path(p).unlink(missing_ok=True)
        except OSError:
            left.append(p)
    if left != snap:
        store.update(lambda s: s.__setitem__("trash", left))


async def _housekeeping():
    while True:
        await asyncio.sleep(30)
        try:
            await asyncio.to_thread(_purge_trash)
        except Exception as exc:
            log.debug("Çöp temizliği: %s", exc)


async def _info_loop():
    from . import info
    while True:
        try:
            await asyncio.to_thread(info.refresh, store, hub.push_state_threadsafe)
        except Exception as exc:
            log.warning("Bilgi kutusu döngüsü: %s", exc)
        await asyncio.sleep(60)


def banner():
    ips = get_ips()
    port = CFG["port"]
    lines = ["", "=" * 62, "  YAYIN SİSTEMİ ÇALIŞIYOR — Yönetim paneli adresleri:"]
    for ip in ips or ["(ağ bağlantısı bulunamadı)"]:
        lines.append(f"     http://{ip}:{port}")
    if CFG["mdns_enabled"]:
        lines.append(f"     {mdns.url}   (mDNS)")
    lines += ["=" * 62, ""]
    for l in lines:
        log.info(l)


@asynccontextmanager
async def lifespan(app):
    hub.loop = asyncio.get_running_loop()
    log.info("Sunucu başlatılıyor (sürüm %s, veri klasörü: %s)", VERSION, DATA)
    if not M.FFMPEG:
        log.warning("ffmpeg bulunamadı: MKV/AVI dönüştürme ve küçük resimler devre dışı.")
    # Yarım kalan işleri ve kayıp dosyaları kontrol et
    ensure_menu_media()
    snap = store.snapshot()
    for mid, m in snap["media"].items():
        if m["kind"] in ("menu", "info"):
            continue
        if not (MEDIA_DIR / m["filename"]).exists():
            store.update(lambda s, mid=mid: s["media"][mid].update(status="error", error="Dosya diskte yok"))
        elif m.get("status") == "processing":
            worker.enqueue(mid)
    for f in TMP_DIR.glob("*"):
        try:
            f.unlink()
        except OSError:
            pass
    worker.start()
    # Yarım kalan sunum → video işleri (sunucu kapandıysa) hata olarak işaretlenir; çalışma klasörü temizlenir
    def _fail_jobs(s):
        for j in s["video_jobs"].values():
            if j["status"] in ("queued", "converting", "rendering", "encoding"):
                j.update(status="error", error="Sunucu yeniden başladı; işlem yarıda kaldı", stage="Hata", progress=None)
    store.update(_fail_jobs)
    shutil.rmtree(WORK_DIR, ignore_errors=True)
    WORK_DIR.mkdir(parents=True, exist_ok=True)
    await asyncio.to_thread(MU.install_samples, store)
    slides_worker.start()
    mdns.start()
    await asyncio.to_thread(_purge_trash)
    store.update(lambda s: s["display"].__setitem__("test_pattern", False))   # test deseni açılışta kapalı
    hk = asyncio.create_task(_housekeeping())
    sch_task = asyncio.create_task(_scheduler_loop())
    hub.sync_screens()
    info_task = asyncio.create_task(_info_loop())
    banner()
    yield
    info_task.cancel()
    hk.cancel()
    sch_task.cancel()
    worker.stop()
    slides_worker.stop()
    await asyncio.to_thread(mdns.stop)
    log.info("Sunucu durduruldu")


app = FastAPI(title="KioskSign", version=VERSION, lifespan=lifespan)


@app.middleware("http")
async def no_cache_ui(request: Request, call_next):
    resp = await call_next(request)
    p = request.url.path
    if p.startswith("/static") or p in ("/panel", "/player", "/") or p.startswith("/api"):
        resp.headers["Cache-Control"] = "no-cache"
    return resp


# ---------------------------------------------------------------- sayfalar
@app.get("/")
async def root():
    return RedirectResponse("/panel")


@app.get("/panel")
async def panel_page():
    return FileResponse(WEB_DIR / "panel.html")


@app.get("/favicon.ico", include_in_schema=False)
async def favicon():
    return FileResponse(WEB_DIR / "icons" / "kiosksign.ico")


@app.get("/player")
async def player_page():
    return FileResponse(WEB_DIR / "player.html")


app.mount("/static", StaticFiles(directory=WEB_DIR), name="static")
app.mount("/media", StaticFiles(directory=MEDIA_DIR), name="media")
app.mount("/thumbs", StaticFiles(directory=THUMB_DIR), name="thumbs")
app.mount("/logo", StaticFiles(directory=LOGO_DIR), name="logo")
app.mount("/music", StaticFiles(directory=MUSIC_DIR), name="music")


# ---------------------------------------------------------------- bilgi / sağlık
@app.get("/api/health")
async def health():
    age = None if hub.main_last_seen is None else round(time.time() - hub.main_last_seen, 1)
    now = time.time()
    return {"ok": True, "uptime": round(now - STARTED), "main_player_age": age,
            "players": len(hub.players),
            "screen_ages": {sid: round(now - ts, 1) for sid, ts in hub.screen_seen.items()}}


@app.get("/api/state")
async def get_state():
    return store.snapshot()


@app.get("/api/status")
async def get_status():
    return status_payload()


@app.get("/api/info")
async def info():
    ips = get_ips()
    port = CFG["port"]
    du = shutil.disk_usage(DATA)
    snap = store.snapshot()
    return {
        "version": VERSION,
        "hostname": socket.gethostname(),
        "ips": ips,
        "port": port,
        "urls": [f"http://{ip}:{port}" for ip in ips],
        "mdns": mdns.status(),
        "disk": {"total": du.total, "used": du.used, "free": du.free},
        "library_size": sum(m.get("size") or 0 for m in snap["media"].values()),
        "library_count": len(snap["media"]),
        "ffmpeg": bool(M.FFMPEG),
        "ffprobe": bool(M.FFPROBE),
        "slides": SL.capabilities(),
        "data_dir": str(DATA),
        "uptime": round(time.time() - STARTED),
    }


@app.get("/api/logs")
async def logs(name: str = "server", lines: int = 300):
    if name not in ("server", "launcher"):
        raise HTTPException(400, "Geçersiz log adı")
    p = LOG_DIR / f"{name}.log"
    if not p.exists():
        return PlainTextResponse("(henüz kayıt yok)")
    with open(p, "rb") as f:
        f.seek(0, os.SEEK_END)
        size = f.tell()
        f.seek(max(0, size - 256_000))
        data = f.read().decode("utf-8", "replace")
    return PlainTextResponse("\n".join(data.splitlines()[-max(10, min(lines, 3000)):]))


# ---------------------------------------------------------------- medya
def _copy_upload(fobj, dst: Path):
    fobj.seek(0)
    with open(dst, "wb") as out:
        shutil.copyfileobj(fobj, out, 1024 * 1024)
        out.flush()
        os.fsync(out.fileno())


@app.post("/api/media/upload")
async def upload_media(files: List[UploadFile] = File(...)):
    free_mb = shutil.disk_usage(DATA).free / 1e6
    if free_mb < CFG["min_free_disk_mb"]:
        raise HTTPException(507, f"Diskte yeterli boş alan yok ({free_mb:.0f} MB).")
    added, rejected = [], []
    for f in files:
        name = os.path.basename(f.filename or "dosya")
        ext = Path(name).suffix.lower()
        kind = M.kind_of(ext)
        if not kind:
            rejected.append({"name": name, "reason": "Desteklenmeyen dosya türü"})
            continue
        mid = new_id()
        dst = MEDIA_DIR / f"{mid}{ext}"
        try:
            await asyncio.to_thread(_copy_upload, f.file, dst)
        except Exception as exc:
            dst.unlink(missing_ok=True)
            rejected.append({"name": name, "reason": f"Kaydedilemedi: {exc}"})
            continue
        entry = {
            "id": mid, "kind": kind, "original_name": name, "filename": dst.name,
            "size": dst.stat().st_size, "created": time.time(), "status": "processing",
            "duration": None, "width": None, "height": None, "thumb": None,
            "error": None, "warning": None, "progress": None,
        }
        store.update(lambda s: s["media"].__setitem__(mid, entry))
        worker.enqueue(mid)
        added.append(mid)
        log.info("Yüklendi: %s (%.1f MB)", name, entry["size"] / 1e6)
    await hub.push_state()
    return {"added": added, "rejected": rejected}


@app.delete("/api/media/{mid}")
async def delete_media(mid: str):
    m = store.get_media(mid)
    if not m:
        raise HTTPException(404, "Medya bulunamadı")
    if m["kind"] in ("menu", "info"):
        raise HTTPException(400, "Bu özel öğe silinemez; çalma listesinden çıkarabilirsiniz")

    def fn(s):
        s["media"].pop(mid, None)
        s["playlist"] = [p for p in s["playlist"] if p["media_id"] != mid]
        for scr in s["screens"]:
            scr["playlist"] = [p for p in scr["playlist"] if p["media_id"] != mid]
        for sc in s["schedules"]:
            sc["items"] = [i for i in sc["items"] if i["media_id"] != mid]
    store.update(fn)
    await hub.push_state()          # önce oynatıcı bıraksın
    await asyncio.sleep(0.5)
    paths = [MEDIA_DIR / m["filename"]]
    if m.get("thumb"):
        paths.append(THUMB_DIR / m["thumb"])
    locked = []
    for p in paths:
        try:
            p.unlink(missing_ok=True)
        except OSError:
            locked.append(str(p))   # Windows'ta açık dosya; sonra tekrar denenecek
    if locked:
        store.update(lambda s: s["trash"].extend(locked))
    log.info("Silindi: %s", m["original_name"])
    return {"ok": True}


# ---------------------------------------------------------------- çalma listesi
class PlaylistItem(BaseModel):
    uid: Optional[str] = None
    media_id: str
    duration: Optional[float] = None


def _need_screen(screen):
    if screen != MAIN and not find_screen(store.snapshot(), screen):
        raise HTTPException(404, "Ekran bulunamadı")


@app.put("/api/playlist")
async def put_playlist(items: List[PlaylistItem], screen: str = MAIN):
    _need_screen(screen)

    def fn(s):
        out, seen = [], set()
        for it in items:
            if it.media_id not in s["media"]:
                continue
            uid = it.uid if it.uid and it.uid not in seen else new_id(8)
            seen.add(uid)
            d = it.duration
            if d is not None:
                d = max(1.0, min(86400.0, float(d)))
            out.append({"uid": uid, "media_id": it.media_id, "duration": d})
        if screen == MAIN:
            s["playlist"] = out
        else:
            find_screen(s, screen)["playlist"] = out
        return len(out)
    n = store.update(fn)
    log.info("Çalma listesi güncellendi (%s, %d öğe)", screen, n)
    await hub.push_state()
    return {"ok": True, "count": n}


# ---------------------------------------------------------------- logo
@app.post("/api/logo/upload")
async def upload_logo(file: UploadFile = File(...)):
    ext = Path(file.filename or "").suffix.lower()
    if ext not in M.LOGO_EXT:
        raise HTTPException(400, "Logo için PNG, WEBP, JPG, SVG veya GIF yükleyin.")
    name = f"logo-{new_id(6)}{ext}"
    await asyncio.to_thread(_copy_upload, file.file, LOGO_DIR / name)
    old = store.snapshot()["logo"].get("file")
    store.update(lambda s: s["logo"].update(file=name))
    if old:
        try:
            (LOGO_DIR / old).unlink(missing_ok=True)
        except OSError:
            pass
    log.info("Logo yüklendi: %s", file.filename)
    await hub.push_state()
    return {"ok": True, "file": name}


class LogoSettings(BaseModel):
    enabled: Optional[bool] = None
    position: Optional[str] = None
    size: Optional[float] = Field(None, ge=1, le=60)
    opacity: Optional[float] = Field(None, ge=0, le=1)
    margin: Optional[float] = Field(None, ge=0, le=20)


@app.put("/api/logo")
async def put_logo(body: LogoSettings):
    data = body.model_dump(exclude_none=True)
    if "position" in data and data["position"] not in ("top-left", "top-right", "bottom-left", "bottom-right"):
        raise HTTPException(400, "Geçersiz konum")
    store.update(lambda s: s["logo"].update(data))
    await hub.push_state()
    return {"ok": True}


@app.delete("/api/logo")
async def delete_logo():
    old = store.snapshot()["logo"].get("file")
    store.update(lambda s: s["logo"].update(file=None))
    await hub.push_state()
    if old:
        try:
            (LOGO_DIR / old).unlink(missing_ok=True)
        except OSError:
            store.update(lambda s: s["trash"].append(str(LOGO_DIR / old)))
    log.info("Logo silindi")
    return {"ok": True}


# ---------------------------------------------------------------- kayan yazı
class TickerMessage(BaseModel):
    id: Optional[str] = None
    text: str = ""
    enabled: bool = True
    color: str = ""          # boş = genel yazı rengi
    start: str = ""          # "YYYY-MM-DDTHH:MM" (yerel saat) — boş = hemen
    end: str = ""            # boş = süresiz


class Ticker(BaseModel):
    enabled: bool = False
    # gösterim
    mode: str = "scroll"                 # scroll | static
    position: str = "bottom"             # bottom | top
    offset: float = Field(0, ge=0, le=45)          # kenardan uzaklık (vh)
    direction: str = "left"              # left = sağdan sola, right = soldan sağa
    speed: float = Field(120, ge=10, le=1500)
    seamless: bool = True                # boşluksuz sürekli akış
    separator: str = "   •   "
    static_seconds: float = Field(6, ge=1, le=600)
    static_effect: str = "fade"          # fade | slide | none
    align: str = "center"                # left | center | right
    # yazı
    font_family: str = "sans"
    font_size: float = Field(4.5, ge=1, le=20)
    font_weight: int = Field(600, ge=100, le=900)
    italic: bool = False
    uppercase: bool = False
    letter_spacing: float = Field(0, ge=0, le=0.5)
    color: str = "#ffffff"
    outline_width: float = Field(0, ge=0, le=8)
    outline_color: str = "#000000"
    shadow: bool = True
    # bant
    band_style: str = "full"             # full | box | none
    bg_color: str = "#000000"
    bg_opacity: float = Field(0.7, ge=0, le=1)
    padding: float = Field(0.3, ge=0, le=2)        # em
    margin_x: float = Field(0, ge=0, le=30)        # vw
    radius: float = Field(0, ge=0, le=60)          # px
    border_width: float = Field(0, ge=0, le=12)
    border_color: str = "#ffffff"
    # etiket ve saat
    label_enabled: bool = False
    label_text: str = "DUYURU"
    label_bg: str = "#d10000"
    label_color: str = "#ffffff"
    clock_enabled: bool = False
    clock_seconds: bool = False
    auto_time: bool = False
    auto_weather: bool = False
    auto_every: int = Field(0, ge=0, le=240)
    auto_for: int = Field(30, ge=5, le=600)
    clock_where: str = "fixed"
    popup_enabled: bool = False
    popup_content: str = "both"
    popup_side: str = "right"
    popup_every: int = Field(5, ge=1, le=240)
    popup_for: int = Field(10, ge=3, le=120)
    messages: List[TickerMessage] = []
    stack: str = "away"                  # yalnız 2. yazı: away = 1. yazının dışında | edge = kenarda


TICKER_ENUMS = {
    "mode": ("scroll", "static"), "position": ("bottom", "top"), "direction": ("left", "right"),
    "static_effect": ("fade", "slide", "none"), "align": ("center", "left", "right"),
    "font_family": ("sans", "serif", "mono", "condensed", "rounded", "display"),
    "band_style": ("full", "box", "none"), "stack": ("away", "edge"),
    "clock_where": ("fixed", "popup"), "popup_content": ("both", "time", "weather"), "popup_side": ("right", "left"),
}


def _clean_ticker(body: Ticker):
    data = body.model_dump()
    for k, allowed in TICKER_ENUMS.items():
        if data[k] not in allowed:
            data[k] = allowed[0]
    data["label_text"] = data["label_text"][:40]
    data["separator"] = data["separator"][:20]
    for msg in data["messages"]:
        msg["id"] = msg["id"] or new_id(8)
        msg["text"] = msg["text"][:2000]
    return data


@app.put("/api/ticker")
async def put_ticker(body: Ticker):
    data = _clean_ticker(body)
    store.update(lambda s: s.__setitem__("ticker", data))
    log.info("Kayan yazı 1 güncellendi (%s, %d mesaj)", "aktif" if data["enabled"] else "pasif", len(data["messages"]))
    await hub.push_state()
    if data.get("auto_weather") or (data.get("popup_enabled") and data.get("popup_content") in ("both", "weather")):
        threading.Thread(target=_info_now, daemon=True).start()
    return {"ok": True}


@app.put("/api/ticker2")
async def put_ticker2(body: Ticker):
    data = _clean_ticker(body)
    store.update(lambda s: s.__setitem__("ticker2", data))
    log.info("Kayan yazı 2 güncellendi (%s, %d mesaj)", "aktif" if data["enabled"] else "pasif", len(data["messages"]))
    await hub.push_state()
    if data.get("auto_weather") or (data.get("popup_enabled") and data.get("popup_content") in ("both", "weather")):
        threading.Thread(target=_info_now, daemon=True).start()
    return {"ok": True}


# ---------------------------------------------------------------- acil duyuru
class Emergency(BaseModel):
    active: bool
    title: str = ""
    message: str = ""
    bg: str = "#b00020"
    color: str = "#ffffff"
    blink: bool = True


@app.put("/api/emergency")
async def put_emergency(body: Emergency):
    data = body.model_dump()
    was = store.snapshot()["emergency"]["active"]
    store.update(lambda s: s.__setitem__("emergency", data))
    if data["active"] and not was:
        log.warning("ACİL DUYURU YAYINDA: %s — %s", data["title"], data["message"][:120].replace("\n", " / "))
    elif was and not data["active"]:
        log.warning("Acil duyuru sona erdi, normal yayına dönüldü")
    await hub.push_state()
    return {"ok": True}


# ---------------------------------------------------------------- ekran ayarları
class DisplaySettings(BaseModel):
    margin_top: Optional[float] = Field(None, ge=0, le=30)
    margin_bottom: Optional[float] = Field(None, ge=0, le=30)
    margin_left: Optional[float] = Field(None, ge=0, le=30)
    margin_right: Optional[float] = Field(None, ge=0, le=30)
    rotation: Optional[int] = None
    fit: Optional[str] = None
    bg: Optional[str] = None
    test_pattern: Optional[bool] = None


@app.put("/api/display")
async def put_display(body: DisplaySettings, screen: str = MAIN):
    _need_screen(screen)
    data = body.model_dump(exclude_none=True)
    if "rotation" in data and data["rotation"] not in (0, 90, 180, 270):
        raise HTTPException(400, "Döndürme 0, 90, 180 veya 270 olmalı")
    if "fit" in data and data["fit"] not in ("contain", "cover", "fill"):
        raise HTTPException(400, "Geçersiz sığdırma modu")
    store.update(lambda s: (s["display"] if screen == MAIN else find_screen(s, screen)["display"]).update(data))
    if set(data) - {"test_pattern"}:
        log.info("Ekran ayarları güncellendi (%s): %s", screen, data)
    await hub.push_state()
    return {"ok": True}


# ---------------------------------------------------------------- takvimli yayın
class SchedItem(BaseModel):
    media_id: str
    duration: Optional[float] = Field(None, ge=1, le=86400)


class Schedule(BaseModel):
    id: Optional[str] = None
    name: str = "Takvimli yayın"
    enabled: bool = True
    items: List[SchedItem] = []
    repeat: str = "once"            # once | daily | weekly
    date: str = ""                  # YYYY-MM-DD (once)
    time: str = "12:00"             # HH:MM
    days: List[int] = []            # 0 = Pazartesi … 6 = Pazar
    start_mode: str = "now"         # now | after_current
    play: str = "count"             # count | until
    count: int = Field(1, ge=1, le=100)
    until: str = ""                 # HH:MM
    last_fired: Optional[str] = None


@app.put("/api/schedules")
async def put_schedules(items: List[Schedule]):
    old = {x["id"]: x for x in store.snapshot()["schedules"]}
    out = []
    for sc in items:
        d = sc.model_dump()
        d["id"] = d["id"] or new_id(8)
        d["name"] = (d["name"] or "Takvimli yayın")[:80]
        d["repeat"] = d["repeat"] if d["repeat"] in ("once", "daily", "weekly") else "once"
        d["start_mode"] = d["start_mode"] if d["start_mode"] in ("now", "after_current") else "now"
        d["play"] = d["play"] if d["play"] in ("count", "until") else "count"
        d["days"] = sorted({x for x in d["days"] if 0 <= x <= 6})
        d["items"] = [i for i in d["items"]]
        prev = old.get(d["id"])
        # Zaman değiştiyse eski "çalındı" işareti geçersiz; değişmediyse koru (aynı gün iki kez çalmasın)
        if prev and all(prev.get(k) == d.get(k) for k in ("repeat", "date", "time", "days")):
            d["last_fired"] = prev.get("last_fired")
        else:
            d["last_fired"] = None
        out.append(d)
    store.update(lambda s: s.__setitem__("schedules", out))
    log.info("Takvim güncellendi (%d kayıt)", len(out))
    await hub.push_state()
    return {"ok": True}


async def start_run(sch, occ_key, reason):
    import datetime as dt
    snap = store.snapshot()
    run = SCH.build_run(sch, snap, dt.datetime.now(), occ_key)

    def fn(s):
        for x in s["schedules"]:
            if x["id"] == sch["id"] and not occ_key.startswith("manual"):
                x["last_fired"] = occ_key
        if run:
            s["schedule_run"] = run
    store.update(fn)
    if not run:
        log.warning("Takvim '%s' başlatılamadı: oynatılabilir video yok", sch.get("name"))
        return False
    prev = snap.get("schedule_run")
    if prev:
        log.warning("Takvimli yayın '%s' yerine '%s' başladı", prev["name"], run["name"])
    log.info("TAKVİMLİ YAYIN BAŞLADI: %s (%s, %d öğe)", run["name"], reason, len(run["items"]))
    await hub.push_state()
    return True


async def end_run(reason):
    run = store.snapshot()["schedule_run"]
    if not run:
        return
    store.update(lambda s: s.__setitem__("schedule_run", None))
    log.info("Takvimli yayın bitti: %s — %s", run["name"], reason)
    await hub.push_state()


async def _scheduler_loop():
    import datetime as dt
    while True:
        try:
            snap = store.snapshot()
            run = snap.get("schedule_run")
            if run and time.time() > (run.get("expected_end") or 0):
                await end_run("süre doldu" if run.get("play") == "until" else "güvenlik süresi aşıldı")
            for sch, key in SCH.due_schedules(snap, dt.datetime.now()):
                await start_run(sch, key, "zamanı geldi")
        except Exception:
            log.exception("Zamanlayıcı hatası")
        await asyncio.sleep(5)


@app.post("/api/schedules/{sid}/run")
async def run_schedule_now(sid: str):
    sch = next((x for x in store.snapshot()["schedules"] if x["id"] == sid), None)
    if not sch:
        raise HTTPException(404, "Takvim kaydı bulunamadı")
    if not await start_run(sch, f"manual{int(time.time())}", "elle başlatıldı"):
        raise HTTPException(400, "Bu kayıtta oynatılabilir video yok")
    return {"ok": True}


@app.post("/api/schedule-run/stop")
async def stop_run():
    await end_run("elle durduruldu")
    return {"ok": True}


# ---------------------------------------------------------------- yemek listesi
MENU_THEMES = ("dark", "light", "green", "warm")


def ensure_menu_media():
    """Yemek listesi, kütüphanede her zaman bulunan özel bir öğedir (id: 'menu')."""
    def fn(s):
        if "menu" not in s["media"]:
            s["media"]["menu"] = {
                "id": "menu", "kind": "menu", "original_name": "Haftalık Yemek Listesi", "filename": "",
                "size": 0, "created": time.time(), "status": "ready", "duration": None,
                "width": None, "height": None, "thumb": None, "error": None, "warning": None, "progress": None,
            }
        if "info" not in s["media"]:
            s["media"]["info"] = {
                "id": "info", "kind": "info", "original_name": "Bilgi Ekranı (hava, kur, namaz)", "filename": "",
                "size": 0, "created": time.time(), "status": "ready", "duration": None,
                "width": None, "height": None, "thumb": None, "error": None, "warning": None, "progress": None,
            }
    store.update(fn)


class MenuDay(BaseModel):
    items: List[str] = []
    note: str = ""


class Menu(BaseModel):
    title: str = "Haftalık Yemek Listesi"
    subtitle: str = ""
    week_start: str = ""
    theme: str = "dark"
    slide_seconds: float = Field(20, ge=3, le=3600)
    highlight_today: bool = True
    view: str = "focus"
    days_count: int = Field(2, ge=1, le=5)
    cycle_seconds: float = Field(8, ge=3, le=120)
    weekend: str = "auto"
    footer: str = ""
    days: List[MenuDay] = []


@app.put("/api/menu")
async def put_menu(body: Menu):
    import datetime as dt
    data = body.model_dump()
    data["title"] = data["title"][:80]
    data["subtitle"] = data["subtitle"][:120]
    data["footer"] = data["footer"][:120]
    if data["theme"] not in MENU_THEMES:
        data["theme"] = "dark"
    if data["view"] not in ("focus", "week", "cycle"):
        data["view"] = "focus"
    if data["weekend"] not in ("auto", "always", "never"):
        data["weekend"] = "auto"
    if data["week_start"]:
        try:
            dt.date.fromisoformat(data["week_start"])
        except ValueError:
            data["week_start"] = ""
    days = data["days"][:7]
    while len(days) < 7:
        days.append({"items": [], "note": ""})
    for d in days:
        d["items"] = [x.strip()[:90] for x in d["items"] if x and x.strip()][:12]
        d["note"] = d["note"][:80]
    data["days"] = days
    store.update(lambda s: s.__setitem__("menu", data))
    log.info("Yemek listesi güncellendi (%d gün dolu)", sum(1 for d in days if d["items"]))
    await hub.push_state()
    return {"ok": True}


# ---------------------------------------------------------------- arka plan müziği
@app.post("/api/music/upload")
async def upload_music(files: List[UploadFile] = File(...)):
    free_mb = shutil.disk_usage(DATA).free / 1e6
    if free_mb < CFG["min_free_disk_mb"]:
        raise HTTPException(507, f"Diskte yeterli boş alan yok ({free_mb:.0f} MB).")
    added, rejected = [], []
    for f in files:
        name = os.path.basename(f.filename or "muzik")
        try:
            e = await asyncio.to_thread(MU.add_uploaded, store, f.file, name)
            added.append(e["id"])
            log.info("Müzik yüklendi: %s", name)
        except ValueError as exc:
            rejected.append({"name": name, "reason": str(exc)})
        except Exception as exc:
            rejected.append({"name": name, "reason": f"Kaydedilemedi: {exc}"})
    await hub.push_state()
    return {"added": added, "rejected": rejected}


@app.delete("/api/music/{mid}")
async def delete_music(mid: str):
    try:
        ok = MU.remove(store, mid)
    except PermissionError as exc:
        raise HTTPException(400, str(exc))
    if not ok:
        raise HTTPException(404, "Müzik bulunamadı")
    await hub.push_state()
    return {"ok": True}


# ---------------------------------------------------------------- sunum → video
@app.post("/api/slides/convert")
async def slides_convert(
    file: UploadFile = File(...),
    seconds: float = Form(8),
    use_timings: bool = Form(True),
    fade: float = Form(0.8),
    resolution: str = Form("1080"),
    music_id: str = Form(""),
    music_volume: float = Form(30),
    add_to_playlist: bool = Form(False),
    title: str = Form(""),
    screen: str = Form("main"),
):
    free_mb = shutil.disk_usage(DATA).free / 1e6
    if free_mb < CFG["min_free_disk_mb"]:
        raise HTTPException(507, f"Diskte yeterli boş alan yok ({free_mb:.0f} MB).")
    name = os.path.basename(file.filename or "sunum")
    ext = Path(name).suffix.lower()
    if ext not in SL.SLIDE_EXT:
        raise HTTPException(400, "Desteklenmeyen dosya. PPTX, PPT, PPSX, ODP veya PDF yükleyin.")
    if music_id and music_id not in store.snapshot()["music"]:
        raise HTTPException(400, "Seçilen müzik bulunamadı")
    jid = new_id()
    wd = WORK_DIR / jid
    wd.mkdir(parents=True, exist_ok=True)
    safe = f"sunum{ext}"
    await asyncio.to_thread(_copy_upload, file.file, wd / safe)
    job = {
        "id": jid, "name": name, "title": title.strip()[:80], "source": safe, "status": "queued", "stage": "Sırada…",
        "progress": 0, "error": None, "created": time.time(), "media_id": None, "slides": None, "duration": None,
        "options": {
            "seconds": max(1.0, min(600.0, seconds)), "use_timings": use_timings,
            "fade": max(0.0, min(3.0, fade)), "resolution": resolution if resolution in SL.RES else "1080",
            "music_id": music_id or "", "music_volume": max(0.0, min(100.0, music_volume)),
            "add_to_playlist": add_to_playlist, "screen": screen,
        },
    }
    def fn(s):
        s["video_jobs"][jid] = job
        # eski bitmiş kayıtları sınırla
        done = sorted((j for j in s["video_jobs"].values() if j["status"] in ("done", "error", "cancelled")),
                      key=lambda j: j["created"])
        for j in done[:-8]:
            s["video_jobs"].pop(j["id"], None)
    store.update(fn)
    slides_worker.enqueue(jid)
    log.info("Sunum → video kuyruğa alındı: %s", name)
    await hub.push_state()
    return {"ok": True, "id": jid}


@app.delete("/api/slides/jobs/{jid}")
async def slides_job_delete(jid: str):
    job = store.snapshot()["video_jobs"].get(jid)
    if not job:
        raise HTTPException(404, "İş bulunamadı")
    if job["status"] in ("queued", "converting", "rendering", "encoding"):
        slides_worker.cancel(jid)
        store.update(lambda s: s["video_jobs"][jid].update(status="cancelled", stage="İptal ediliyor…"))
    else:
        store.update(lambda s: s["video_jobs"].pop(jid, None))
    await hub.push_state()
    return {"ok": True}


# ---------------------------------------------------------------- oynatıcı ayarları / kontrol
class PlayerSettings(BaseModel):
    volume: Optional[float] = Field(None, ge=0, le=1)
    muted: Optional[bool] = None
    default_image_duration: Optional[float] = Field(None, ge=1, le=86400)
    show_ip_on_start: Optional[bool] = None
    monitor: Optional[int] = Field(None, ge=0, le=8)


@app.put("/api/player")
async def put_player(body: PlayerSettings, screen: str = MAIN):
    _need_screen(screen)
    data = body.model_dump(exclude_none=True)
    if screen != MAIN:          # ek ekranlarda yalnız ses ayarı ekrana özeldir
        data = {k: v for k, v in data.items() if k in ("volume", "muted")}
        store.update(lambda s: find_screen(s, screen).update(data))
    else:
        store.update(lambda s: s["player"].update(data))
    await hub.push_state()
    return {"ok": True}


# ---------------------------------------------------------------- bilgi kutusu (hava / kur / altın / kripto / namaz)
class InfoCity(BaseModel):
    name: str = Field(..., max_length=80)
    lat: float = Field(..., ge=-90, le=90)
    lon: float = Field(..., ge=-180, le=180)
    tz: str = Field("", max_length=60)


class InfoCards(BaseModel):
    weather: Optional[bool] = None
    fx: Optional[bool] = None
    gold: Optional[bool] = None
    crypto: Optional[bool] = None
    prayer: Optional[bool] = None


class InfoSettings(BaseModel):
    enabled: Optional[bool] = None
    position: Optional[str] = None
    theme: Optional[str] = None
    size: Optional[float] = Field(None, ge=0.5, le=2.5)
    opacity: Optional[float] = Field(None, ge=0.3, le=1)
    rotate_seconds: Optional[float] = Field(None, ge=3, le=120)
    refresh_minutes: Optional[int] = Field(None, ge=5, le=240)
    slide_seconds: Optional[float] = Field(None, ge=3, le=600)
    forecast_days: Optional[int] = None
    city: Optional[InfoCity] = None
    cards: Optional[InfoCards] = None
    currencies: Optional[list[str]] = None


INFO_CURRENCIES = {"USD", "EUR", "GBP", "CHF", "SAR", "JPY", "AUD", "CAD", "RUB", "AZN"}


@app.put("/api/info")
async def put_info(body: InfoSettings):
    data = body.model_dump(exclude_none=True)
    if "position" in data and data["position"] not in ("top-left", "top-right", "bottom-left", "bottom-right"):
        raise HTTPException(400, "Geçersiz konum")
    if "theme" in data and data["theme"] not in ("dark", "light"):
        raise HTTPException(400, "Geçersiz tema")
    if "forecast_days" in data and data["forecast_days"] not in (3, 5, 7, 10):
        raise HTTPException(400, "Tahmin günü 3, 5, 7 veya 10 olmalı")
    if "currencies" in data:
        data["currencies"] = [c.upper() for c in data["currencies"] if c.upper() in INFO_CURRENCIES][:6]
    cards = data.pop("cards", None)

    def fn(s):
        s["info"].update(data)
        if cards:
            s["info"]["cards"].update({k: v for k, v in cards.items() if v is not None})
    store.update(fn)
    await hub.push_state()
    threading.Thread(target=_info_now, daemon=True).start()
    return {"ok": True}


def _info_now(force=False):
    from . import info
    try:
        info.refresh(store, hub.push_state_threadsafe, force=force)
    except Exception as exc:
        log.warning("Bilgi kutusu yenilenemedi: %s", exc)


@app.post("/api/info/refresh")
async def info_refresh():
    await asyncio.to_thread(_info_now, True)
    return {"ok": True, "errors": store.snapshot()["info_data"].get("errors", {})}


@app.get("/api/info/geocode")
async def info_geocode(q: str):
    from . import info
    q = q.strip()
    if len(q) < 2:
        return {"results": []}
    try:
        return {"results": await asyncio.to_thread(info.geocode, q)}
    except Exception as exc:
        raise HTTPException(502, f"Şehir araması yapılamadı (internet bağlantısını kontrol edin): {exc}")


@app.get("/api/monitors")
async def get_monitors():
    from . import monitors
    p = store.snapshot()["player"]
    snap = store.snapshot()
    return {"monitors": monitors.list_monitors(), "selected": p.get("monitor", 0),
            "restart_token": p.get("restart_token", 0),
            "screens": [{"id": x["id"], "name": x["name"], "local": x.get("local", False),
                         "monitor": x.get("monitor", 0)} for x in snap["screens"]]}


# ---------------------------------------------------------------- çoklu ekran
class ScreenBody(BaseModel):
    name: Optional[str] = None
    local: Optional[bool] = None
    monitor: Optional[int] = None
    volume: Optional[float] = None
    muted: Optional[bool] = None


@app.get("/api/screens")
async def list_screens():
    s = store.snapshot()
    return [{"id": MAIN, "name": s["player"].get("screen_name", "Ana ekran")}] + \
           [{"id": x["id"], "name": x["name"], "local": x["local"], "monitor": x["monitor"]} for x in s["screens"]]


@app.post("/api/screens")
async def add_screen(body: ScreenBody = Body(default=ScreenBody())):
    def fn(s):
        if len(s["screens"]) >= MAX_SCREENS:
            raise HTTPException(400, f"En fazla {MAX_SCREENS} ek ekran eklenebilir")
        used = {x["id"] for x in s["screens"]}
        n = 2
        while str(n) in used:
            n += 1
        mons = {int(x.get("monitor", 0)) for x in s["screens"] if x.get("local")} | {int(s["player"].get("monitor", 0)) or 1}
        mon = next(i for i in range(1, 64) if i not in mons)
        scr = {"id": str(n), "name": (body.name or f"Ekran {n}").strip()[:40] or f"Ekran {n}",
               "local": bool(body.local) if body.local is not None else False,
               "monitor": body.monitor if body.monitor is not None else mon,
               "volume": 1.0, "muted": True, "playlist": [],
               "display": copy.deepcopy(DEFAULT_STATE["display"])}
        s["screens"].append(scr)
        return scr["id"]
    sid = store.update(fn)
    hub.sync_screens()
    await hub.push_state()
    await hub.push_status()
    log.info("Ekran eklendi: %s", sid)
    return {"ok": True, "id": sid}


@app.put("/api/screens/{sid}")
async def edit_screen(sid: str, body: ScreenBody):
    data = body.model_dump(exclude_none=True)
    if "name" in data:
        data["name"] = data["name"].strip()[:40] or "Ekran"
    if "volume" in data:
        data["volume"] = max(0.0, min(1.0, data["volume"]))
    if "monitor" in data:
        data["monitor"] = max(0, min(63, data["monitor"]))
    _need_screen(sid)

    def fn(s):
        if sid == MAIN:
            if "name" in data:
                s["player"]["screen_name"] = data["name"]
        else:
            find_screen(s, sid).update(data)
    store.update(fn)
    hub.sync_screens()
    await hub.push_state()
    await hub.push_status()
    return {"ok": True}


@app.delete("/api/screens/{sid}")
async def delete_screen(sid: str):
    if sid == MAIN:
        raise HTTPException(400, "Ana ekran silinemez")
    _need_screen(sid)
    store.update(lambda s: s.__setitem__("screens", [x for x in s["screens"] if x["id"] != sid]))
    hub.sync_screens()
    await hub.push_state()
    await hub.push_status()
    return {"ok": True}


@app.post("/api/screens/{sid}/copy")
async def copy_screen_playlist(sid: str, body: dict = Body(...)):
    src = body.get("from") or MAIN
    _need_screen(sid)
    _need_screen(src)

    def fn(s):
        lst = s["playlist"] if src == MAIN else find_screen(s, src)["playlist"]
        out = [{**copy.deepcopy(i), "uid": uuid.uuid4().hex[:8]} for i in lst]
        if sid == MAIN:
            s["playlist"] = out
        else:
            find_screen(s, sid)["playlist"] = out
        return len(out)
    n = store.update(fn)
    await hub.push_state()
    return {"ok": True, "count": n}


@app.post("/api/player/relaunch")
async def relaunch_player():
    """Tarayıcıyı (ses dahil) tamamen kapatıp açtırır; başlatıcı bunu fark eder."""
    store.update(lambda s: s["player"].__setitem__("restart_token", int(s["player"].get("restart_token", 0)) + 1))
    await hub.push_state()
    return {"ok": True}


CMDS = {"play", "pause", "toggle", "next", "prev", "goto", "restart", "reload", "identify"}


@app.post("/api/control")
async def control(body: dict = Body(...)):
    cmd = body.get("cmd")
    if cmd not in CMDS:
        raise HTTPException(400, "Geçersiz komut")
    screen = body.get("screen") or MAIN
    if screen != "all" and screen != MAIN:
        _need_screen(screen)
    if not any(screen == "all" or i["screen"] == screen for i in hub.players.values()):
        raise HTTPException(409, "Oynatıcı bağlı değil")
    kw = {"uid": body["uid"]} if cmd == "goto" and body.get("uid") else {}
    await hub.command(cmd, screen=screen, **kw)
    return {"ok": True}


# ---------------------------------------------------------------- WebSocket
async def handle_player_msg(ws, msg):
    info = hub.players.get(ws)
    if not info:
        return
    t = msg.get("type")
    if t == "status":
        info["status"] = msg
        info["last"] = time.time()
        if info["main"]:
            hub.main_last_seen = info["last"]
        if info["kiosk"]:
            hub.screen_seen[info["screen"]] = info["last"]
        # Süresi bilinmeyen videolar için oynatıcının ölçtüğü süreyi kaydet
        mid, dur = msg.get("media_id"), msg.get("duration")
        if mid and dur and msg.get("kind") == "video":
            m = store.get_media(mid)
            if m and not m.get("duration"):
                store.update(lambda s: s["media"][mid].update(duration=round(float(dur), 2)))
        await hub.push_status()
    elif t == "now_playing":
        if msg.get("run"):
            log.info("Takvimli yayında: %s", msg.get("name"))
        else:
            log.info("Yayında: [%s] %s", (msg.get("index") or 0) + 1, msg.get("name"))
        if info["main"] and isinstance(msg.get("index"), int) and not msg.get("run"):
            store.update(lambda s: s["player"].__setitem__("resume_index", msg["index"]))
    elif t == "schedule_done":
        run = store.snapshot()["schedule_run"]
        if run and run["key"] == msg.get("key") and info["screen"] == MAIN and (info["main"] or not any(i["main"] for i in hub.players.values())):
            await end_run("tamamlandı, normal yayına dönüldü")
    elif t == "error":
        log.warning("Oynatıcı: %s", str(msg.get("message"))[:300])


@app.websocket("/ws")
async def ws_endpoint(ws: WebSocket):
    await ws.accept()
    role = ws.query_params.get("role", "panel")
    ip = ws.client.host if ws.client else "?"
    sid = (ws.query_params.get("screen") or MAIN)[:20]
    if role == "preview":
        hub.previews[ws] = sid
    elif role == "player":
        kiosk = ws.query_params.get("main") == "1"
        hub.players[ws] = {"main": kiosk and sid == MAIN, "kiosk": kiosk, "screen": sid, "ip": ip,
                           "ua": ws.headers.get("user-agent", ""),
                           "connected": time.time(), "last": time.time(), "status": None}
        if kiosk:
            hub.screen_seen[sid] = time.time()
            if sid == MAIN:
                hub.main_last_seen = time.time()
        log.info("Oynatıcı bağlandı (%s, ekran: %s%s)", ip, sid, ", tam ekran" if kiosk else ", tarayıcı")
    else:
        hub.panels.add(ws)
    try:
        view = store.snapshot()
        if role != "panel":
            view = screen_view(view, sid)
        await hub.send(ws, {"type": "state", "state": view})
        if role == "player":
            await hub.push_status()
        else:
            await hub.send(ws, {"type": "status", "status": status_payload()})
        if role == "preview":
            while True:          # önizleme yalnız dinler
                await ws.receive_text()
        while True:
            raw = await ws.receive_text()
            try:
                msg = json.loads(raw)
            except ValueError:
                continue
            if role == "player":
                await handle_player_msg(ws, msg)
    except Exception:
        pass
    finally:
        if role == "preview":
            hub.previews.pop(ws, None)
        elif role == "player":
            hub.players.pop(ws, None)
            log.info("Oynatıcı bağlantısı kapandı (%s)", ip)
            await hub.push_status()
        else:
            hub.panels.discard(ws)


@app.exception_handler(HTTPException)
async def http_exc(request, exc):
    return JSONResponse({"detail": exc.detail}, status_code=exc.status_code)
