"""Örnek arka plan müziklerini üretir (sözsüz, sakin, telifsiz).

Parçaların tamamı bu betikle sentezlenir; dış bir kaynaktan alınmış kayıt yoktur, bu yüzden
telif/lisans sorunu yoktur. Yeniden üretmek için:  python tools/generate_samples.py
Gereksinim: numpy, ffmpeg.   Çıktı: assets/music/*.mp3 + samples.json
"""
import json
import shutil
import subprocess
import sys
import tempfile
import wave
from pathlib import Path

import numpy as np

SR = 44100
OUT = Path(__file__).resolve().parent.parent / "assets" / "music"
NOTE = {n: i for i, n in enumerate(["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"])}


def hz(name):
    """'A4' -> 440 Hz"""
    n, o = name[:-1], int(name[-1])
    return 440.0 * 2 ** ((NOTE[n] + 12 * (o + 1) - 69) / 12)


def env(n, a, r):
    e = np.ones(n)
    a, r = int(a * SR), int(r * SR)
    if a:
        e[:a] = np.sin(np.linspace(0, np.pi / 2, a)) ** 2
    if r:
        e[-r:] *= np.cos(np.linspace(0, np.pi / 2, r)) ** 2
    return e


def pad_note(f, dur, attack=3.0, release=4.0, rng=None, bright=0.35):
    """Yumuşak pad: hafif detune edilmiş birkaç sinüs + zayıf tek harmonikler. -> (L, R)"""
    n = int(dur * SR)
    t = np.arange(n) / SR
    L = np.zeros(n)
    R = np.zeros(n)
    for k, amp in ((1, 1.0), (2, 0.35 * bright / 0.35), (3, 0.18), (4, 0.07)):
        for d, side in ((-0.0012, 0), (0.0012, 1), (0.0, 2)):
            ph = rng.uniform(0, 2 * np.pi)
            lfo = 1 + 0.002 * np.sin(2 * np.pi * rng.uniform(0.05, 0.2) * t + rng.uniform(0, 6))
            w = np.sin(2 * np.pi * f * k * (1 + d) * t * lfo + ph) * amp / k
            if side in (0, 2):
                L += w * (0.8 if side == 2 else 1.0)
            if side in (1, 2):
                R += w * (0.8 if side == 2 else 1.0)
    e = env(n, attack, release)
    return L * e, R * e


def pluck(f, dur=4.0, bell=0.25, pan=0.5):
    """Kalimba/çan benzeri kısa nota."""
    n = int(dur * SR)
    t = np.arange(n) / SR
    w = (np.sin(2 * np.pi * f * t) * np.exp(-t * 1.1)
         + 0.35 * np.sin(2 * np.pi * f * 2.0 * t) * np.exp(-t * 2.2)
         + bell * np.sin(2 * np.pi * f * 2.76 * t) * np.exp(-t * 5.0)
         + 0.10 * np.sin(2 * np.pi * f * 4.1 * t) * np.exp(-t * 8.0))
    w *= np.minimum(1, t / 0.006)            # tık sesini önle
    return w * (1 - pan), w * pan


def add(buf, sig, start):
    i = int(start * SR)
    L, R = sig
    n = min(len(L), buf.shape[1] - i)
    if n > 0:
        buf[0, i:i + n] += L[:n]
        buf[1, i:i + n] += R[:n]


def lowpass(x, cutoff, order=2):
    X = np.fft.rfft(x)
    fr = np.fft.rfftfreq(len(x), 1 / SR)
    X *= 1 / (1 + (fr / cutoff) ** (2 * order))
    return np.fft.irfft(X, len(x))


def reverb(buf, rt=3.5, wet=0.4, seed=1):
    rng = np.random.default_rng(seed)
    n = int(rt * SR)
    t = np.arange(n) / SR
    out = np.zeros_like(buf)
    for c in range(2):
        ir = rng.standard_normal(n) * np.exp(-t * (6.9 / rt))
        ir = lowpass(ir, 5000, 1)
        ir[:int(0.012 * SR)] *= np.linspace(0, 1, int(0.012 * SR))
        ir /= np.sqrt((ir ** 2).sum())
        size = 1 << int(np.ceil(np.log2(buf.shape[1] + n)))
        conv = np.fft.irfft(np.fft.rfft(buf[c], size) * np.fft.rfft(ir, size), size)[:buf.shape[1]]
        out[c] = conv
    return buf * (1 - wet) + out * wet


def finish(buf, fade_in=3, fade_out=6, rms=0.11):
    buf = buf - buf.mean(axis=1, keepdims=True)
    n = buf.shape[1]
    buf *= env(n, fade_in, fade_out)
    cur = np.sqrt((buf ** 2).mean())
    buf *= rms / max(cur, 1e-9)
    peak = np.abs(buf).max()
    if peak > 0.89:
        buf *= 0.89 / peak
    return buf


