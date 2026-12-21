"""Takvimli yayın zamanlayıcısı.

Bir takvim kaydı belirlenen anda normal çalma listesini keser, kendi videolarını oynatır,
bitince oynatıcı normal yayına kaldığı videodan/saniyeden döner.

Kayıt biçimi (state["schedules"]):
  {id, name, enabled, items:[{media_id, duration}],
   repeat: "once" | "daily" | "weekly", date: "YYYY-MM-DD", time: "HH:MM", days: [0..6] (0 = Pazartesi),
   start_mode: "now" | "after_current",
   play: "count" | "until", count: 1, until: "HH:MM", last_fired: "YYYY-MM-DDTHH:MM"}
"""
import datetime as dt
import logging
import time

log = logging.getLogger("kiosksign")

GRACE_MIN = 10          # PC geç açılırsa, başlangıçtan en fazla 10 dk sonrasına kadar yine başlat
UNKNOWN_SEC = 600       # süresi bilinmeyen video için güvenlik payı


def occurrence(sch, now: dt.datetime):
    """Bugünkü (veya tek seferlik) başlama anı; yoksa None."""
    try:
        hh, mm = map(int, (sch.get("time") or "00:00").split(":")[:2])
    except ValueError:
        return None
    rep = sch.get("repeat", "once")
    if rep == "once":
        try:
            d = dt.date.fromisoformat(sch.get("date") or "")
        except ValueError:
            return None
    elif rep == "daily":
        d = now.date()
    else:  # weekly
        if now.weekday() not in (sch.get("days") or []):
            return None
        d = now.date()
    return dt.datetime.combine(d, dt.time(hh, mm))


def item_seconds(item, media, default_img, menu_sec=None, info_sec=None):
    m = media.get(item["media_id"])
    if not m:
        return 0
    if m["kind"] == "menu":
        return float(item.get("duration") or menu_sec or default_img or 10)
    if m["kind"] == "info":
        return float(item.get("duration") or info_sec or default_img or 10)
    if m["kind"] == "image":
        return float(item.get("duration") or default_img or 10)
    return float(m.get("duration") or UNKNOWN_SEC)


def build_run(sch, state, now: dt.datetime, occ_key: str):
    media = state["media"]
    items = [i for i in sch.get("items", []) if i.get("media_id") in media
             and media[i["media_id"]].get("status") == "ready"]
    if not items:
        return None
    default_img = state["player"].get("default_image_duration", 10)
    menu_sec = (state.get("menu") or {}).get("slide_seconds")
    info_sec = (state.get("info") or {}).get("slide_seconds")
    one_round = sum(item_seconds(i, media, default_img, menu_sec, info_sec) for i in items)
    run = {
        "key": f'{sch["id"]}-{occ_key}', "schedule_id": sch["id"], "name": sch.get("name") or "Takvimli yayın",
        "items": items, "play": sch.get("play", "count"), "count": max(1, int(sch.get("count") or 1)),
        "start_mode": sch.get("start_mode", "now"), "started": time.time(), "until_ts": None,
    }
    if run["play"] == "until":
        try:
            hh, mm = map(int, (sch.get("until") or "").split(":")[:2])
            end = dt.datetime.combine(now.date(), dt.time(hh, mm))
            if end <= now:
                end += dt.timedelta(days=1)
            run["until_ts"] = end.timestamp()
            run["expected_end"] = run["until_ts"]
        except ValueError:
            run["play"] = "count"
    if run["play"] == "count":
        # oynatıcı "bitti" diyemezse (kapalıysa) bu süre sonunda sunucu normale döner
        extra = 900 if run["start_mode"] == "after_current" else 0
        run["expected_end"] = run["started"] + one_round * run["count"] + 120 + extra
    return run


def due_schedules(state, now: dt.datetime):
    """Şu an başlaması gereken takvimler: [(schedule, occ_key)]"""
    out = []
    for sch in state.get("schedules", []):
        if not sch.get("enabled", True):
            continue
        occ = occurrence(sch, now)
        if occ is None:
            continue
        key = occ.strftime("%Y-%m-%dT%H:%M")
        if sch.get("last_fired") == key:
            continue
        if occ <= now < occ + dt.timedelta(minutes=GRACE_MIN):
            out.append((sch, key))
    out.sort(key=lambda x: x[1])
    return out
