"""Sunum (PPTX / PPT / ODP / PDF) → MP4 video dönüştürücü.

Hat:
  1) LibreOffice (headless) sunumu PDF'e çevirir           (PDF yüklendiyse atlanır)
  2) PyMuPDF her sayfayı PNG'ye çizer
  3) ffmpeg PNG'leri (isteğe bağlı çapraz geçişle) videoya çevirir,
     seçilen müziği videonun süresine uyarlayıp altına karıştırır
  4) Video medya kütüphanesine eklenir (isteğe bağlı: çalma listesinin sonuna)

Gereksinimler: LibreOffice (PowerPoint dosyaları için), pymupdf (pip), ffmpeg.
"""
import logging
import os
import queue
import re
import shutil
import subprocess
import threading
import time
import uuid
import zipfile
from pathlib import Path

from . import media as M
from . import music as MU
from .config import MEDIA_DIR, THUMB_DIR, WORK_DIR

log = logging.getLogger("kiosksign")

DECK_EXT = {".pptx", ".ppt", ".pps", ".ppsx", ".odp", ".key"}
SLIDE_EXT = DECK_EXT | {".pdf"}
RES = {"720": (1280, 720), "1080": (1920, 1080)}
FPS = 25

try:                                  # PyMuPDF (yeni ad: pymupdf, eski ad: fitz)
    import pymupdf as fitz
except Exception:                     # pragma: no cover
    try:
        import fitz
    except Exception:
        fitz = None


def find_soffice():
    for name in ("soffice", "libreoffice", "soffice.exe"):
        p = shutil.which(name)
        if p:
            return p
    for p in (r"C:\Program Files\LibreOffice\program\soffice.exe",
              r"C:\Program Files (x86)\LibreOffice\program\soffice.exe",
              "/Applications/LibreOffice.app/Contents/MacOS/soffice",
              "/opt/libreoffice/program/soffice", "/usr/lib/libreoffice/program/soffice"):
        if os.path.exists(p):
            return p
    return None


def capabilities():
    return {"libreoffice": bool(find_soffice()), "pymupdf": fitz is not None, "ffmpeg": bool(M.FFMPEG)}


# ------------------------------------------------------------------ PPTX zaman bilgisi
def pptx_slide_info(path: Path):
    """[{hidden, adv}] (slayt sırasıyla). adv = PowerPoint'te 'otomatik ilerleme' süresi (sn) ya da None.
    Okunamazsa None döner (yalnız .pptx/.ppsx)."""
    if path.suffix.lower() not in (".pptx", ".ppsx"):
        return None
    try:
        with zipfile.ZipFile(path) as z:
            pres = z.read("ppt/presentation.xml").decode("utf-8", "replace")
            rels = z.read("ppt/_rels/presentation.xml.rels").decode("utf-8", "replace")
            targets = {}
            for tag in re.findall(r"<Relationship\b[^>]*>", rels):
                i = re.search(r'\bId="([^"]+)"', tag)
                t = re.search(r'\bTarget="([^"]+)"', tag)
                if i and t:
                    targets[i.group(1)] = t.group(1)
            out = []
            for rid in re.findall(r'<p:sldId\b[^>]*?\br:id="([^"]+)"', pres):
                tgt = targets.get(rid)
                if not tgt:
                    return None
                tgt = tgt.lstrip("/")
                name = tgt if tgt.startswith("ppt/") else "ppt/" + tgt
                xml = z.read(name).decode("utf-8", "replace")
                root = re.search(r"<p:sld\b[^>]*>", xml)
                hidden = bool(root and re.search(r'\bshow="(0|false)"', root.group(0)))
                m = re.search(r'\badvTm="(\d+)"', xml)
                out.append({"hidden": hidden, "adv": int(m.group(1)) / 1000 if m else None})
            return out or None
    except Exception as exc:
        log.info("Slayt zamanları okunamadı: %s", exc)
        return None


class Cancelled(Exception):
    pass


