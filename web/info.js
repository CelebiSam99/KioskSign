/* Köşe bilgi kutusu: hava durumu, döviz, altın, kripto, namaz vakitleri.
   Veriler sunucuda çekilir (state.info_data); burada yalnızca çizilir ve kartlar arasında döndürülür. */
(function () {
  const DAYS = ['Paz', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'];
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const fmt = (n, d = 2) => Number(n).toLocaleString('tr-TR', { minimumFractionDigits: d, maximumFractionDigits: d });
  const trDate = (s) => { const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(s || ''); return m ? `${m[3]}.${m[2]}.${m[1]}` : (s || ''); };
  const deg = (n) => (n == null ? '–' : Math.round(n) + '°');

  // WMO hava kodu -> [açıklama, simge]
  function wmo(c) {
    if (c === 0) return ['Açık', 'sun'];
    if (c === 1) return ['Çoğunlukla açık', 'sun'];
    if (c === 2) return ['Parçalı bulutlu', 'part'];
    if (c === 3) return ['Kapalı', 'cloud'];
    if (c === 45 || c === 48) return ['Sisli', 'fog'];
    if (c >= 51 && c <= 57) return ['Çiseleme', 'rain'];
    if (c >= 61 && c <= 67) return ['Yağmurlu', 'rain'];
    if (c >= 71 && c <= 77) return ['Karlı', 'snow'];
    if (c >= 80 && c <= 82) return ['Sağanak', 'rain'];
    if (c === 85 || c === 86) return ['Kar sağanağı', 'snow'];
    if (c >= 95) return ['Gök gürültülü', 'storm'];
    return ['—', 'cloud'];
  }
  const ICON = {
    sun: '<circle cx="24" cy="24" r="9" fill="currentColor"/><g stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M24 4v6M24 38v6M4 24h6M38 24h6M10 10l4 4M34 34l4 4M10 38l4-4M34 14l4-4"/></g>',
    cloud: '<path d="M14 36a8 8 0 0 1-1-16 11 11 0 0 1 21 2 7 7 0 0 1-1 14z" fill="currentColor"/>',
    part: '<circle cx="18" cy="16" r="7" fill="currentColor" opacity=".55"/><path d="M15 38a8 8 0 0 1-1-16 11 11 0 0 1 21 2 7 7 0 0 1-1 14z" fill="currentColor"/>',
    rain: '<path d="M14 28a8 8 0 0 1-1-16 11 11 0 0 1 21 2 7 7 0 0 1-1 14z" fill="currentColor"/><g stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M16 34l-2 7M25 34l-2 7M34 34l-2 7"/></g>',
    snow: '<path d="M14 28a8 8 0 0 1-1-16 11 11 0 0 1 21 2 7 7 0 0 1-1 14z" fill="currentColor"/><g fill="currentColor"><circle cx="16" cy="37" r="2.4"/><circle cx="25" cy="41" r="2.4"/><circle cx="34" cy="37" r="2.4"/></g>',
    storm: '<path d="M14 28a8 8 0 0 1-1-16 11 11 0 0 1 21 2 7 7 0 0 1-1 14z" fill="currentColor"/><path d="M26 28l-7 10h6l-3 8 10-12h-6z" fill="#f2a93b"/>',
    fog: '<g stroke="currentColor" stroke-width="3.4" stroke-linecap="round"><path d="M8 18h32M12 26h28M8 34h32"/></g>',
  };
  const icon = (k, cls) => `<svg class="${cls || 'ib-ic'}" viewBox="0 0 48 48" aria-hidden="true">${ICON[k] || ICON.cloud}</svg>`;

  function cardWeather(d, cfg) {
    const w = d.weather; if (!w) return null;
    const [desc, ic] = wmo(w.code);
    const days = (w.days || []).slice(1, 4).map((x) => {
      const [, di] = wmo(x.code); const dd = new Date(x.date + 'T12:00:00');
      return `<div class="ib-day"><span>${DAYS[dd.getDay()]}</span>${icon(di, 'ib-ic sm')}<b>${deg(x.tmax)}</b><i>${deg(x.tmin)}</i></div>`;
    }).join('');
    return `<div class="ib-h">${esc(cfg.city.name)}</div>
      <div class="ib-now">${icon(ic, 'ib-ic big')}<div class="ib-temp">${deg(w.temp)}</div></div>
      <div class="ib-desc">${esc(desc)}</div>
      <div class="ib-sub">Hissedilen ${deg(w.feels)} · Nem %${Math.round(w.humidity ?? 0)} · ${Math.round(w.wind ?? 0)} km/sa</div>
      <div class="ib-days">${days}</div>`;
  }
  // Tam ekranda çok günlük tahmin: solda anlık durum, sağda günler şeridi
  function weatherWide(d, cfg) {
    const w = d.weather; if (!w) return null;
    const [desc, ic] = wmo(w.code);
    const list = (w.days || []).slice(1, 1 + (cfg.forecast_days || 3));
    const days = list.map((x) => {
      const [dn, di] = wmo(x.code); const dd = new Date(x.date + 'T12:00:00');
      return `<div class="ib-day"><span>${DAYS[dd.getDay()]} ${dd.getDate()}</span>${icon(di, 'ib-ic')}<b>${deg(x.tmax)}</b><i>${deg(x.tmin)}</i><em>${esc(dn)}</em></div>`;
    }).join('');
    return `<div class="ib-wide"><div class="ib-cur"><div class="ib-h">${esc(cfg.city.name)}</div>
      <div class="ib-now">${icon(ic, 'ib-ic big')}<div class="ib-temp">${deg(w.temp)}</div></div>
      <div class="ib-desc">${esc(desc)}</div>
      <div class="ib-sub">Hissedilen ${deg(w.feels)} · Nem %${Math.round(w.humidity ?? 0)} · ${Math.round(w.wind ?? 0)} km/sa</div></div>
      <div class="ib-days wide" style="grid-template-columns:repeat(${list.length || 1},1fr)">${days}</div></div>`;
  }
  function cardFx(d) {
    const f = d.fx; if (!f || !Object.keys(f.rates || {}).length) return null;
    const rows = Object.entries(f.rates).map(([c, v]) => `<div class="ib-row"><span>${c}</span><b>${fmt(v)} ₺</b></div>`).join('');
    return `<div class="ib-h">Döviz kurları</div>${rows}<div class="ib-sub">${esc(trDate(f.date))}</div>`;
  }
  function cardGold(d) {
    const g = d.gold; if (!g) return null;
    return `<div class="ib-h">Altın</div>
      <div class="ib-row"><span>Gram</span><b>${fmt(g.gram)} ₺</b></div>
      <div class="ib-row"><span>Çeyrek (≈)</span><b>${fmt(g.ceyrek)} ₺</b></div>
      <div class="ib-row"><span>Ons</span><b>${fmt(g.ons_try, 0)} ₺</b></div>
      <div class="ib-sub">Ons fiyatından hesaplanır; kuyumcu fiyatından farklı olabilir</div>`;
  }
  function cardCrypto(d) {
    const c = d.crypto; if (!c || !Object.keys(c.coins || {}).length) return null;
    const names = { BTC: 'Bitcoin', ETH: 'Ethereum' };
    const rows = Object.entries(c.coins).map(([k, v]) => {
      const ch = v.chg == null ? '' : `<i class="${v.chg >= 0 ? 'up' : 'dn'}">${v.chg >= 0 ? '▲' : '▼'} %${fmt(Math.abs(v.chg), 1)}</i>`;
      return `<div class="ib-row"><span>${names[k] || k}</span><b>${fmt(v.try, 0)} ₺</b>${ch}</div>`;
    }).join('');
    return `<div class="ib-h">Kripto</div>${rows}<div class="ib-sub">24 saatlik değişim</div>`;
  }
  function cardPrayer(d, cfg) {
    const p = d.prayer; if (!p) return null;
    const list = [['İmsak', p.imsak], ['Güneş', p.gunes], ['Öğle', p.ogle], ['İkindi', p.ikindi], ['Akşam', p.aksam], ['Yatsı', p.yatsi]];
    const now = new Date(); const cur = now.getHours() * 60 + now.getMinutes();
    let next = list.findIndex(([, t]) => { const m = /(\d+):(\d+)/.exec(t || ''); return m && (+m[1] * 60 + +m[2]) > cur; });
    const rows = list.map(([n, t], i) => `<div class="ib-row${i === next ? ' next' : ''}"><span>${n}</span><b>${esc(t)}</b></div>`).join('');
    return `<div class="ib-h">Namaz vakitleri · ${esc(cfg.city.name)}</div>${rows}`;
  }

  const BUILD = { weather: cardWeather, fx: cardFx, gold: cardGold, crypto: cardCrypto, prayer: cardPrayer };

  function render(box, state, screen) {
    const cfg = state && state.info; const data = state && state.info_data;
    if (!cfg || !cfg.enabled || !data) { stop(box); box.style.display = 'none'; return; }
    const cards = [];
    ['weather', 'fx', 'gold', 'crypto', 'prayer'].forEach((k) => {
      if (!cfg.cards[k]) return;
      const h = BUILD[k](data, cfg);
      if (h) cards.push(`<section class="ib-card" data-k="${k}">${h}</section>`);
    });
    if (!cards.length) { stop(box); box.style.display = 'none'; return; }

    const u = Math.min(screen.clientWidth, screen.clientHeight * 1.7778) / 100;   // 1 birim = ekran genişliğinin %1'i (16:9'a göre)
    box.style.display = '';
    box.className = `infobox ${cfg.position} ${cfg.theme}`;
    box.style.setProperty('--iu', (u * (cfg.size || 1)) + 'px');
    box.style.setProperty('--io', cfg.opacity == null ? 0.92 : cfg.opacity);

    const sig = JSON.stringify([cards, cfg.rotate_seconds]);
    if (box._sig !== sig) {
      box._sig = sig;
      box.innerHTML = cards.join('') + (cards.length > 1 ? `<div class="ib-dots">${cards.map(() => '<i></i>').join('')}</div>` : '');
      if (box._idx == null || box._idx >= cards.length) box._idx = 0;
    }
    show(box);
    stop(box);
    if (cards.length > 1) box._t = setInterval(() => { box._idx = (box._idx + 1) % cards.length; show(box); }, Math.max(3, cfg.rotate_seconds || 8) * 1000);
  }
  function show(box) {
    const cs = box.querySelectorAll('.ib-card'), ds = box.querySelectorAll('.ib-dots i');
    cs.forEach((c, i) => c.classList.toggle('on', i === box._idx));
    ds.forEach((d, i) => d.classList.toggle('on', i === box._idx));
  }
  function stop(box) { if (box._t) { clearInterval(box._t); box._t = null; } }

  // Tam ekran bilgi slaytı: açık kartların hepsi aynı anda, ızgara düzeninde
  function renderFull(host, state) {
    const cfg = state && state.info, data = state && state.info_data;
    if (!cfg || !data) { host.innerHTML = ''; return; }
    const wide = !!cfg.cards.weather && (cfg.forecast_days || 3) > 3 && !!data.weather;
    const cards = [];
    ['weather', 'fx', 'gold', 'crypto', 'prayer'].forEach((k) => {
      if (!cfg.cards[k]) return;
      if (k === 'weather' && wide) return;
      const h = BUILD[k](data, cfg);
      if (h) cards.push(`<section class="ib-card" data-k="${k}">${h}</section>`);
    });
    const wideHtml = wide ? `<section class="ib-card wide" data-k="weather">${weatherWide(data, cfg)}</section>` : '';
    const u = Math.min(host.clientWidth || 1920, (host.clientHeight || 1080) * 1.7778) / 100;
    const n = cards.length;
    if (n === 5) cards[4] = cards[4].replace('<section ', '<section style="grid-column: span 2" ');   // 3 sütunda son kart boşluğu doldurur
    const cols = wide ? Math.max(1, Math.min(n, 4)) : (n <= 3 ? Math.max(1, n) : (n === 4 ? 2 : 3));
    const k = wide ? (n === 0 ? 1.7 : n <= 2 ? 1.5 : n === 3 ? 1.3 : 0.98) : (n <= 1 ? 2.1 : n === 2 ? 1.8 : n === 3 ? 1.5 : n === 4 ? 1.15 : 0.95);
    const sig = JSON.stringify([cards, wideHtml, cfg.theme, cols, Math.round(u)]);
    if (host._sig === sig) return;
    host._sig = sig;
    host.className = 'ifhost ifull ' + (cfg.theme === 'light' ? 'light' : 'dark');
    host.style.setProperty('--iu', (u * k) + 'px');
    host.style.setProperty('--hu', u + 'px');
    host.style.setProperty('--cols', cols);
    const date = new Date().toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric', weekday: 'long' });
    host.innerHTML = `<div class="if-head"><div><b>${esc(cfg.city.name)}</b><span class="lv-date-full">${esc(date)}</span></div><div class="if-time lv-time">${new Date().toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}</div></div>
      <div class="if-grid${wide ? ' has-wide' : ''}">${wideHtml}${wide ? `<div class="if-rest">${cards.join('')}</div>` : (cards.join('') || '<div class="if-empty">Gösterilecek veri yok. Bilgi Kutusu sekmesinden kartları açın ve internet bağlantısını kontrol edin.</div>')}</div>`;
  }

  window.InfoBox = { render, renderFull, wmo, icon };
})();
