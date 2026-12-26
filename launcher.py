#!/usr/bin/env python3
"""KioskSign başlatıcı + bekçi (watchdog).

- Sunucuyu (uvicorn) alt süreç olarak başlatır, çökerse yeniden başlatır.
- Sunucu hazır olunca tarayıcıyı kiosk (tam ekran, araç çubuksuz) modda açar.
- Tarayıcı kapanır/çöker ya da oynatıcı sayfası `heartbeat_timeout` saniye boyunca
  durum bildirmezse tarayıcıyı öldürüp yeniden açar.
- Windows'ta ekranın kapanmasını / uykuya geçmeyi engeller.

Kullanım:
  python launcher.py                # sunucu + tam ekran oynatıcı (yayın PC'si)
  python launcher.py --server-only  # yalnız sunucu (test / başka ekranda oynatıcı)
  python launcher.py --player-only  # yalnız oynatıcı (sunucu ayrı çalışıyorsa)
"""
import argparse
import json
import logging
import os
import shutil
import signal
import subprocess
import sys
import time
import urllib.request
from logging.handlers import RotatingFileHandler
from pathlib import Path

FROZEN = bool(getattr(sys, "frozen", False))
ROOT = Path(sys.executable).resolve().parent if FROZEN else Path(__file__).resolve().parent
if not FROZEN:
    sys.path.insert(0, str(ROOT))
os.chdir(ROOT)

# Paketli (exe) sürümde sunucu aynı exe'nin "--serve" modudur.
if "--serve" in sys.argv:
    import multiprocessing
    multiprocessing.freeze_support()
    from server.config import CFG as _C
    import uvicorn
    from server.main import app as _app
    uvicorn.run(_app, host=_C["host"], port=_C["port"], log_level="warning", log_config=None)
    sys.exit(0)

from server.config import CFG, DATA, LOG_DIR  # noqa: E402

try:
    import psutil
except ImportError:  # psutil yoksa artık süreç temizliği atlanır
    psutil = None

PORT = CFG["port"]
BASE = f"http://127.0.0.1:{PORT}"
PROFILE = DATA / "browser-profile"
IS_WIN = os.name == "nt"
NO_WINDOW = subprocess.CREATE_NO_WINDOW if IS_WIN else 0

log = logging.getLogger("launcher")
log.setLevel(logging.INFO)
_fmt = logging.Formatter("%(asctime)s [%(levelname)s] %(message)s", "%Y-%m-%d %H:%M:%S")
_fh = RotatingFileHandler(LOG_DIR / "launcher.log", maxBytes=1_000_000, backupCount=3, encoding="utf-8")
_fh.setFormatter(_fmt)
log.addHandler(_fh)
if sys.stdout is not None:  # pythonw altında konsol yok
    _sh = logging.StreamHandler(sys.stdout)
    _sh.setFormatter(_fmt)
    log.addHandler(_sh)

STOP = False


def _on_signal(*_):
    global STOP
    STOP = True


signal.signal(signal.SIGINT, _on_signal)
signal.signal(signal.SIGTERM, _on_signal)


# ------------------------------------------------------------------ yardımcılar
def health():
    try:
        with urllib.request.urlopen(BASE + "/api/health", timeout=3) as r:
            return json.loads(r.read().decode())
    except Exception:
        return None


def find_browser():
    if CFG.get("browser"):
        return CFG["browser"]
    cands = []
    if IS_WIN:
        for env in ("PROGRAMFILES", "PROGRAMFILES(X86)", "LOCALAPPDATA"):
            base = os.environ.get(env)
            if base:
                cands.append(Path(base) / "Google/Chrome/Application/chrome.exe")
        for env in ("PROGRAMFILES(X86)", "PROGRAMFILES"):
            base = os.environ.get(env)
            if base:
                cands.append(Path(base) / "Microsoft/Edge/Application/msedge.exe")
        for c in cands:
            if c.exists():
                return str(c)
    elif sys.platform == "darwin":
        for c in ("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
                  "/Applications/Chromium.app/Contents/MacOS/Chromium"):
            if Path(c).exists():
                return c
    else:
        for name in ("google-chrome-stable", "google-chrome", "chromium", "chromium-browser", "microsoft-edge"):
            p = shutil.which(name)
            if p:
                return p
    return None


