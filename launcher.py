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


def monitor_args(info):
    """Seçili monitöre taşımak için pencere konumu/boyutu."""
    if not info:
        return []
    sel = int(info.get("selected") or 0)
    mons = info.get("monitors") or []
    if sel < 1 or not mons:
        return []
    m = next((x for x in mons if x["index"] == sel), None)
    if not m:
        log.warning("Monitör %s bulunamadı (bağlı: %s); ana ekran kullanılacak", sel, len(mons))
        return []
    log.info("Oynatıcı monitör %s üzerinde açılacak (%sx%s @ %s,%s)", sel, m["w"], m["h"], m["x"], m["y"])
    return [f"--window-position={m['x']},{m['y']}", f"--window-size={m['w']},{m['h']}"]


def browser_cmd(exe, info=None):
    args = [
        exe,
        f"--user-data-dir={PROFILE}",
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
    args += monitor_args(info)
    args += list(CFG.get("browser_extra_args") or [])
    args.append(BASE + CFG["player_path"])
    return args


def clean_profile():
    """Önceki ani kapanmadan sonra çıkan 'Sayfaları geri yükle?' balonunu engelle."""
    pref = PROFILE / "Default" / "Preferences"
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


def kill_profile_browsers():
    key = f"--user-data-dir={PROFILE}"
    kill_matching(lambda cl: any(a == key for a in cl), "tarayıcı")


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


def start_browser(exe, info=None):
    clean_profile()
    PROFILE.mkdir(parents=True, exist_ok=True)
    out = open(LOG_DIR / "browser-console.log", "ab")
    log.info("Tam ekran oynatıcı açılıyor: %s", exe)
    return subprocess.Popen(browser_cmd(exe, info), stdout=out, stderr=subprocess.STDOUT)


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

    server = browser = None
    server_fails = []
    browser_started = 0.0
    browser_restarts = []
    timeout = int(CFG.get("heartbeat_timeout", 60))
    seen = None            # (monitör, restart_token) — değişirse tarayıcı yeniden açılır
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

        # --- oynatıcı bekçisi
        if run_player:
            h = health()
            if h is not None:
                alive = browser is not None and browser.poll() is None
                age = h.get("main_player_age")
                reason = None
                if browser is None:
                    reason = "ilk açılış"
                elif not alive and (age is None or age > 10):
                    reason = f"tarayıcı kapandı (kod {browser.returncode})"
                elif now - browser_started > max(90, timeout) and (age is None or age > timeout):
                    reason = f"oynatıcı {timeout} sn'dir yanıt vermiyor"
                info = monitor_info()
                if info is not None and browser is not None:
                    cur = (info.get("selected"), info.get("restart_token"))
                    if seen is not None and cur != seen:
                        reason = reason or ("monitör değişti" if cur[0] != seen[0] else "panelden yeniden başlatma istendi")
                    seen = cur
                elif info is not None:
                    seen = (info.get("selected"), info.get("restart_token"))
                if daily and browser is not None and not reason:
                    nowl = time.localtime()
                    if time.strftime("%H:%M", nowl) == daily and time.strftime("%Y-%m-%d", nowl) != last_daily:
                        last_daily = time.strftime("%Y-%m-%d", nowl)
                        reason = f"günlük yenileme ({daily})"
                if reason:
                    browser_restarts = [t for t in browser_restarts if now - t < 300] + [now]
                    if len(browser_restarts) > 6:
                        log.error("Tarayıcı 5 dakikada 6+ kez yeniden başladı; 60 sn bekleniyor")
                        time.sleep(60)
                        browser_restarts = []
                    if browser is not None:
                        log.warning("Oynatıcı yeniden başlatılıyor: %s", reason)
                        terminate(browser, "Tarayıcı")
                        kill_profile_browsers()
                        time.sleep(1)
                    browser = start_browser(exe, monitor_info())
                    browser_started = time.time()

        for _ in range(6):  # 3 sn bekle, sinyale duyarlı
            if STOP:
                break
            time.sleep(0.5)

    log.info("Kapatılıyor…")
    terminate(browser, "Tarayıcı")
    if run_player:
        kill_profile_browsers()
    terminate(server, "Sunucu")
    log.info("Başlatıcı kapandı")


if __name__ == "__main__":
    main()
