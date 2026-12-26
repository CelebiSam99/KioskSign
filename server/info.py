"""Bilgi kutusu verileri: hava durumu, döviz, altın, kripto, namaz vakitleri.

Hepsi ücretsiz ve anahtarsız servislerdir (public-apis listesi):
  - Open-Meteo            https://open-meteo.com            hava durumu + şehir arama
  - Currency-api          https://github.com/fawazahmed0/exchange-api   döviz / altın (XAU) / kripto
  - Frankfurter           https://frankfurter.dev           döviz (yedek, AB Merkez Bankası)
  - CoinGecko             https://www.coingecko.com         kripto (24 saat değişim)
  - Aladhan               https://aladhan.com               namaz vakitleri (Diyanet yöntemi)

Veriler sunucuda çekilir ve oynatıcıya durumla birlikte gönderilir; yayın tarayıcısının doğrudan
internete çıkması gerekmez. Bir servis çalışmazsa son başarılı veri gösterilmeye devam eder.
"""
import datetime as dt
import json
import logging
import urllib.parse
import urllib.request

log = logging.getLogger("kiosksign.info")
UA = {"User-Agent": "KioskSign/1.4 (+https://github.com/CelebiSam99/KioskSign)", "Accept": "application/json"}
OUNCE_G = 31.1034768
CEYREK_SAF_G = 1.75 * 0.916     # çeyrek altın: 1,75 g, 22 ayar


def _get(url, timeout=12):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def _first(urls):
    last = None
    for u in urls:
        try:
            return _get(u)
        except Exception as exc:
            last = exc
    raise last


# ------------------------------------------------------------------ şehir arama / hava
def geocode(q, count=6):
    url = "https://geocoding-api.open-meteo.com/v1/search?" + urllib.parse.urlencode(
        {"name": q, "count": count, "language": "tr", "format": "json"})
    out = []
    for r in (_get(url).get("results") or []):
        out.append({"name": r.get("name"), "admin": r.get("admin1") or "", "country": r.get("country") or "",
                    "lat": r.get("latitude"), "lon": r.get("longitude"), "tz": r.get("timezone") or ""})
    return out


def parse_weather(j, keep=4):
    cur = j.get("current") or {}
    d = j.get("daily") or {}
    days = []
    for i, day in enumerate(d.get("time") or []):
        days.append({"date": day, "code": (d.get("weather_code") or [None])[i],
                     "tmax": (d.get("temperature_2m_max") or [None])[i],
                     "tmin": (d.get("temperature_2m_min") or [None])[i]})
    return {"temp": cur.get("temperature_2m"), "feels": cur.get("apparent_temperature"),
            "code": cur.get("weather_code"), "wind": cur.get("wind_speed_10m"),
            "humidity": cur.get("relative_humidity_2m"), "days": days[:keep], "tz": j.get("timezone")}


def fetch_weather(city, ahead=3):
    url = "https://api.open-meteo.com/v1/forecast?" + urllib.parse.urlencode({
        "latitude": city["lat"], "longitude": city["lon"], "timezone": "auto", "forecast_days": ahead + 1,
        "current": "temperature_2m,apparent_temperature,weather_code,wind_speed_10m,relative_humidity_2m",
        "daily": "weather_code,temperature_2m_max,temperature_2m_min"})
    return parse_weather(_get(url), ahead + 1)


# ------------------------------------------------------------------ döviz / altın / kripto
def parse_try_rates(j):
    """currency-api: 1 TRY kaç birim -> ters çevirip 1 birim kaç TRY."""
    per = j.get("try") or {}
    inv = {k.upper(): (1.0 / v) for k, v in per.items() if isinstance(v, (int, float)) and v > 0}
    return j.get("date"), inv


def fetch_money(codes):
    """(fx, gold, crypto_fallback) — tek istekle."""
    j = _first(["https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/try.json",
                "https://latest.currency-api.pages.dev/v1/currencies/try.json"])
    date, inv = parse_try_rates(j)
    fx = {"date": date, "rates": {c: inv[c] for c in codes if c in inv}}
    gold = None
    if "XAU" in inv:
        gram = inv["XAU"] / OUNCE_G
        gold = {"date": date, "gram": gram, "ceyrek": gram * CEYREK_SAF_G, "ons_try": inv["XAU"]}
    crypto = {"date": date, "coins": {k: {"try": inv[k], "chg": None} for k in ("BTC", "ETH") if k in inv}}
    return fx, gold, crypto


def fetch_fx_fallback(codes):
    rates = {}
    for c in codes:
        j = _get(f"https://api.frankfurter.dev/v1/latest?base={c}&symbols=TRY")
        if (j.get("rates") or {}).get("TRY"):
            rates[c] = j["rates"]["TRY"]
    return {"date": dt.date.today().isoformat(), "rates": rates}


def fetch_crypto():
    j = _get("https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum&vs_currencies=try&include_24hr_change=true")
    coins = {}
    for sym, cid in (("BTC", "bitcoin"), ("ETH", "ethereum")):
        v = j.get(cid) or {}
        if v.get("try"):
            coins[sym] = {"try": v["try"], "chg": v.get("try_24h_change")}
    return {"date": dt.date.today().isoformat(), "coins": coins}


