"""Medya işleme: ffprobe ile analiz, tarayıcı uyumsuz videoları MP4'e dönüştürme, küçük resim.

Tarayıcı (HTML5) yalnızca belirli kodekleri oynatır. AVI/WMV/MKV(HEVC) gibi dosyalar
yüklendikten sonra arka planda ffmpeg ile H.264/AAC MP4'e çevrilir. ffmpeg yoksa
MP4/WEBM/MOV dosyaları yine çalışır; diğerleri hata olarak işaretlenir.
"""
import json
import logging
import os
import queue
import shutil
import subprocess
import threading
import time
from pathlib import Path

from .config import MEDIA_DIR, ROOT, THUMB_DIR, TMP_DIR

log = logging.getLogger("kiosksign")

VIDEO_EXT = {".mp4", ".m4v", ".mov", ".webm", ".mkv", ".avi", ".wmv", ".flv", ".mpg",
             ".mpeg", ".ts", ".m2ts", ".mts", ".3gp", ".ogv", ".vob"}
IMAGE_EXT = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp"}
LOGO_EXT = {".png", ".webp", ".jpg", ".jpeg", ".svg", ".gif"}

BROWSER_CONTAINERS = {".mp4", ".m4v", ".mov", ".webm"}
BROWSER_VCODECS = {"h264", "vp8", "vp9", "av1"}
BROWSER_ACODECS = {"aac", "mp3", "opus", "vorbis", "flac"}

NO_WINDOW = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0


def _find(name):
    local = ROOT / "tools" / (name + (".exe" if os.name == "nt" else ""))
    if local.exists():
        return str(local)
    return shutil.which(name)


FFMPEG = _find("ffmpeg")
FFPROBE = _find("ffprobe")


def kind_of(ext: str):
    ext = ext.lower()
    if ext in VIDEO_EXT:
        return "video"
    if ext in IMAGE_EXT:
        return "image"
    return None


def probe(path: Path):
    if not FFPROBE:
        return None
    try:
        out = subprocess.run(
            [FFPROBE, "-v", "error", "-print_format", "json", "-show_format", "-show_streams", str(path)],
            capture_output=True, timeout=60, creationflags=NO_WINDOW)
        if out.returncode != 0:
            return None
        return json.loads(out.stdout.decode("utf-8", "replace"))
    except Exception as exc:
        log.warning("ffprobe başarısız (%s): %s", path.name, exc)
        return None


def summarize(info):
    """ffprobe çıktısından süre, çözünürlük ve kodekler."""
    res = {"duration": None, "width": None, "height": None, "vcodec": None, "acodec": None}
    if not info:
        return res
    try:
        res["duration"] = float(info.get("format", {}).get("duration") or 0) or None
    except ValueError:
        pass
    for s in info.get("streams", []):
        if s.get("codec_type") == "video" and not res["vcodec"]:
            if (s.get("disposition") or {}).get("attached_pic"):
                continue
            res["vcodec"] = s.get("codec_name")
            res["width"], res["height"] = s.get("width"), s.get("height")
            pix = s.get("pix_fmt") or ""
            res["pix_fmt"] = pix
        elif s.get("codec_type") == "audio" and not res["acodec"]:
            res["acodec"] = s.get("codec_name")
    return res


def decide(ext, s):
    """'ok' | 'remux' (yalnızca kap değişir) | 'audio' (ses yeniden kodlanır) | 'transcode'"""
    v_ok = s["vcodec"] in BROWSER_VCODECS and not (s.get("pix_fmt") or "").startswith(("yuv422", "yuv444"))
    a_ok = s["acodec"] is None or s["acodec"] in BROWSER_ACODECS
    if not s["vcodec"]:
        return "transcode"
    if not v_ok:
        return "transcode"
    if not a_ok:
        return "audio"
    if ext not in BROWSER_CONTAINERS:
        return "remux"
    return "ok"


def make_thumb(src: Path, dst: Path, duration):
    if not FFMPEG:
        return False
    at = 1.0 if (duration or 0) > 2 else 0
    try:
        r = subprocess.run(
            [FFMPEG, "-y", "-v", "error", "-ss", str(at), "-i", str(src), "-frames:v", "1",
             "-vf", "scale=320:-2", "-q:v", "5", str(dst)],
            capture_output=True, timeout=60, creationflags=NO_WINDOW)
        return r.returncode == 0 and dst.exists()
    except Exception:
        return False