def monitor_info():
    try:
        with urllib.request.urlopen(BASE + "/api/monitors", timeout=3) as r:
            return json.loads(r.read().decode())
    except Exception:
        return None


def profile_for(sid):
    return PROFILE if sid == "main" else DATA / f"browser-profile-{sid}"


def monitor_args(info, sel=None):
    """Seçili monitöre taşımak için pencere konumu/boyutu."""
    if not info:
        return []
    sel = int(info.get("selected") or 0) if sel is None else int(sel)
    mons = info.get("monitors") or []
    if sel < 1 or not mons:
        return []
    m = next((x for x in mons if x["index"] == sel), None)
    if not m:
        log.warning("Monitör %s bulunamadı (bağlı: %s); ana ekran kullanılacak", sel, len(mons))
        return []
    log.info("Oynatıcı monitör %s üzerinde açılacak (%sx%s @ %s,%s)", sel, m["w"], m["h"], m["x"], m["y"])
    return [f"--window-position={m['x']},{m['y']}", f"--window-size={m['w']},{m['h']}"]


def browser_cmd(exe, info=None, sid="main", sel=None):
    args = [
        exe,
        f"--user-data-dir={profile_for(sid)}",
        "--kiosk",
        "--start-fullscreen",
        "--no-first-run",
        "--no-default-browser-check",
        "--noerrdialogs",
        "--disable-infobars",
        "--disable-session-crashed-bubble",
        "--disable-features=Translate,TranslateUI,MediaRouter,OptimizationHints,HardwareMediaKeyHandling",
        "--autoplay-policy=no-user-gesture-required",   # sesli otomatik oynatma
        "--disable-pinch",
        "--overscroll-history-navigation=0",
        "--check-for-update-interval=31536000",
        "--disable-background-timer-throttling",
        "--disable-renderer-backgrounding",
        "--disable-backgrounding-occluded-windows",
        "--password-store=basic",                         # Linux'ta anahtarlık sorusunu engeller
    ]
    if "msedge" in exe.lower():
        args.append("--edge-kiosk-type=fullscreen")
    args += monitor_args(info, sel)
    args += list(CFG.get("browser_extra_args") or [])
    url = BASE + CFG["player_path"]
    if sid != "main":
        url += ("&" if "?" in url else "?") + f"screen={sid}"
    args.append(url)
    return args


def clean_profile(profile=None):
    """Önceki ani kapanmadan sonra çıkan 'Sayfaları geri yükle?' balonunu engelle."""
    pref = (profile or PROFILE) / "Default" / "Preferences"
    if not pref.exists():
        return
    try:
        txt = pref.read_text(encoding="utf-8")
        new = txt.replace('"exited_cleanly":false', '"exited_cleanly":true') \
                 .replace('"exit_type":"Crashed"', '"exit_type":"Normal"')
        if new != txt:
            pref.write_text(new, encoding="utf-8")
    except Exception as exc:
        log.debug("Profil temizlenemedi: %s", exc)


def kill_matching(pred, label):
    if not psutil:
        return
    me = os.getpid()
    for p in psutil.process_iter(["pid", "cmdline"]):
        try:
            if p.info["pid"] == me:
                continue
            cl = p.info["cmdline"] or []
            if cl and pred(cl):
                p.kill()
                log.info("Artık %s süreci sonlandırıldı (pid %s)", label, p.info["pid"])
        except (psutil.NoSuchProcess, psutil.AccessDenied):
            pass
        except Exception:
            pass