# ------------------------------------------------------------------ parçalar
def track_sabah(dur=156):
    rng = np.random.default_rng(11)
    buf = np.zeros((2, int((dur + 8) * SR)))
    prog = [("C3", ["E4", "G4", "B4", "D5"]), ("A2", ["E4", "A4", "C5", "E5"]),
            ("F2", ["C4", "F4", "A4", "E5"]), ("G2", ["D4", "G4", "B4", "E5"])]
    step = 13.0
    t = 0.0
    k = 0
    while t < dur:
        root, ch = prog[k % 4]
        add(buf, pad_note(hz(root), step + 6, 3.5, 5, rng, 0.2), t)
        add(buf, pad_note(hz(root) * 2, step + 6, 3.5, 5, rng, 0.2), t)
        for nme in ch:
            L, R = pad_note(hz(nme), step + 6, 4.5, 5.5, rng, 0.3)
            add(buf, (L * 0.30, R * 0.30), t)
        t += step
        k += 1
    scale = ["C5", "D5", "E5", "G5", "A5", "C6", "E6"]
    tt = 6.0
    while tt < dur - 8:
        f = hz(scale[rng.integers(0, len(scale))])
        L, R = pluck(f, 5.0, 0.2, rng.uniform(0.25, 0.75))
        add(buf, (L * 0.22, R * 0.22), tt)
        tt += rng.choice([3.5, 5.0, 6.5, 8.0])
    return finish(reverb(buf, 4.2, 0.45, 3)[:, :int(dur * SR)])


def track_bahce(dur=150):
    rng = np.random.default_rng(23)
    buf = np.zeros((2, int((dur + 8) * SR)))
    for t0 in np.arange(0, dur, 15.0):
        for nme, a in (("D2", 0.9), ("A2", 0.6), ("D3", 0.4), ("F#3", 0.22), ("A3", 0.22)):
            L, R = pad_note(hz(nme), 21, 5, 6, rng, 0.15)
            add(buf, (L * a, R * a), t0)
    pent = ["D4", "E4", "F#4", "A4", "B4", "D5", "E5", "F#5", "A5"]
    tt, i = 4.0, 0
    patterns = [[0, 2, 3, 5], [1, 3, 4, 6], [0, 3, 5, 7], [2, 4, 6, 8]]
    while tt < dur - 8:
        pat = patterns[int(rng.integers(0, 4))]
        for j in pat:
            L, R = pluck(hz(pent[j]), 4.5, 0.3, 0.3 + 0.4 * ((i + j) % 3) / 2)
            add(buf, (L * 0.20, R * 0.20), tt)
            tt += 0.9
            i += 1
        tt += rng.choice([4.0, 6.0, 8.0])
    return finish(reverb(buf, 3.6, 0.4, 5)[:, :int(dur * SR)])


def track_nefes(dur=150):
    rng = np.random.default_rng(37)
    n = int((dur + 8) * SR)
    buf = np.zeros((2, n))
    prog = [("E2", ["B3", "E4", "G4", "B4"]), ("C2", ["G3", "C4", "E4", "B4"]),
            ("D2", ["A3", "D4", "F#4", "A4"]), ("B1", ["F#3", "B3", "D4", "F#4"])]
    step = 18.0
    t, k = 0.0, 0
    while t < dur:
        root, ch = prog[k % 4]
        add(buf, pad_note(hz(root), step + 8, 5, 7, rng, 0.1), t)
        for nme in ch:
            L, R = pad_note(hz(nme), step + 8, 6, 7, rng, 0.2)
            add(buf, (L * 0.35, R * 0.35), t)
        t += step
        k += 1
    # dalga: alçak geçirilmiş gürültünün yavaş şişip inmesi
    for c in range(2):
        noise = lowpass(rng.standard_normal(n), 900, 2)
        tt = np.arange(n) / SR
        swell = 0.5 + 0.5 * np.sin(2 * np.pi * (0.085 + 0.01 * c) * tt + 1.7 * c)
        buf[c] += noise * (swell ** 2.2) * 0.9 * (np.abs(noise).max() ** -1) * 0.5
    return finish(reverb(buf, 3.0, 0.3, 9)[:, :int(dur * SR)])


TRACKS = [
    ("sabah", "Sabah Sakinliği", "Yumuşak piyano benzeri akorlar ve seyrek çan sesleri", track_sabah),
    ("bahce", "Huzur Bahçesi", "Derin pad üzerinde kalimba tınıları", track_bahce),
    ("nefes", "Derin Nefes", "Yavaş akorlar ve uzaktan dalga sesi", track_nefes),
]


def main():
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        sys.exit("ffmpeg bulunamadı")
    OUT.mkdir(parents=True, exist_ok=True)
    meta = []
    for key, name, mood, fn in TRACKS:
        print("üretiliyor:", name, flush=True)
        buf = fn()
        pcm = (np.clip(buf.T, -1, 1) * 32767).astype("<i2")
        with tempfile.TemporaryDirectory() as td:
            wav = Path(td) / "t.wav"
            with wave.open(str(wav), "wb") as w:
                w.setnchannels(2)
                w.setsampwidth(2)
                w.setframerate(SR)
                w.writeframes(pcm.tobytes())
            mp3 = OUT / f"{key}.mp3"
            subprocess.run([ffmpeg, "-y", "-v", "error", "-i", str(wav), "-c:a", "libmp3lame", "-b:a", "128k",
                            "-metadata", f"title={name}", "-metadata", "artist=KioskSign (sentezlenmiş)",
                            str(mp3)], check=True)
        meta.append({"id": f"sample-{key}", "name": name, "file": f"{key}.mp3", "mood": mood,
                     "duration": round(buf.shape[1] / SR, 1),
                     "credit": "KioskSign için sentezlenmiş özgün parça (telifsiz, serbestçe kullanılabilir)"})
    (OUT / "samples.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    print("tamam →", OUT)


if __name__ == "__main__":
    main()