class MediaWorker(threading.Thread):
    """Yüklenen dosyaları sırayla (tek tek) işleyen arka plan iş parçacığı."""

    def __init__(self, store, notify):
        super().__init__(name="media-worker", daemon=True)
        self.store = store
        self.notify = notify          # durum değişince panellere/oynatıcıya bildirim
        self.q = queue.Queue()
        self._stop = threading.Event()

    def enqueue(self, mid):
        self.q.put(mid)

    def stop(self):
        self._stop.set()
        self.q.put(None)

    def run(self):
        while not self._stop.is_set():
            mid = self.q.get()
            if mid is None:
                break
            try:
                self.process(mid)
            except Exception as exc:
                log.exception("Medya işlenemedi (%s)", mid)
                self._set(mid, status="error", error=f"İşleme hatası: {exc}")
            self.notify()

    def _set(self, mid, **fields):
        def fn(s):
            m = s["media"].get(mid)
            if m:
                m.update(fields)
        self.store.update(fn)

    def process(self, mid):
        m = self.store.get_media(mid)
        if not m:
            return
        src = MEDIA_DIR / m["filename"]
        if not src.exists():
            self._set(mid, status="error", error="Dosya bulunamadı")
            return
        if m["kind"] == "image":
            self._set(mid, status="ready", error=None, progress=None)
            return

        ext = src.suffix.lower()
        info = probe(src)
        if FFPROBE and info is None:
            self._set(mid, status="error", error="Dosya okunamadı (bozuk ya da desteklenmeyen biçim)")
            log.warning("Okunamayan video: %s", m["original_name"])
            return
        s = summarize(info)
        action = decide(ext, s) if info else ("ok" if ext in BROWSER_CONTAINERS else "transcode")
        warning = None

        if action != "ok":
            if not FFMPEG:
                if ext in {".mkv", ".mov"}:
                    action, warning = "ok", "ffmpeg kurulu değil: bu dosya tarayıcıda oynamayabilir."
                else:
                    self._set(mid, status="error",
                              error="Bu biçim için ffmpeg gerekli (README > ffmpeg kurulumu).")
                    return
            else:
                out = self._convert(mid, src, action, s.get("duration"))
                if out is None:
                    return
                src = out
                s = summarize(probe(src))

        thumb = None
        tpath = THUMB_DIR / f"{mid}.jpg"
        if make_thumb(src, tpath, s["duration"]):
            thumb = tpath.name
        self._set(mid, status="ready", error=None, warning=warning, progress=None,
                  filename=src.name, size=src.stat().st_size, duration=s["duration"],
                  width=s["width"], height=s["height"], vcodec=s["vcodec"], thumb=thumb)
        log.info("Medya hazır: %s (%s)", m["original_name"], action)

    def _convert(self, mid, src, action, duration):
        tmp_out = TMP_DIR / f"{mid}.mp4"
        cmd = [FFMPEG, "-y", "-v", "error", "-nostats", "-progress", "pipe:1", "-i", str(src),
               "-map", "0:v:0", "-map", "0:a:0?", "-sn", "-dn"]
        if action == "remux":
            cmd += ["-c:v", "copy", "-c:a", "copy"]
        elif action == "audio":
            cmd += ["-c:v", "copy", "-c:a", "aac", "-b:a", "192k"]
        else:
            cmd += ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
                    "-vf", "scale='min(1920,iw)':-2", "-c:a", "aac", "-b:a", "192k"]
        cmd += ["-movflags", "+faststart", str(tmp_out)]
        label = {"remux": "kap dönüştürme", "audio": "ses dönüştürme", "transcode": "video dönüştürme"}[action]
        log.info("Dönüştürülüyor (%s): %s", label, src.name)
        self._set(mid, status="processing", progress=0, warning=None)
        self.notify()

        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                creationflags=NO_WINDOW, text=True, errors="replace")
        last = 0
        for line in proc.stdout:
            if line.startswith("out_time_us=") or line.startswith("out_time_ms="):
                try:
                    t = int(line.split("=", 1)[1]) / 1_000_000
                except ValueError:
                    continue
                if duration and time.time() - last > 2:
                    last = time.time()
                    pct = max(0, min(99, t / duration * 100))
                    self._set(mid, progress=round(pct, 1))
                    self.notify()
            if self._stop.is_set():
                proc.kill()
                return None
        err = proc.stderr.read()
        proc.wait()

        if proc.returncode != 0 or not tmp_out.exists():
            # Remux başarısızsa tam dönüştürmeyi dene
            if action != "transcode":
                tmp_out.unlink(missing_ok=True)
                return self._convert(mid, src, "transcode", duration)
            self._set(mid, status="error", error=f"Dönüştürme başarısız: {err.strip()[-300:]}", progress=None)
            log.error("Dönüştürme başarısız: %s — %s", src.name, err.strip()[-300:])
            return None
        final = MEDIA_DIR / f"{mid}.mp4"
        if not self.store.get_media(mid):  # bu arada silindi
            tmp_out.unlink(missing_ok=True)
            return None
        os.replace(tmp_out, final)
        if src.resolve() != final.resolve():
            try:
                src.unlink()
            except OSError:
                pass
        self._set(mid, filename=final.name)
        return final