def kill_profile_browsers(sid=None):
    """sid verilirse yalnız o ekranın tarayıcısını, verilmezse tüm KioskSign profillerini kapatır."""
    if sid:
        key = f"--user-data-dir={profile_for(sid)}"
        kill_matching(lambda cl: any(a == key for a in cl), "tarayıcı")
    else:
        pre = f"--user-data-dir={PROFILE}"
        kill_matching(lambda cl: any(a.startswith(pre) for a in cl), "tarayıcı")


def kill_orphan_servers():
    root = str(ROOT)
    if FROZEN:
        me = Path(sys.executable).resolve()
        kill_matching(lambda cl: "--serve" in cl and Path(cl[0]).resolve() == me, "sunucu")
    else:
        kill_matching(lambda cl: "server.main:app" in cl and any(root in a for a in cl), "sunucu")


def keep_awake():
    if IS_WIN:
        try:
            import ctypes
            ES_CONTINUOUS, ES_SYSTEM_REQUIRED, ES_DISPLAY_REQUIRED = 0x80000000, 0x00000001, 0x00000002
            ctypes.windll.kernel32.SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED)
        except Exception:
            pass
    elif os.environ.get("DISPLAY") and shutil.which("xset"):
        for a in (["s", "off"], ["-dpms"], ["s", "noblank"]):
            subprocess.run(["xset", *a], capture_output=True)


# ------------------------------------------------------------------ süreç yönetimi
def start_server():
    out = open(LOG_DIR / "server-console.log", "ab")
    if FROZEN:
        cmd = [sys.executable, "--serve"]
    else:
        cmd = [sys.executable, "-m", "uvicorn", "server.main:app", "--host", CFG["host"], "--port", str(PORT),
               "--log-level", "warning", "--app-dir", str(ROOT)]
    log.info("Sunucu başlatılıyor: port %s", PORT)
    return subprocess.Popen(cmd, cwd=str(ROOT), stdout=out, stderr=subprocess.STDOUT, creationflags=NO_WINDOW)


def start_browser(exe, info=None, sid="main", sel=None):
    prof = profile_for(sid)
    clean_profile(prof)
    prof.mkdir(parents=True, exist_ok=True)
    out = open(LOG_DIR / "browser-console.log", "ab")
    log.info("Tam ekran oynatıcı açılıyor (ekran %s): %s", sid, exe)
    return subprocess.Popen(browser_cmd(exe, info, sid, sel), stdout=out, stderr=subprocess.STDOUT)


def terminate(proc, name):
    if proc and proc.poll() is None:
        log.info("%s durduruluyor", name)
        proc.terminate()
        try:
            proc.wait(8)
        except subprocess.TimeoutExpired:
            proc.kill()