# ------------------------------------------------------------------ namaz vakitleri
def today_in(tz):
    try:
        from zoneinfo import ZoneInfo
        return dt.datetime.now(ZoneInfo(tz)).date()
    except Exception:
        return dt.date.today()


def parse_prayer(j, date):
    t = (j.get("data") or {}).get("timings") or {}
    keys = [("imsak", "Fajr"), ("gunes", "Sunrise"), ("ogle", "Dhuhr"), ("ikindi", "Asr"), ("aksam", "Maghrib"), ("yatsi", "Isha")]
    return {"date": date.isoformat(), **{k: str(t.get(a, ""))[:5] for k, a in keys}}


def fetch_prayer(city):
    d = today_in(city.get("tz") or "Europe/Istanbul")
    q = {"latitude": city["lat"], "longitude": city["lon"], "method": 13}
    if city.get("tz"):
        q["timezonestring"] = city["tz"]
    url = f"https://api.aladhan.com/v1/timings/{d.strftime('%d-%m-%Y')}?" + urllib.parse.urlencode(q)
    return parse_prayer(_get(url), d)


# ------------------------------------------------------------------ yenileme
def refresh(store, push, force=False):
    """Açık kartlar için gerekli verileri (süresi geçmişse) çeker. Bloklar; iş parçacığında çalıştırın."""
    import time
    now = time.time()
    snap = store.snapshot()
    cfg, data = snap["info"], snap["info_data"]
    def _wants(k):
        T = snap.get(k, {})
        return bool(T.get("enabled") and (T.get("auto_weather") or (T.get("popup_enabled") and T.get("popup_content") in ("both", "weather"))))
    tick_weather = _wants("ticker") or _wants("ticker2")
    in_list = any(i.get("media_id") == "info" for i in snap.get("playlist", [])) or any(
        i.get("media_id") == "info" for sc in snap.get("screens", []) for i in sc.get("playlist", [])) or any(
        i.get("media_id") == "info" for sc in snap.get("schedules", []) for i in sc.get("items", []))
    if not cfg.get("enabled") and not tick_weather and not in_list and not force:
        return
    cards, city = dict(cfg["cards"]), cfg["city"]
    if tick_weather:
        cards["weather"] = True
    if not cfg.get("enabled") and not in_list:
        cards = {k: (v if k == "weather" and tick_weather else (v if force else False)) for k, v in cards.items()}
    codes = [c for c in cfg.get("currencies", []) if isinstance(c, str)]
    every = max(5, int(cfg.get("refresh_minutes", 15))) * 60
    stamps = data.get("stamps", {})
    res, errs, newst = {}, {}, dict(stamps)

    def due(key, period):
        return force or now - stamps.get(key, 0) >= period

    key_city = f"{city['lat']:.3f},{city['lon']:.3f},{cfg.get('forecast_days') or 3}"
    if stamps.get("city") != key_city:
        force = True
        newst["city"] = key_city

    if cards.get("weather") and due("weather", every):
        try:
            res["weather"] = fetch_weather(city, int(cfg.get("forecast_days") or 3)); newst["weather"] = now
        except Exception as exc:
            errs["weather"] = f"{type(exc).__name__}: {exc}"
    money_needed = cards.get("fx") or cards.get("gold") or cards.get("crypto")
    if money_needed and due("money", max(every, 1800)):
        try:
            fx, gold, crypto = fetch_money([c.upper() for c in codes])
            if cards.get("fx"):
                res["fx"] = fx
            if cards.get("gold") and gold:
                res["gold"] = gold
            if cards.get("crypto"):
                res["crypto"] = crypto
            newst["money"] = now
        except Exception as exc:
            errs["fx"] = f"{type(exc).__name__}: {exc}"
            if cards.get("fx"):
                try:
                    res["fx"] = fetch_fx_fallback([c.upper() for c in codes]); newst["money"] = now; errs.pop("fx", None)
                except Exception as exc2:
                    errs["fx"] = f"{type(exc2).__name__}: {exc2}"
    if cards.get("crypto") and due("crypto", max(every, 600)):
        try:
            res["crypto"] = fetch_crypto(); newst["crypto"] = now; errs.pop("crypto", None)
        except Exception as exc:
            errs["crypto"] = f"{type(exc).__name__}: {exc}"
    if cards.get("prayer"):
        today = today_in(city.get("tz") or "Europe/Istanbul").isoformat()
        have = (data.get("prayer") or {}).get("date")
        if force or have != today or now - stamps.get("prayer", 0) > 6 * 3600:
            try:
                res["prayer"] = fetch_prayer(city); newst["prayer"] = now
            except Exception as exc:
                errs["prayer"] = f"{type(exc).__name__}: {exc}"

    if not res and not errs:
        return

    def apply(s):
        d = s["info_data"]
        d.update(res)
        d["stamps"] = newst
        d["errors"] = {**{k: v for k, v in d.get("errors", {}).items() if k not in res}, **errs}
        if res:
            d["updated"] = now
    store.update(apply, save=False)
    for k, v in errs.items():
        log.warning("Bilgi kutusu (%s): %s", k, v)
    push()