class SlidesWorker(threading.Thread):
    """Sunum → video işlerini sırayla işleyen arka plan iş parçacığı."""

    def __init__(self, store, notify):
        super().__init__(name="slides-worker", daemon=True)
        self.store = store
        self.notify = notify
        self.q = queue.Queue()
        self._halt = threading.Event()
        self.procs = {}              # job id -> Popen (iptal için)
        self.cancelled = set()

    # -------------------------------------------------- dışarıdan
    def enqueue(self, jid):
        self.q.put(jid)

    def stop(self):
        self._halt.set()
        self.q.put(None)

    def cancel(self, jid):
        self.cancelled.add(jid)
        p = self.procs.get(jid)
        if p and p.poll() is None:
            try:
                p.kill()
            except OSError:
                pass

    # -------------------------------------------------- yardımcılar
    def _set(self, jid, save=False, **fields):
        def fn(s):
            j = s["video_jobs"].get(jid)
            if j:
                j.update(fields)
        self.store.update(fn, save=save)
        self.notify()

    def _check(self, jid):
        if jid in self.cancelled or self._halt.is_set():
            raise Cancelled()

    def _run(self, jid, cmd, timeout=900, **kw):
        p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, errors="replace",
                             creationflags=M.NO_WINDOW, **kw)
        self.procs[jid] = p
        try:
            out, err = p.communicate(timeout=timeout)
        except subprocess.TimeoutExpired:
            p.kill()
            p.communicate()
            raise RuntimeError("İşlem zaman aşımına uğradı")
        finally:
            self.procs.pop(jid, None)
        self._check(jid)
        return p.returncode, out, err

    # -------------------------------------------------- ana döngü
    def run(self):
        while not self._halt.is_set():
            jid = self.q.get()
            if jid is None:
                break
            job = self.store.snapshot()["video_jobs"].get(jid)
            if not job or job["status"] != "queued":
                continue
            wd = WORK_DIR / jid
            try:
                self.process(jid, job, wd)
            except Cancelled:
                self._set(jid, save=True, status="cancelled", stage="İptal edildi", progress=None)
                log.info("Sunum dönüştürme iptal edildi: %s", job["name"])
            except Exception as exc:
                log.exception("Sunum dönüştürülemedi (%s)", job["name"])
                self._set(jid, save=True, status="error", error=str(exc)[:400], stage="Hata", progress=None)
            finally:
                self.cancelled.discard(jid)
                shutil.rmtree(wd, ignore_errors=True)

    def process(self, jid, job, wd: Path):
        caps = capabilities()
        if not caps["ffmpeg"]:
            raise RuntimeError("ffmpeg kurulu değil (README > Gereksinimler).")
        if not caps["pymupdf"]:
            raise RuntimeError("PyMuPDF kurulu değil: 'pip install pymupdf' çalıştırın.")
        src = wd / job["source"]
        if not src.exists():
            raise RuntimeError("Yüklenen sunum dosyası bulunamadı")
        opt = job["options"]
        W, H = RES.get(str(opt.get("resolution")), RES["1080"])
        log.info("Sunum → video başladı: %s", job["name"])

        # 1) PDF
        if src.suffix.lower() == ".pdf":
            pdf = src
        else:
            soffice = find_soffice()
            if not soffice:
                raise RuntimeError("PowerPoint dosyalarını çevirmek için LibreOffice gerekli "
                                   "(windows: winget install TheDocumentFoundation.LibreOffice). "
                                   "Alternatif: sunumu PowerPoint'ten PDF olarak kaydedip yükleyin.")
            self._set(jid, status="converting", stage="Sunum PDF'e çevriliyor…", progress=3)
            prof = wd / "lo-profile"
            cmd = [soffice, f"-env:UserInstallation={prof.as_uri()}", "--headless", "--norestore", "--nolockcheck",
                   "--convert-to", "pdf", "--outdir", str(wd), str(src)]
            rc, _, err = self._run(jid, cmd, timeout=600)
            pdf = wd / (src.stem + ".pdf")
            if rc != 0 or not pdf.exists():
                raise RuntimeError("LibreOffice sunumu çeviremedi: " + (err or "").strip()[-200:])
        self._check(jid)

        # 2) PNG'ler
        self._set(jid, status="rendering", stage="Slaytlar görüntüye çevriliyor…", progress=12)
        doc = fitz.open(str(pdf))
        n = len(doc)
        if n == 0:
            raise RuntimeError("Sunumda slayt bulunamadı")
        if n > 200:
            raise RuntimeError(f"Çok fazla slayt ({n}). En fazla 200 slayt desteklenir.")
        pngs = []
        for i, page in enumerate(doc):
            self._check(jid)
            z = min(W / page.rect.width, H / page.rect.height)
            pix = page.get_pixmap(matrix=fitz.Matrix(z, z), alpha=False)
            png = wd / f"s{i:04d}.png"
            pix.save(str(png))
            pngs.append(png)
            if i % 3 == 0 or i == n - 1:
                self._set(jid, progress=round(12 + 18 * (i + 1) / n, 1), stage=f"Slaytlar çiziliyor ({i + 1}/{n})")
        doc.close()

        # 3) süreler
        default = max(1.0, float(opt.get("seconds") or 8))
        durs = [default] * n
        used_timings = False
        if opt.get("use_timings"):
            info = pptx_slide_info(src)
            if info:
                vis = [x for x in info if not x["hidden"]]
                if len(vis) == n:
                    durs = [max(1.0, x["adv"]) if x["adv"] else default for x in vis]
                    used_timings = any(x["adv"] for x in vis)
        fade = max(0.0, min(3.0, float(opt.get("fade") or 0)))
        if n > 1 and fade > 0:
            fade = min(fade, min(durs) * 0.45)
        total = sum(durs)

        # 4) ffmpeg
        music = MU.path_of(self.store, opt.get("music_id")) if opt.get("music_id") else None
        self._set(jid, status="encoding", stage="Video oluşturuluyor…", progress=32, slides=n, duration=total,
                  used_timings=used_timings)
        out_tmp = wd / "out.mp4"
        cmd = [M.FFMPEG, "-y", "-v", "error", "-nostats", "-progress", "pipe:1"]
        use_x = fade > 0 and n > 1
        for d, png in zip(durs, pngs):
            cmd += ["-loop", "1", "-framerate", str(FPS), "-t", f"{d + (fade if use_x else 0):.3f}", "-i", str(png)]
        if music:
            cmd += ["-stream_loop", "-1", "-i", str(music)]
        prep = f"scale={W}:{H}:force_original_aspect_ratio=decrease,pad={W}:{H}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,format=yuv420p,fps={FPS}"
        fc = [f"[{i}:v]{prep}[v{i}]" for i in range(n)]
        if n == 1:
            last = "v0"
        elif use_x:
            last, acc = "v0", 0.0
            for i in range(1, n):
                acc += durs[i - 1]
                out = f"x{i}"
                fc.append(f"[{last}][v{i}]xfade=transition=fade:duration={fade:.3f}:offset={acc:.3f}[{out}]")
                last = out
        else:
            fc.append("".join(f"[v{i}]" for i in range(n)) + f"concat=n={n}:v=1:a=0[vcat]")
            last = "vcat"
        maps = ["-map", f"[{last}]"]
        if music:
            vol = max(0.0, min(1.0, float(opt.get("music_volume", 30)) / 100))
            fin, fout = min(2.0, total / 4), min(3.0, total / 4)
            fc.append(f"[{n}:a]aresample=44100,aformat=channel_layouts=stereo,volume={vol:.3f},"
                      f"afade=t=in:st=0:d={fin:.2f},afade=t=out:st={max(0.0, total - fout):.2f}:d={fout:.2f}[aout]")
            maps += ["-map", "[aout]"]
        graph = ";".join(fc)
        if len(graph) < 12000:
            cmd += ["-filter_complex", graph]            # her ffmpeg sürümünde çalışır
        else:                                            # çok uzun grafik: dosyadan oku (ffmpeg 7+ '-/filter_complex')
            script = wd / "graph.txt"
            script.write_text(graph, encoding="utf-8")
            cmd += ["-/filter_complex", str(script)]
        cmd += maps + [
            "-t", f"{total:.3f}", "-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-tune", "stillimage",
            "-pix_fmt", "yuv420p", "-r", str(FPS)]
        if music:
            cmd += ["-c:a", "aac", "-b:a", "192k"]
        cmd += ["-movflags", "+faststart", str(out_tmp)]

        p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, errors="replace",
                             creationflags=M.NO_WINDOW)
        self.procs[jid] = p
        err_buf = []
        t_err = threading.Thread(target=lambda: err_buf.append(p.stderr.read()), daemon=True)
        t_err.start()
        last_push = 0
        for line in p.stdout:
            if line.startswith("out_time_us=") or line.startswith("out_time_ms="):
                try:
                    t = int(line.split("=", 1)[1]) / 1_000_000
                except ValueError:
                    continue
                if time.time() - last_push > 1.5:
                    last_push = time.time()
                    self._set(jid, progress=round(32 + 66 * max(0, min(1, t / total)), 1),
                              stage=f"Video kodlanıyor ({int(t)} / {int(total)} sn)")
            if jid in self.cancelled:
                p.kill()
        p.wait()
        t_err.join(timeout=5)
        self.procs.pop(jid, None)
        self._check(jid)
        if p.returncode != 0 or not out_tmp.exists():
            raise RuntimeError("ffmpeg hatası: " + ("".join(err_buf)).strip()[-300:])

        # 5) kütüphaneye ekle
        self._set(jid, stage="Kütüphaneye ekleniyor…", progress=99)
        mid = uuid.uuid4().hex[:10]
        final = MEDIA_DIR / f"{mid}.mp4"
        shutil.move(str(out_tmp), final)
        s = M.summarize(M.probe(final))
        thumb = None
        tp = THUMB_DIR / f"{mid}.jpg"
        if M.make_thumb(final, tp, s["duration"]):
            thumb = tp.name
        display = (job.get("title") or Path(job["name"]).stem) + ".mp4"
        entry = {
            "id": mid, "kind": "video", "original_name": display, "filename": final.name,
            "size": final.stat().st_size, "created": time.time(), "status": "ready",
            "duration": s["duration"] or total, "width": s["width"], "height": s["height"], "vcodec": s["vcodec"],
            "thumb": thumb, "error": None, "warning": None, "progress": None, "from_slides": True,
        }

        def fn(st):
            st["media"][mid] = entry
            j = st["video_jobs"].get(jid)
            if j:
                j.update(status="done", progress=100, stage="Tamamlandı", media_id=mid, finished=time.time())
            if opt.get("add_to_playlist"):
                tgt = st["playlist"]
                sid = opt.get("screen") or "main"
                if sid != "main":
                    scr = next((x for x in st.get("screens", []) if x["id"] == sid), None)
                    if scr:
                        tgt = scr["playlist"]
                tgt.append({"uid": uuid.uuid4().hex[:8], "media_id": mid, "duration": None})
        self.store.update(fn)
        self.notify()
        log.info("Sunum → video tamamlandı: %s (%d slayt, %.0f sn, müzik: %s)", display, n, total,
                 opt.get("music_id") or "yok")
