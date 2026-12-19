"""Arka plan müzik kütüphanesi.

- Programla birlikte gelen sözsüz, sakin örnek parçalar (assets/music/*.mp3) ilk açılışta
  data/music klasörüne kopyalanır ve kütüphaneye eklenir (silinemez, yeniden eklenir).
- Kullanıcı kendi müziğini yükleyebilir (MP3, WAV, M4A, OGG, FLAC, AAC, OPUS, WMA).
  Tarayıcıda önizlenemeyen biçimler ffmpeg ile MP3'e çevrilir.
- Müzikler yalnızca sunum → video dönüştürmede videonun altına karıştırılır.
"""
import json
import logging
import shutil
import subprocess
import time
import uuid
from pathlib import Path

from . import media as M
from .config import ASSETS_DIR, MUSIC_DIR

log = logging.getLogger("kiosksign")

AUDIO_EXT = {".mp3", ".wav", ".m4a", ".aac", ".ogg", ".oga", ".opus", ".flac", ".wma", ".mp4a"}
BROWSER_AUDIO = {".mp3", ".wav", ".m4a", ".ogg", ".opus", ".aac"}


def is_audio(name: str) -> bool:
    return Path(name).suffix.lower() in AUDIO_EXT


def _duration(path: Path):
    info = M.probe(path)
    return M.summarize(info)["duration"] if info else None


def install_samples(store):
    """assets/music içindeki örnekleri kütüphaneye ekle (meta: assets/music/samples.json)."""
    src_dir = ASSETS_DIR / "music"
    meta_file = src_dir / "samples.json"
    if not meta_file.exists():
        return
    try:
        samples = json.loads(meta_file.read_text(encoding="utf-8"))
    except Exception as exc:
        log.warning("Örnek müzik listesi okunamadı: %s", exc)
        return
    snap = store.snapshot()["music"]
    for sm in samples:
        mid = sm["id"]
        src = src_dir / sm["file"]
        dst = MUSIC_DIR / sm["file"]
        if not src.exists():
            continue
        if not dst.exists():
            shutil.copy2(src, dst)
        cur = snap.get(mid)
        if cur and cur.get("filename") == sm["file"] and cur.get("duration"):
            continue
        entry = {
            "id": mid, "name": sm["name"], "filename": sm["file"], "builtin": True,
            "mood": sm.get("mood", ""), "credit": sm.get("credit", ""),
            "size": dst.stat().st_size, "duration": sm.get("duration") or _duration(dst),
            "created": cur["created"] if cur else time.time(),
        }
        store.update(lambda s, e=entry: s["music"].__setitem__(e["id"], e))
        log.info("Örnek müzik eklendi: %s", sm["name"])


def add_uploaded(store, fobj, filename: str):
    """Yüklenen müzik dosyasını kaydeder. Döndürür: kayıt (dict). Hata → ValueError."""
    ext = Path(filename).suffix.lower()
    if ext not in AUDIO_EXT:
        raise ValueError("Desteklenmeyen ses dosyası (MP3, WAV, M4A, OGG, FLAC desteklenir)")
    mid = uuid.uuid4().hex[:10]
    raw = MUSIC_DIR / f"{mid}{ext}"
    fobj.seek(0)
    with open(raw, "wb") as out:
        shutil.copyfileobj(fobj, out, 1024 * 1024)
    info = M.probe(raw)
    s = M.summarize(info) if info else {"duration": None}
    if M.FFPROBE and (not info or not any(st.get("codec_type") == "audio" for st in info.get("streams", []))):
        raw.unlink(missing_ok=True)
        raise ValueError("Dosyada ses bulunamadı ya da bozuk")
    final = raw
    if ext not in BROWSER_AUDIO and M.FFMPEG:
        mp3 = MUSIC_DIR / f"{mid}.mp3"
        r = subprocess.run([M.FFMPEG, "-y", "-v", "error", "-i", str(raw), "-vn", "-c:a", "libmp3lame",
                            "-b:a", "192k", str(mp3)], capture_output=True, creationflags=M.NO_WINDOW)
        if r.returncode == 0 and mp3.exists():
            raw.unlink(missing_ok=True)
            final = mp3
    entry = {
        "id": mid, "name": Path(filename).stem[:80] or "Müzik", "filename": final.name, "builtin": False,
        "mood": "", "credit": "Kullanıcı yüklemesi", "size": final.stat().st_size,
        "duration": s.get("duration"), "created": time.time(),
    }
    store.update(lambda st: st["music"].__setitem__(mid, entry))
    return entry


def remove(store, mid):
    m = store.snapshot()["music"].get(mid)
    if not m:
        return False
    if m.get("builtin"):
        raise PermissionError("Örnek müzikler silinemez")
    store.update(lambda s: s["music"].pop(mid, None))
    try:
        (MUSIC_DIR / m["filename"]).unlink(missing_ok=True)
    except OSError:
        pass
    return True


def path_of(store, mid):
    m = store.snapshot()["music"].get(mid)
    if not m:
        return None
    p = MUSIC_DIR / m["filename"]
    return p if p.exists() else None