def main():
    ap = argparse.ArgumentParser(description="KioskSign başlatıcı")
    ap.add_argument("--server-only", action="store_true")
    ap.add_argument("--player-only", action="store_true")
    a = ap.parse_args()
    run_server = not a.player_only
    run_player = not a.server_only

    log.info("=" * 50)
    log.info("KioskSign başlatıcı açıldı (sunucu=%s, oynatıcı=%s)", run_server, run_player)
    keep_awake()

    exe = find_browser() if run_player else None
    if run_player and not exe:
        log.error("Chrome/Chromium/Edge bulunamadı! config.json içinde 'browser' yolunu belirtin. "
                  "Yalnız sunucu çalışacak.")
        run_player = False

    if run_server:
        kill_orphan_servers()
    if run_player:
        kill_profile_browsers()

    server = None
    slots = {}             # ekran kimliği -> {proc, started, sel}
    server_fails = []
    browser_restarts = []
    timeout = int(CFG.get("heartbeat_timeout", 60))
    seen_token = None      # panelden "Tarayıcıyı baştan aç" istenirse değişir
    daily = str(CFG.get("daily_restart_at") or "").strip()
    last_daily = time.strftime("%Y-%m-%d")   # açılışta aynı gün tekrar yenileme yapma

    while not STOP:
        now = time.time()

        # --- sunucu bekçisi
        if run_server and (server is None or server.poll() is not None):
            if server is not None:
                log.warning("Sunucu kapandı (çıkış kodu %s) — yeniden başlatılıyor", server.returncode)
                server_fails = [t for t in server_fails if now - t < 300] + [now]
                if len(server_fails) > 5:
                    log.error("Sunucu 5 dakikada 5+ kez çöktü; 30 sn bekleniyor. Bkz. logs/server-console.log")
                    time.sleep(30)
            server = start_server()
            time.sleep(2)

        # --- oynatıcı bekçisi (her yerel ekran için ayrı tarayıcı penceresi)
        if run_player:
            h = health()
            if h is not None:
                info = monitor_info() or {}
                ages = h.get("screen_ages") or {}
                ages.setdefault("main", h.get("main_player_age"))
                wanted = {"main": int(info.get("selected") or 0)}
                for x in info.get("screens") or []:
                    if x.get("local"):
                        wanted[str(x["id"])] = int(x.get("monitor") or 0)
                token = info.get("restart_token")
                token_changed = seen_token is not None and token != seen_token
                if info:
                    seen_token = token
                daily_hit = False
                if daily:
                    nowl = time.localtime()
                    if time.strftime("%H:%M", nowl) == daily and time.strftime("%Y-%m-%d", nowl) != last_daily:
                        last_daily = time.strftime("%Y-%m-%d", nowl)
                        daily_hit = True

                # silinen / yerel olmaktan çıkan ekranların pencerelerini kapat
                for sid in [k for k in slots if k not in wanted]:
                    log.info("Ekran %s artık yerel değil; penceresi kapatılıyor", sid)
                    terminate(slots[sid]["proc"], f"Tarayıcı ({sid})")
                    kill_profile_browsers(sid)
                    del slots[sid]

                for sid, sel in wanted.items():
                    sl = slots.get(sid)
                    reason = None
                    if sl is None:
                        reason = "ilk açılış"
                    else:
                        alive = sl["proc"].poll() is None
                        age = ages.get(sid)
                        if not alive and (age is None or age > 10):
                            reason = f"tarayıcı kapandı (kod {sl['proc'].returncode})"
                        elif now - sl["started"] > max(90, timeout) and (age is None or age > timeout):
                            reason = f"oynatıcı {timeout} sn'dir yanıt vermiyor"
                        if sl["sel"] != sel:
                            reason = reason or "monitör değişti"
                        if token_changed:
                            reason = reason or "panelden yeniden başlatma istendi"
                        if daily_hit:
                            reason = reason or f"günlük yenileme ({daily})"
                    if not reason:
                        continue
                    browser_restarts = [t0 for t0 in browser_restarts if now - t0 < 300] + [now]
                    if len(browser_restarts) > 6 + 4 * len(wanted):
                        log.error("Tarayıcılar 5 dakikada çok kez yeniden başladı; 60 sn bekleniyor")
                        time.sleep(60)
                        browser_restarts = []
                    if sl is not None:
                        log.warning("Oynatıcı (ekran %s) yeniden başlatılıyor: %s", sid, reason)
                        terminate(sl["proc"], f"Tarayıcı ({sid})")
                        kill_profile_browsers(sid)
                        time.sleep(1)
                    slots[sid] = {"proc": start_browser(exe, info, sid, sel), "started": time.time(), "sel": sel}
                    if len(wanted) > 1:
                        time.sleep(2)     # pencereler birbirini ezmesin

        for _ in range(6):  # 3 sn bekle, sinyale duyarlı
            if STOP:
                break
            time.sleep(0.5)

    log.info("Kapatılıyor…")
    for sid, sl in slots.items():
        terminate(sl["proc"], f"Tarayıcı ({sid})")
    if run_player:
        kill_profile_browsers()
    terminate(server, "Sunucu")
    log.info("Başlatıcı kapandı")


if __name__ == "__main__":
    main()
