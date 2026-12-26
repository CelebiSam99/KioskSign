/* KioskSign yönetim paneli */
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];

  let S = null;    // seçili ekranın görünümü (çalma listesi/ekran ayarı/ses o ekrana göre)
  let RAW = null;  // sunucudan gelen ham durum
  let ST = null;   // seçili ekranın oynatıcı durumu
  let STRAW = null;
  let CUR = 'main'; // düzenlenen ekran
  try { CUR = localStorage.getItem('curScreen') || 'main'; } catch (e) { /* yok say */ }
  const SPATH = /^\/api\/(playlist|display)(\?|$)/;

  function viewOf(raw) {
    if (!raw) return raw;
    const scr = (raw.screens || []).find((x) => x.id === CUR);
    if (CUR !== 'main' && !scr) { CUR = 'main'; }
    if (CUR === 'main') return raw;
    return { ...raw, playlist: scr.playlist, display: scr.display,
             player: { ...raw.player, volume: scr.volume, muted: scr.muted } };
  }
  function statusOf(st) {
    if (!st || CUR === 'main' || !st.screens) return st;
    const e = st.screens[CUR] || { online: false, kiosk: false };
    return { ...st, player_online: e.online, main_online: e.kiosk, player: e.online ? { ...e, main: e.kiosk } : null };
  }
  const scrQ = (u) => (CUR === 'main' ? u : u + (u.includes('?') ? '&' : '?') + 'screen=' + encodeURIComponent(CUR));

  // ------------------------------------------------------------ yardımcılar
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = (n) => String(n).padStart(2, '0');
  const rid = () => Math.random().toString(36).slice(2, 10);   // crypto.randomUUID http'de yok
  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  const enc = encodeURIComponent;

  function fmtSize(b) {
    if (!b && b !== 0) return '—';
    const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0;
    while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
    return (i ? b.toFixed(b < 10 ? 1 : 0) : b) + ' ' + u[i];
  }
  function fmtDur(s) {
    if (s == null || !isFinite(s)) return '—';
    s = Math.round(s);
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    return h ? `${h}:${pad(m)}:${pad(x)}` : `${m}:${pad(x)}`;
  }

  async function api(method, url, body) {
    const opt = { method, headers: {} };
    if (SPATH.test(url) || (url === '/api/player' && method === 'PUT' && body && ('volume' in body || 'muted' in body) && CUR !== 'main')) url = scrQ(url);
    if (url === '/api/control' && CUR !== 'main' && body && !body.screen) body = { ...body, screen: CUR };
    if (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
    const r = await fetch(url, opt);
    if (!r.ok) {
      let msg = r.status + ' ' + r.statusText;
      try { const j = await r.json(); if (j.detail) msg = typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail); } catch (e) { /* yok say */ }
      throw new Error(msg);
    }
    const ct = r.headers.get('content-type') || '';
    return ct.includes('json') ? r.json() : r.text();
  }
  const run = (p, okMsg) => p.then(() => okMsg && toast(okMsg)).catch((e) => toast(e.message, 'err'));

  function toast(msg, type = 'ok') {
    const el = document.createElement('div');
    el.className = 'toast ' + type;
    el.textContent = msg;
    $('#toasts').appendChild(el);
    setTimeout(() => el.remove(), type === 'err' ? 6000 : 2500);
  }

  const isEditing = (container) => {
    const a = document.activeElement;
    return a && container.contains(a) && /INPUT|TEXTAREA|SELECT/.test(a.tagName);
  };

  // ------------------------------------------------------------ canlı önizleme (iframe)
  const lsGet = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* yok say */ } };
  const PV = { sound: false, hidden: lsGet('pvHidden') === '1', tab: 'yayin' };
  function frameIn(slotId) { return document.querySelector('#' + slotId + ' iframe'); }
  function postTo(f, msg) { try { f && f.contentWindow && f.contentWindow.postMessage(msg, location.origin); } catch (e) { /* yok say */ } }
  function ensureFrame(slotId, onLoad) {
    const slot = document.getElementById(slotId);
    if (!slot || slot.querySelector('iframe')) return;
    const f = document.createElement('iframe');
    f.allow = 'autoplay; fullscreen';
    f.setAttribute('allowfullscreen', '');
    f.title = 'Yayın önizleme';
    f.src = '/player?preview=1' + (CUR === 'main' ? '' : '&screen=' + encodeURIComponent(CUR));
    f.onload = () => { postTo(f, { type: 'sound', on: PV.sound }); if (onLoad) onLoad(f); };
    slot.appendChild(f);
  }
  function dropFrame(slotId) { const slot = document.getElementById(slotId); if (slot) slot.innerHTML = ''; }
  function syncFrames() {
    $('#live').classList.toggle('nopv', PV.hidden);
    if (PV.tab === 'yayin' && !PV.hidden) ensureFrame('pv-main'); else dropFrame('pv-main');
    if (PV.tab === 'ticker') ensureFrame('pv-ticker', () => postDraft()); else dropFrame('pv-ticker');
    if (PV.tab === 'ekran') ensureFrame('pv-display'); else dropFrame('pv-display');
    // Sabit mini canlı ekran: kendi sabit önizlemesi olmayan sekmelerde, Yayın sekmesinde ise büyük önizleme görünümden çıkınca
    const needMini = !PV.miniOff && (['takvim', 'logo', 'acil', 'sistem', 'sunum', 'bilgi'].includes(PV.tab)
      || (PV.tab === 'yayin' && !PV.hidden && !PV.cardVisible));
    $('#pv-float').style.display = needMini ? 'block' : 'none';
    $('#pv-float').classList.toggle('fold', PV.fold);
    if (needMini && !PV.fold) ensureFrame('pv-mini'); else dropFrame('pv-mini');
  }
  PV.fold = lsGet('pvFold') === '1'; PV.miniOff = false; PV.cardVisible = true;
  $('#pvf-fold').onclick = () => { PV.fold = !PV.fold; lsSet('pvFold', PV.fold ? '1' : '0'); syncFrames(); };
  $('#pvf-close').onclick = () => { PV.miniOff = true; syncFrames(); };
  $('#pvf-full').onclick = () => goFull('pv-mini');
  if ('IntersectionObserver' in window) {
    new IntersectionObserver((en) => { PV.cardVisible = en[0].isIntersecting; syncFrames(); }, { threshold: 0.15 }).observe($('#pv-card'));
  }

  function goFull(slotId) {
    const f = frameIn(slotId);
    if (f && f.requestFullscreen) f.requestFullscreen().catch((e) => toast('Tam ekran açılamadı: ' + e.message, 'err'));
  }
  $('#pv-full').onclick = () => goFull('pv-main');
  $('#tkpv-full').onclick = () => goFull('pv-ticker');
  $('#dspv-full').onclick = () => goFull('pv-display');
  $('#pv-reload').onclick = () => { dropFrame('pv-main'); syncFrames(); };
  $('#pv-hide').onclick = () => { PV.hidden = true; lsSet('pvHidden', '1'); syncFrames(); };
  $('#pv-show').onclick = () => { PV.hidden = false; lsSet('pvHidden', '0'); syncFrames(); };
  $('#pv-sound').onclick = () => {
    PV.sound = !PV.sound;
    $('#pv-sound').textContent = PV.sound ? '🔊 Ses açık' : '🔇 Ses kapalı';
    ['pv-main', 'pv-ticker'].forEach((id) => postTo(frameIn(id), { type: 'sound', on: PV.sound }));
  };


  // ------------------------------------------------------------ arayüz sürümü (klasik / modern)
  (function () {
    const root = document.documentElement;
    const syncUi = () => {
      $$('#ui-toggle button').forEach((b) => b.classList.toggle('on', b.dataset.ui === root.dataset.ui));
      $('#ui-theme').style.display = root.dataset.ui === 'modern' ? '' : 'none';
    };
    $$('#ui-toggle button').forEach((b) => { b.onclick = () => { try { localStorage.setItem('ui', b.dataset.ui); } catch (e) { /* yok say */ } location.reload(); }; });
    $('#ui-theme').onclick = () => {
      const th = root.dataset.theme === 'light' ? 'dark' : 'light';
      root.dataset.theme = th;
      try { localStorage.setItem('uiTheme', th); } catch (e) { /* yok say */ }
    };
    syncUi();
  })();

  // ------------------------------------------------------------ çoklu ekran
  const screenList = () => [{ id: 'main', name: (RAW && RAW.player.screen_name) || 'Ana ekran' }].concat((RAW && RAW.screens) || []);
  function selectScreen(id) {
    CUR = id;
    try { localStorage.setItem('curScreen', id); } catch (e) { /* yok say */ }
    S = viewOf(RAW); ST = statusOf(STRAW);
    ['pv-main', 'pv-ticker', 'pv-display', 'pv-mini'].forEach(dropFrame);
    syncFrames(); renderScreens(); renderAll();
  }
  $('#scr-sel').onchange = (e) => selectScreen(e.target.value);
  let scrSig = '';
  function renderScreens() {
    if (!RAW) return;
    if (CUR !== 'main' && !(RAW.screens || []).some((x) => x.id === CUR)) { selectScreen('main'); return; }
    const list = screenList();
    $('#scr-wrap').style.display = list.length > 1 ? '' : 'none';
    const sel = $('#scr-sel');
    const sig = list.map((x) => x.id + ':' + x.name).join('|') + '#' + CUR;
    if (sig !== scrSig) {
      scrSig = sig;
      sel.innerHTML = list.map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('');
      sel.value = CUR;
    }
    if (!$('#tab-ekranlar').classList.contains('on') || isEditing($('#ms-list'))) return;
    drawScreenCards();
  }
  let cardSig = '';
  function drawScreenCards() {
    const mons = (window.__mons || []);
    const sts = (STRAW && STRAW.screens) || {};
    const sig = JSON.stringify([RAW.screens, RAW.player.screen_name, RAW.player.volume, RAW.player.muted, CUR, mons.length,
      Object.keys(sts).map((k) => [k, sts[k].online, sts[k].kiosk, sts[k].status && sts[k].status.name])]);
    if (sig === cardSig) return;
    cardSig = sig;
    const base = location.origin;
    const monOpt = (v) => Array.from({ length: Math.max(mons.length, 2) }, (_, i) => `<option value="${i + 1}"${(v || 0) === i + 1 ? ' selected' : ''}>Monitör ${i + 1}${mons[i] ? ` (${mons[i].w}×${mons[i].h})` : ''}</option>`).join('');
    $('#ms-list').innerHTML = screenList().map((x) => {
      const main = x.id === 'main';
      const e = sts[x.id] || {};
      const vol = main ? RAW.player.volume : x.volume, muted = main ? RAW.player.muted : x.muted;
      const n = main ? RAW.playlist.length : x.playlist.length;
      const np = e.status && !e.status.idle && e.status.name ? '▶ ' + esc(e.status.name) : (e.online ? 'Boşta' : '');
      const url = base + '/player' + (main ? '' : '?screen=' + x.id);
      return `<div class="ms-card${x.id === CUR ? ' cur' : ''}" data-id="${esc(x.id)}">
        <div class="ms-top"><input class="input ms-name" value="${esc(x.name)}" maxlength="40">
          <span class="badge ${e.kiosk ? 'ok' : e.online ? 'mid' : 'bad'}">${e.kiosk ? 'Tam ekran açık' : e.online ? 'Tarayıcıda açık' : 'Çevrimdışı'}</span></div>
        <div class="ms-now">${n} öğe${np ? ' · ' + np : ''}</div>
        ${main ? '<div class="ms-row">Yayın bilgisayarının ana monitörü (Sistem/Ekran ayarındaki monitör seçimi geçerli).</div>' : `
        <div class="ms-row"><label><input type="checkbox" class="ms-local"${x.local ? ' checked' : ''}> Bu bilgisayarda aç</label>
          <select class="input ms-mon"${x.local ? '' : ' disabled'}>${monOpt(x.monitor)}</select></div>`}
        <div class="ms-row">Adres: <span class="ms-url">${esc(url)}</span> <button class="btn xs ms-copy">Kopyala</button></div>
        <div class="ms-row"><label>Ses <input type="range" class="ms-vol" min="0" max="100" value="${Math.round(vol * 100)}"></label>
          <label><input type="checkbox" class="ms-mute"${muted ? ' checked' : ''}> Sessiz</label></div>
        <div class="btnrow tight">
          <button class="btn xs primary ms-edit">Listeyi düzenle</button>
          ${main ? '' : '<button class="btn xs ms-copyfrom">Ana ekranın listesini kopyala</button>'}
          <button class="btn xs ms-id">Kimliklendir</button>
          ${main ? '' : '<button class="btn xs danger ms-del">Sil</button>'}
        </div></div>`;
    }).join('');
    $$('#ms-list .ms-card').forEach((c) => {
      const id = c.dataset.id, main = id === 'main';
      c.querySelector('.ms-name').onchange = (e) => run(api('PUT', '/api/screens/' + id, { name: e.target.value }), 'Kaydedildi');
      c.querySelector('.ms-edit').onclick = () => { selectScreen(id); showTab('yayin'); };
      c.querySelector('.ms-id').onclick = () => run(api('POST', '/api/control', { cmd: 'identify', screen: id }), 'Ekranda ad gösterildi');
      c.querySelector('.ms-copy').onclick = () => { try { navigator.clipboard.writeText(c.querySelector('.ms-url').textContent); toast('Adres kopyalandı'); } catch (e) { toast('Kopyalanamadı', 'err'); } };
      const vol = c.querySelector('.ms-vol'), mute = c.querySelector('.ms-mute');
      const saveVol = () => run(api('PUT', main ? '/api/player?screen=main' : '/api/screens/' + id,
        { volume: vol.value / 100, muted: mute.checked }));
      vol.onchange = saveVol; mute.onchange = saveVol;
      if (!main) {
        c.querySelector('.ms-local').onchange = (e) => run(api('PUT', '/api/screens/' + id, { local: e.target.checked }), e.target.checked ? 'Başlatıcı bu ekran için pencere açacak' : 'Kaydedildi');
        c.querySelector('.ms-mon').onchange = (e) => run(api('PUT', '/api/screens/' + id, { monitor: +e.target.value }), 'Monitör kaydedildi');
        c.querySelector('.ms-copyfrom').onclick = () => { if (confirm('Bu ekranın listesi ana ekranınkiyle değiştirilsin mi?')) run(api('POST', `/api/screens/${id}/copy`, { from: 'main' }), 'Liste kopyalandı'); };
        c.querySelector('.ms-del').onclick = () => { if (confirm('Bu ekran silinsin mi? Çalma listesi de silinir.')) run(api('DELETE', '/api/screens/' + id), 'Ekran silindi'); };
      }
    });
  }
  $('#ms-add').onclick = () => run(api('POST', '/api/screens', {}).then((r) => { setTimeout(() => selectScreen(r.id), 300); }), 'Ekran eklendi');
  api('GET', '/api/monitors').then((m) => { window.__mons = m.monitors || []; }).catch(() => {});

  // ------------------------------------------------------------ sekmeler
  const TABS = ['yayin', 'yemek', 'sunum', 'takvim', 'logo', 'ticker', 'bilgi', 'ekranlar', 'ekran', 'acil', 'sistem'];
  function showTab(t) {
    if (!TABS.includes(t)) t = 'yayin';
    $$('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
    $$('.tab').forEach((x) => x.classList.toggle('on', x.id === 'tab-' + t));
    history.replaceState(null, '', '#' + t);
    PV.tab = t;
    syncFrames();
    if (t === 'sistem') loadSystem();
    if (t === 'ekranlar') { cardSig = ''; if (RAW) renderScreens(); }
    if (t === 'yemek') setTimeout(() => window.mnPreviewRefresh && window.mnPreviewRefresh(), 30);
    if (t === 'sunum') window.slLoadCaps && window.slLoadCaps();
  }
  $$('#tabs button').forEach((b) => { b.onclick = () => showTab(b.dataset.tab); });
  showTab(location.hash.slice(1));

  // ------------------------------------------------------------ WebSocket
  function setBadge(el, text, cls) { el.textContent = text; el.className = 'badge ' + (cls || ''); }
  function connect() {
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?role=panel`);
    ws.onopen = () => setBadge($('#conn'), 'Sunucu: Bağlı', 'ok');
    ws.onclose = () => { setBadge($('#conn'), 'Sunucu: Bağlantı yok', 'bad'); setTimeout(connect, 2000); };
    ws.onerror = () => { try { ws.close(); } catch (e) { /* yok say */ } };
    ws.onmessage = (e) => {
      let m; try { m = JSON.parse(e.data); } catch (x) { return; }
      if (m.type === 'state') { RAW = m.state; S = viewOf(RAW); renderScreens(); renderAll(); }
      else if (m.type === 'status') { STRAW = m.status; ST = statusOf(STRAW); renderScreens(); renderStatus(); }
    };
  }

  function renderAll() {
    renderPlaylist(); renderLibrary(); renderLogo(); renderTicker(); renderEmergency(); renderVolume(); renderSettings(); renderDisplay(); renderSchedules(); renderMenuTab(); renderSlides(); renderInfoTab(); renderStatus();
  }

  const kindIcon = (k) => (k === 'video' ? '🎬' : k === 'menu' ? '📋' : k === 'info' ? '🌤' : '🖼');
  const kindName = (k) => (k === 'video' ? 'Video' : k === 'menu' ? 'Yemek listesi' : k === 'info' ? 'Bilgi ekranı' : 'Görsel');
  const slideSecs = (k) => (k === 'menu' ? S.menu.slide_seconds : k === 'info' ? S.info.slide_seconds : S.player.default_image_duration);
  const isSpecial = (k) => k === 'menu' || k === 'info';
  const timedSecs = (m, p) => (p.duration || slideSecs(m.kind));


  // ------------------------------------------------------------ bilgi kutusu
  const IB_CUR = ['USD', 'EUR', 'GBP', 'CHF', 'SAR', 'JPY'];
  const IB_NAMES = { weather: 'Hava durumu', fx: 'Döviz', gold: 'Altın', crypto: 'Kripto', prayer: 'Namaz vakitleri' };
  function saveInfo(patch, ok) { return run(api('PUT', '/api/info', patch), ok); }
  function renderInfoTab() {
    const I = S.info; if (!I) return;
    $('#ib-en').checked = !!I.enabled;
    $$('#ib-pos button').forEach((b) => b.classList.toggle('on', b.dataset.pos === I.position));
    if (!isEditing($('#tab-bilgi'))) {
      $('#ib-size').value = I.size; $('#ib-op').value = I.opacity; $('#ib-theme').value = I.theme;
      $('#ib-rot').value = I.rotate_seconds; $('#ib-ref').value = I.refresh_minutes;
    }
    $('#ib-size-v').textContent = `(%${Math.round($('#ib-size').value * 100)})`;
    $('#ib-op-v').textContent = `(%${Math.round($('#ib-op').value * 100)})`;
    $('#ib-city').textContent = I.city.name;
    if (!isEditing($('#tab-bilgi'))) { $('#ib-slide').value = I.slide_seconds; $('#ib-fdays').value = String(I.forecast_days || 3); }
    const inList = S.playlist.some((p) => p.media_id === 'info');
    $('#ib-pl-add').style.display = inList ? 'none' : ''; $('#ib-pl-rm').style.display = inList ? '' : 'none';
    $('#ib-pl-note').textContent = inList ? 'Çalma listesinde: sırası geldiğinde tam ekran yayınlanır.' : 'Çalma listesinde değil.';
    $$('#ib-cards input').forEach((c) => { c.checked = !!I.cards[c.dataset.card]; });
    const cur = $('#ib-cur');
    if (!cur.children.length) cur.innerHTML = IB_CUR.map((c) => `<label><input type="checkbox" value="${c}"> ${c}</label>`).join('');
    $$('#ib-cur input').forEach((c) => { c.checked = I.currencies.includes(c.value); });
    const D = S.info_data || {}, E = D.errors || {};
    const when = (x) => (x ? new Date(x * 1000).toLocaleString('tr-TR') : '—');
    const rows = [['Son güncelleme', when(D.updated)]];
    Object.keys(IB_NAMES).forEach((k) => {
      if (!I.cards[k]) return;
      const err = E[k === 'gold' || k === 'fx' ? (E.fx ? 'fx' : k) : k];
      rows.push([IB_NAMES[k], err ? `Hata: ${err}` : (D[k] ? 'Tamam' : 'Veri bekleniyor')]);
    });
    $('#ib-status').innerHTML = rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('');
  }
  $('#ib-fdays').onchange = (e) => saveInfo({ forecast_days: +e.target.value }, 'Kaydedildi');
  $('#ib-slide').onchange = (e) => saveInfo({ slide_seconds: Math.min(600, Math.max(3, +e.target.value || 20)) }, 'Kaydedildi');
  $('#ib-pl-add').onclick = () => { savePlaylist([...S.playlist, { uid: rid(), media_id: 'info', duration: null }]); toast('Bilgi ekranı çalma listesine eklendi'); };
  $('#ib-pl-rm').onclick = () => { savePlaylist(S.playlist.filter((p) => p.media_id !== 'info')); toast('Bilgi ekranı çalma listesinden çıkarıldı'); };
  $('#ib-now').onclick = () => {
    let item = S.playlist.find((p) => p.media_id === 'info');
    const go = (uid) => run(api('POST', '/api/control', { cmd: 'goto', uid }), 'Ekranda gösteriliyor');
    if (item) { go(item.uid); return; }
    item = { uid: rid(), media_id: 'info', duration: null };
    savePlaylist([...S.playlist, item]); setTimeout(() => go(item.uid), 600);
  };
  $('#ib-en').onchange = (e) => saveInfo({ enabled: e.target.checked }, 'Kaydedildi');
  $$('#ib-pos button').forEach((b) => { b.onclick = () => saveInfo({ position: b.dataset.pos }); });
  $('#ib-size').oninput = (e) => { $('#ib-size-v').textContent = `(%${Math.round(e.target.value * 100)})`; };
  $('#ib-size').onchange = (e) => saveInfo({ size: +e.target.value });
  $('#ib-op').oninput = (e) => { $('#ib-op-v').textContent = `(%${Math.round(e.target.value * 100)})`; };
  $('#ib-op').onchange = (e) => saveInfo({ opacity: +e.target.value });
  $('#ib-theme').onchange = (e) => saveInfo({ theme: e.target.value });
  $('#ib-rot').onchange = (e) => saveInfo({ rotate_seconds: Math.min(120, Math.max(3, +e.target.value || 8)) }, 'Kaydedildi');
  $('#ib-ref').onchange = (e) => saveInfo({ refresh_minutes: Math.min(240, Math.max(5, +e.target.value || 15)) }, 'Kaydedildi');
  $('#ib-cards').onchange = (e) => { if (e.target.dataset.card) saveInfo({ cards: { [e.target.dataset.card]: e.target.checked } }); };
  $('#ib-cur').onchange = () => saveInfo({ currencies: $$('#ib-cur input:checked').map((c) => c.value) });
  $('#ib-refresh').onclick = (e) => { e.target.disabled = true; run(api('POST', '/api/info/refresh'), 'Güncellendi').finally(() => { e.target.disabled = false; }); };
  async function ibFind() {
    const q = $('#ib-q').value.trim(); const box = $('#ib-results');
    if (q.length < 2) return;
    box.innerHTML = '<span class="muted small">Aranıyor…</span>';
    try {
      const d = await api('GET', '/api/info/geocode?q=' + encodeURIComponent(q));
      if (!d.results.length) { box.innerHTML = '<span class="muted small">Sonuç bulunamadı</span>'; return; }
      box.innerHTML = d.results.map((r, i) => `<button data-i="${i}">${esc(r.name)}${r.admin ? ', ' + esc(r.admin) : ''} — ${esc(r.country)}</button>`).join('');
      box.querySelectorAll('button').forEach((b) => {
        b.onclick = () => { const r = d.results[+b.dataset.i]; saveInfo({ city: { name: r.name, lat: r.lat, lon: r.lon, tz: r.tz || '' } }, 'Şehir seçildi').then(() => { box.innerHTML = ''; $('#ib-q').value = ''; }); };
      });
    } catch (e) { box.innerHTML = ''; toast(e.message, 'err'); }
  }
  $('#ib-find').onclick = ibFind;
  $('#ib-q').onkeydown = (e) => { if (e.key === 'Enter') ibFind(); };

  // ------------------------------------------------------------ küçük resim
  function thumbHtml(m) {
    if (m.kind === 'image' && m.status === 'ready') return `<img class="thumb" loading="lazy" src="/media/${enc(m.filename)}" alt="">`;
    if (m.thumb) return `<img class="thumb" loading="lazy" src="/thumbs/${enc(m.thumb)}" alt="">`;
    return `<div class="thumb">${kindIcon(m.kind)}</div>`;
  }
  function statusTag(m) {
    if (m.status === 'processing') return `<span class="tag proc">İşleniyor${m.progress != null ? ' %' + Math.round(m.progress) : '…'}</span>`;
    if (m.status === 'error') return '<span class="tag errt">Hata</span>';
    return '';
  }

  // ------------------------------------------------------------ şu an yayında
  function renderStatus() {
    if (!S) return;
    const st = ST || {};
    if (!st.player_online) setBadge($('#pstat'), 'Oynatıcı: Çevrimdışı', 'bad');
    else if (!st.main_online) setBadge($('#pstat'), 'Oynatıcı: Yalnız önizleme bağlı', 'mid');
    else setBadge($('#pstat'), 'Oynatıcı: Çevrimiçi', 'ok');

    const s = st.player && st.player.status;
    const thumb = $('#now-thumb');
    if (!s || s.idle || !s.uid) {
      $('#now-name').textContent = '—';
      $('#now-meta').textContent = !st.player_online ? 'Oynatıcı bağlı değil. Yayın PC\'sinin açık olduğundan emin olun.' : 'Oynatıcı boşta (çalma listesi boş veya oynatılabilir içerik yok).';
      $('#now-bar').style.width = '0';
      $('#now-time').textContent = '';
      thumb.style.backgroundImage = ''; thumb.textContent = '⏹';
    } else {
      const m = S.media[s.media_id];
      $('#now-name').textContent = s.name || '?';
      const st2 = s.emergency ? '⚠ ACİL DUYURU YAYINDA (yayın bekletiliyor)' : s.paused ? '⏸ Duraklatıldı' : '▶ Oynatılıyor';
      const where = s.run ? `📅 Takvimli yayın "${s.run.name}" · ${s.index + 1} / ${s.count}` : `${s.index + 1} / ${s.count}`;
      $('#now-meta').textContent = `${where} · ${kindName(s.kind)} · ${st2}` + (s.forced_mute ? ' · 🔇 tarayıcı sesi engelledi' : '')
        + (s.run_pending ? ` · 📅 "${s.run_pending}" bu video bitince başlayacak` : '');
      const pct = s.duration ? Math.min(100, (s.position / s.duration) * 100) : 0;
      $('#now-bar').style.width = pct + '%';
      $('#now-time').textContent = `${fmtDur(s.position)} / ${fmtDur(s.duration)}`;
      if (m && (m.thumb || m.kind === 'image')) {
        thumb.style.backgroundImage = `url("${m.thumb ? '/thumbs/' + enc(m.thumb) : '/media/' + enc(m.filename)}")`;
        thumb.textContent = '';
      } else { thumb.style.backgroundImage = ''; thumb.textContent = kindIcon(s.kind); }
    }
    $('#btn-toggle').textContent = s && s.paused ? '▶ Oynat' : '⏸ Duraklat';
    $$('#playlist li').forEach((li) => li.classList.toggle('current', !!s && li.dataset.uid === s.uid));
    if ($('#tab-sistem').classList.contains('on')) renderPlayerInfo();
    if (st.server_time) serverOffset = st.server_time * 1000 - Date.now();
    renderDisplayInfo();
    renderRunCard();
  }

  $$('[data-cmd]').forEach((b) => {
    b.onclick = () => run(api('POST', '/api/control', { cmd: b.dataset.cmd }),
      b.dataset.cmd === 'reload' ? 'Oynatıcı yenileniyor' : b.dataset.cmd === 'identify' ? 'Adres ekranda gösteriliyor' : null);
  });
  $('#btn-toggle').onclick = () => run(api('POST', '/api/control', { cmd: 'toggle' }));

  // ------------------------------------------------------------ ses
  const vol = $('#vol');
  const sendVol = debounce(() => run(api('PUT', '/api/player', { volume: vol.value / 100 })), 150);
  vol.oninput = () => { $('#vol-val').textContent = vol.value + '%'; sendVol(); };
  $('#btn-mute').onclick = () => run(api('PUT', '/api/player', { muted: !S.player.muted }));
  function renderVolume() {
    if (document.activeElement !== vol) {
      vol.value = Math.round((S.player.volume ?? 0.8) * 100);
      $('#vol-val').textContent = vol.value + '%';
    }
    $('#btn-mute').textContent = S.player.muted ? '🔇' : '🔊';
  }

  // ------------------------------------------------------------ çalma listesi
  let dragging = null;
  function renderPlaylist() {
    const ol = $('#playlist');
    if (dragging || isEditing(ol)) return;
    const curUid = ST?.player?.status?.uid;
    let total = 0;
    ol.innerHTML = S.playlist.map((p, i) => {
      const m = S.media[p.media_id];
      if (!m) return '';
      const d = m.kind === 'video' ? (m.duration || 0) : timedSecs(m, p);
      total += d;
      const meta = m.kind === 'video'
        ? `🎬 Video · ${fmtDur(m.duration)}`
        : `${kindIcon(m.kind)} ${kindName(m.kind)} · <input type="number" class="dur" min="1" max="86400" value="${p.duration ?? ''}" placeholder="${slideSecs(m.kind)}" title="Ekranda kalma süresi (sn); boş = varsayılan"> sn`;
      return `<li draggable="true" data-uid="${esc(p.uid)}" class="${p.uid === curUid ? 'current' : ''}">
        <span class="handle" title="Sürükleyerek taşı">⋮⋮</span><span class="idx">${i + 1}</span>${thumbHtml(m)}
        <div class="grow"><div class="name" title="${esc(m.original_name)}">${esc(m.original_name)}</div>
          <div class="small muted">${meta} ${statusTag(m)}</div></div>
        <div class="acts">
          <button class="btn xs" data-act="goto" title="Şimdi oynat">▶</button>
          <button class="btn xs" data-act="up" title="Yukarı" ${i === 0 ? 'disabled' : ''}>▲</button>
          <button class="btn xs" data-act="down" title="Aşağı" ${i === S.playlist.length - 1 ? 'disabled' : ''}>▼</button>
          <button class="btn xs danger-o" data-act="remove" title="Listeden çıkar">✕</button>
        </div></li>`;
    }).join('');
    $('#pl-empty').style.display = S.playlist.length ? 'none' : 'block';
    $('#pl-sum').textContent = S.playlist.length ? `${S.playlist.length} öğe · tur süresi ≈ ${fmtDur(total)}` : '';
  }

  function savePlaylist(list) {
    S.playlist = list;
    renderPlaylist(); renderLibrary();
    run(api('PUT', '/api/playlist', list.map((p) => ({ uid: p.uid, media_id: p.media_id, duration: p.duration ?? null }))));
  }

  const ol = $('#playlist');
  ol.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-act]'); if (!b) return;
    const uid = b.closest('li').dataset.uid;
    const list = S.playlist.slice();
    const i = list.findIndex((p) => p.uid === uid);
    if (i < 0) return;
    switch (b.dataset.act) {
      case 'goto': run(api('POST', '/api/control', { cmd: 'goto', uid })); return;
      case 'up': if (i > 0) [list[i - 1], list[i]] = [list[i], list[i - 1]]; break;
      case 'down': if (i < list.length - 1) [list[i + 1], list[i]] = [list[i], list[i + 1]]; break;
      case 'remove': list.splice(i, 1); break;
      default: return;
    }
    savePlaylist(list);
  });
  ol.addEventListener('change', (e) => {
    if (!e.target.classList.contains('dur')) return;
    const uid = e.target.closest('li').dataset.uid;
    const v = parseFloat(e.target.value);
    const list = S.playlist.map((p) => (p.uid === uid ? { ...p, duration: isFinite(v) && v > 0 ? v : null } : p));
    e.target.blur();
    savePlaylist(list);
  });
  ol.addEventListener('dragstart', (e) => {
    const li = e.target.closest('li'); if (!li) return;
    dragging = li; li.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', li.dataset.uid);
  });
  ol.addEventListener('dragover', (e) => {
    if (!dragging) return;
    e.preventDefault();
    const li = e.target.closest('li');
    if (!li || li === dragging) return;
    const r = li.getBoundingClientRect();
    ol.insertBefore(dragging, e.clientY > r.top + r.height / 2 ? li.nextSibling : li);
  });
  ol.addEventListener('drop', (e) => e.preventDefault());
  ol.addEventListener('dragend', () => {
    if (!dragging) return;
    dragging.classList.remove('dragging');
    dragging = null;
    const map = new Map(S.playlist.map((p) => [p.uid, p]));
    const order = $$('#playlist li').map((li) => map.get(li.dataset.uid)).filter(Boolean);
    if (order.map((p) => p.uid).join() !== S.playlist.map((p) => p.uid).join()) savePlaylist(order);
    else renderPlaylist();
  });

  // ------------------------------------------------------------ kütüphane
  function renderLibrary() {
    const ul = $('#library');
    const q = $('#lib-filter').value.trim().toLocaleLowerCase('tr');
    const all = Object.values(S.media).sort((a, b) => b.created - a.created);
    const counts = {};
    S.playlist.forEach((p) => { counts[p.media_id] = (counts[p.media_id] || 0) + 1; });
    const list = all.filter((m) => !q || m.original_name.toLocaleLowerCase('tr').includes(q));
    ul.innerHTML = list.map((m) => {
      const meta = [m.kind === 'video' ? '🎬 ' + fmtDur(m.duration) : kindIcon(m.kind) + ' ' + kindName(m.kind), ...(isSpecial(m.kind) ? [] : [fmtSize(m.size)])];
      if (m.width) meta.push(`${m.width}×${m.height}`);
      const ready = m.status === 'ready';
      return `<li data-id="${esc(m.id)}">${thumbHtml(m)}
        <div class="grow"><div class="name" title="${esc(m.original_name)}">${esc(m.original_name)}</div>
          <div class="small muted">${meta.join(' · ')} ${statusTag(m)} ${counts[m.id] ? `<span class="tag">listede${counts[m.id] > 1 ? ' ×' + counts[m.id] : ''}</span>` : ''}</div>
          ${m.warning ? `<div class="small warn">${esc(m.warning)}</div>` : ''}
          ${m.status === 'error' && m.error ? `<div class="small err">${esc(m.error)}</div>` : ''}</div>
        <div class="acts">
          <button class="btn xs primary" data-act="add" ${ready ? '' : 'disabled'}>+ Listeye</button>
          <button class="btn xs" data-act="preview" title="Önizle" ${ready ? '' : 'disabled'}>👁</button>
          ${isSpecial(m.kind) ? '' : '<button class="btn xs danger-o" data-act="delete" title="Kalıcı olarak sil">🗑</button>'}
        </div></li>`;
    }).join('') || `<li class="empty">${all.length ? 'Aramaya uyan dosya yok.' : 'Henüz dosya yüklenmedi.'}</li>`;
    const total = all.reduce((a, m) => a + (m.size || 0), 0);
    $('#lib-sum').textContent = `${all.length} dosya · ${fmtSize(total)}`;
  }
  $('#lib-filter').oninput = () => S && renderLibrary();
  $('#library').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-act]'); if (!b) return;
    const m = S.media[b.closest('li').dataset.id]; if (!m) return;
    if (b.dataset.act === 'add') {
      savePlaylist([...S.playlist, { uid: rid(), media_id: m.id, duration: null }]);
      toast('Listeye eklendi: ' + m.original_name);
    } else if (b.dataset.act === 'preview') {
      if (m.kind === 'menu') showTab('yemek'); else if (m.kind === 'info') showTab('bilgi'); else openPreview(m);
    } else if (b.dataset.act === 'delete') {
      const n = S.playlist.filter((p) => p.media_id === m.id).length;
      if (!confirm(`"${m.original_name}" kalıcı olarak silinsin mi?${n ? `\n\nÇalma listesinden de çıkarılacak (${n} kez).` : ''}`)) return;
      run(api('DELETE', '/api/media/' + enc(m.id)), 'Silindi');
    }
  });

  function openPreview(m) {
    $('#modal-title').textContent = m.original_name;
    const url = '/media/' + enc(m.filename);
    $('#modal-body').innerHTML = m.kind === 'video' ? `<video src="${url}" controls autoplay></video>` : `<img src="${url}" alt="">`;
    $('#modal').classList.add('open');
  }
  function closeModal() { $('#modal').classList.remove('open'); $('#modal-body').innerHTML = ''; }
  $('#modal-close').onclick = closeModal;
  $('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });

  // ------------------------------------------------------------ yükleme
  const drop = $('#drop'), fileIn = $('#file');
  fileIn.onchange = () => { uploadFiles([...fileIn.files]); fileIn.value = ''; };
  ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, () => drop.classList.remove('over')));
  drop.addEventListener('drop', (e) => { e.preventDefault(); uploadFiles([...e.dataTransfer.files]); });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => e.preventDefault());

  let upQueue = Promise.resolve();
  function uploadFiles(files) {
    files.forEach((f) => {
      const row = document.createElement('div');
      row.className = 'up';
      row.innerHTML = `<div><span class="nm"></span> <span class="muted pc">sırada…</span></div><div class="bar"><div></div></div>`;
      row.querySelector('.nm').textContent = `${f.name} (${fmtSize(f.size)})`;
      $('#uploads').appendChild(row);
      upQueue = upQueue.then(() => uploadOne(f, row));
    });
  }
  function uploadOne(f, row) {
    return new Promise((resolve) => {
      const xhr = new XMLHttpRequest();
      const fd = new FormData();
      fd.append('files', f, f.name);
      const pc = row.querySelector('.pc'), bar = row.querySelector('.bar div');
      const finish = (ok, msg) => {
        row.classList.add(ok ? 'done' : 'fail');
        pc.textContent = msg;
        bar.style.width = '100%';
        setTimeout(() => row.remove(), ok ? 4000 : 12000);
        resolve();
      };
      xhr.upload.onprogress = (e) => {
        if (!e.lengthComputable) return;
        const p = (e.loaded / e.total) * 100;
        bar.style.width = p + '%';
        pc.textContent = p >= 100 ? 'sunucuda kaydediliyor…' : `%${p.toFixed(0)}`;
      };
      xhr.onload = () => {
        let j = {}; try { j = JSON.parse(xhr.responseText); } catch (e) { /* yok say */ }
        if (xhr.status >= 300) return finish(false, 'Hata: ' + (j.detail || xhr.status));
        if (j.rejected && j.rejected.length) return finish(false, 'Reddedildi: ' + j.rejected[0].reason);
        finish(true, 'Yüklendi ✓ (işleniyor)');
      };
      xhr.onerror = () => finish(false, 'Ağ hatası');
      xhr.open('POST', '/api/media/upload');
      xhr.send(fd);
    });
  }

  // ------------------------------------------------------------ logo
  const logoEls = { en: $('#logo-en'), size: $('#logo-size'), op: $('#logo-op'), m: $('#logo-m') };
  const sendLogo = debounce((data) => run(api('PUT', '/api/logo', data)), 120);
  function renderLogo() {
    const L = S.logo;
    const prev = $('#logo-prev');
    const src = L.file ? '/logo/' + enc(L.file) : '';
    if (src) { if (!prev.querySelector('img') || prev.querySelector('img').getAttribute('src') !== src) prev.innerHTML = `<img src="${src}" alt="">`; }
    else prev.innerHTML = '<span class="muted">Logo yüklenmedi</span>';
    $('#logo-del').disabled = !L.file;
    logoEls.en.checked = !!L.enabled;
    if (!isEditing($('#tab-logo'))) {
      logoEls.size.value = L.size; logoEls.op.value = L.opacity; logoEls.m.value = L.margin;
    }
    $$('#logo-pos button').forEach((b) => b.classList.toggle('on', b.dataset.pos === L.position));
    updateLogoMock();
  }
  function updateLogoMock() {
    const L = S.logo;
    $('#logo-size-v').textContent = `(ekran genişliğinin %${logoEls.size.value}'i)`;
    $('#logo-op-v').textContent = `(%${Math.round(logoEls.op.value * 100)})`;
    $('#logo-m-v').textContent = `(%${logoEls.m.value})`;
    const img = $('#logo-mock img');
    if (!L.file || !logoEls.en.checked) { img.style.display = 'none'; return; }
    img.src = '/logo/' + enc(L.file);
    img.style.display = 'block';
    img.style.width = logoEls.size.value + '%';
    img.style.opacity = logoEls.op.value;
    const m = logoEls.m.value + '%';
    const mv = (logoEls.m.value * 16 / 9) + '%';  // dikey boşluk genişliğe göre
    img.style.top = img.style.bottom = img.style.left = img.style.right = 'auto';
    const pos = L.position || 'top-right';
    if (pos.startsWith('top')) img.style.top = mv; else img.style.bottom = mv;
    if (pos.endsWith('left')) img.style.left = m; else img.style.right = m;
  }
  logoEls.en.onchange = () => run(api('PUT', '/api/logo', { enabled: logoEls.en.checked }));
  [['size', 'size'], ['op', 'opacity'], ['m', 'margin']].forEach(([k, field]) => {
    logoEls[k].oninput = () => {
      S.logo[field] = parseFloat(logoEls[k].value);
      updateLogoMock();
      sendLogo({ [field]: S.logo[field] });
    };
  });
  $$('#logo-pos button').forEach((b) => {
    b.onclick = () => { S.logo.position = b.dataset.pos; renderLogo(); run(api('PUT', '/api/logo', { position: b.dataset.pos })); };
  });
  $('#logo-file').onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    const fd = new FormData(); fd.append('file', f, f.name);
    try {
      const r = await fetch('/api/logo/upload', { method: 'POST', body: fd });
      if (!r.ok) throw new Error((await r.json()).detail || r.status);
      toast('Logo yüklendi');
    } catch (err) { toast('Logo yüklenemedi: ' + err.message, 'err'); }
  };
  $('#logo-del').onclick = () => { if (confirm('Logo silinsin mi?')) run(api('DELETE', '/api/logo'), 'Logo silindi'); };

  // ------------------------------------------------------------ kayan yazı
  // Ayar formu bu şemadan üretilir; yeni ayar eklemek için yalnızca buraya satır eklemek yeterli.
  const isScroll = (t) => t.mode !== 'static';
  const hasBand = (t) => t.band_style !== 'none';
  const TK_GROUPS = [
    ['Gösterim', [
      { k: 'mode', t: 'select', l: 'Tür', o: [['scroll', 'Kayan yazı'], ['static', 'Sabit altyazı (sırayla)']] },
      { k: 'stack', t: 'select', l: 'Yazı 2 nerede dursun?', o: [['away', 'Yazı 1\'in üstünde (kenardan uzakta)'], ['edge', 'Kenarda, Yazı 1 onun üstünde']], show: () => TKW === 'ticker2' },
      { k: 'position', t: 'select', l: 'Konum', o: [['bottom', 'Alt'], ['top', 'Üst']] },
      { k: 'offset', t: 'range', l: 'Kenardan uzaklık', min: 0, max: 40, step: 0.5, u: '% ekran' },
      { k: 'direction', t: 'select', l: 'Akış yönü', o: [['left', 'Sağdan sola ←'], ['right', 'Soldan sağa →']], show: isScroll },
      { k: 'speed', t: 'range', l: 'Hız', min: 20, max: 600, step: 5, u: ' px/sn', show: isScroll },
      { k: 'seamless', t: 'check', l: 'Boşluksuz sürekli akış', show: isScroll },
      { k: 'separator', t: 'sep', l: 'Mesaj ayracı', show: isScroll, full: true },
      { k: 'static_seconds', t: 'number', l: 'Mesaj başına süre (sn)', min: 1, max: 600, show: (t) => !isScroll(t) },
      { k: 'static_effect', t: 'select', l: 'Geçiş efekti', o: [['fade', 'Solarak'], ['slide', 'Aşağıdan kayarak'], ['none', 'Efektsiz']], show: (t) => !isScroll(t) },
      { k: 'align', t: 'select', l: 'Hizalama', o: [['center', 'Ortala'], ['left', 'Sola'], ['right', 'Sağa']], show: (t) => !isScroll(t) },
    ]],
    ['Yazı', [
      { k: 'font_family', t: 'select', l: 'Yazı tipi', o: [['sans', 'Sade (Sans)'], ['serif', 'Tırnaklı (Serif)'], ['condensed', 'Dar (Condensed)'], ['rounded', 'Yuvarlak'], ['display', 'Afiş (Impact)'], ['mono', 'Eş aralıklı (Mono)']] },
      { k: 'font_weight', t: 'select', l: 'Kalınlık', o: [['400', 'Normal'], ['600', 'Yarı kalın'], ['800', 'Kalın'], ['900', 'Çok kalın']], num: true },
      { k: 'font_size', t: 'range', l: 'Boyut', min: 2, max: 14, step: 0.25, u: '% yükseklik', full: true },
      { k: 'letter_spacing', t: 'range', l: 'Harf aralığı', min: 0, max: 0.3, step: 0.01, u: ' em' },
      { k: 'color', t: 'color', l: 'Yazı rengi' },
      { k: 'italic', t: 'check', l: 'İtalik' },
      { k: 'uppercase', t: 'check', l: 'TÜMÜ BÜYÜK HARF' },
      { k: 'outline_width', t: 'range', l: 'Kontur (dış çizgi)', min: 0, max: 6, step: 0.5, u: ' px' },
      { k: 'outline_color', t: 'color', l: 'Kontur rengi', show: (t) => t.outline_width > 0 },
      { k: 'shadow', t: 'check', l: 'Gölge' },
    ]],
    ['Bant', [
      { k: 'band_style', t: 'select', l: 'Arka plan', o: [['full', 'Tam genişlik bant'], ['box', 'Metne göre kutu (sabit modda)'], ['none', 'Arka plansız (yalnız yazı)']], full: true },
      { k: 'bg_color', t: 'color', l: 'Bant rengi', show: hasBand },
      { k: 'bg_opacity', t: 'range', l: 'Bant opaklığı', min: 0, max: 1, step: 0.05, pct: true, show: hasBand },
      { k: 'padding', t: 'range', l: 'Bant yüksekliği (iç boşluk)', min: 0, max: 1.5, step: 0.05, u: ' em' },
      { k: 'margin_x', t: 'range', l: 'Yan boşluk', min: 0, max: 20, step: 0.5, u: '% genişlik' },
      { k: 'radius', t: 'range', l: 'Köşe yuvarlaklığı', min: 0, max: 40, step: 1, u: ' px', show: hasBand },
      { k: 'border_width', t: 'range', l: 'Çerçeve / vurgu çizgisi', min: 0, max: 10, step: 1, u: ' px', show: hasBand },
      { k: 'border_color', t: 'color', l: 'Çizgi rengi', show: (t) => hasBand(t) && t.border_width > 0 },
    ]],
    ['Otomatik Saat ve Hava', [
      { k: 'auto_time', t: 'check', l: 'Saati mesaj olarak ekle ("Saat 14:30 · 20 Aralık Pazar")', full: true },
      { k: 'auto_weather', t: 'check', l: 'Hava durumunu mesaj olarak ekle (şehir: Bilgi Kutusu sekmesi)', full: true },
      { k: 'auto_every', t: 'number', l: 'Kaç dakikada bir görünsün? (0 = sürekli)', min: 0, max: 240, show: (t) => t.auto_time || t.auto_weather },
      { k: 'auto_for', t: 'number', l: 'Her seferinde kaç saniye görünsün?', min: 5, max: 600, show: (t) => (t.auto_time || t.auto_weather) && t.auto_every > 0 },
    ]],
    ['Etiket ve Saat', [
      { k: 'label_enabled', t: 'check', l: 'Solda sabit etiket göster' },
      { k: 'label_text', t: 'text', l: 'Etiket metni', max: 40, show: (t) => t.label_enabled },
      { k: 'clock_enabled', t: 'check', l: 'Sağda saat göster' },
      { k: 'clock_where', t: 'select', l: 'Saat nerede görünsün?', o: [['fixed', 'Sağda sabit (her zaman)'], ['popup', 'Yalnız açılır kutuda (belli aralıklarla)']], show: (t) => t.clock_enabled, full: true },
      { k: 'clock_seconds', t: 'check', l: 'Saniyeyi göster', show: (t) => t.clock_enabled && t.clock_where !== 'popup' },
      { k: 'popup_enabled', t: 'check', l: 'Açılır küçük kutu göster (saat / hava durumu)', full: true },
      { k: 'popup_content', t: 'select', l: 'Kutuda ne gösterilsin?', o: [['both', 'Saat ve hava sırayla'], ['time', 'Yalnız saat ve tarih'], ['weather', 'Yalnız hava durumu']], show: (t) => t.popup_enabled },
      { k: 'popup_side', t: 'select', l: 'Hangi tarafta açılsın?', o: [['right', 'Sağ (saatin üstü)'], ['left', 'Sol (etiketin üstü)']], show: (t) => t.popup_enabled || (t.clock_enabled && t.clock_where === 'popup') },
      { k: 'popup_every', t: 'number', l: 'Kaç dakikada bir açılsın?', min: 1, max: 240, show: (t) => (t.popup_enabled || (t.clock_enabled && t.clock_where === 'popup')) },
      { k: 'popup_for', t: 'number', l: 'Kaç saniye açık kalsın?', min: 3, max: 120, show: (t) => (t.popup_enabled || (t.clock_enabled && t.clock_where === 'popup')) },
      { k: 'label_bg', t: 'color', l: 'Etiket / saat / kutu zemini', show: (t) => t.label_enabled || t.clock_enabled || t.popup_enabled },
      { k: 'label_color', t: 'color', l: 'Etiket / saat / kutu yazısı', show: (t) => t.label_enabled || t.clock_enabled || t.popup_enabled },
    ]],
  ];
  const TK_FIELDS = TK_GROUPS.flatMap((g) => g[1]);
  const SEPS = ['   •   ', '   ◆   ', '   ★   ', '   |   ', '   —   ', '   ●   ', '   ▶   ', '      '];

  const TK_THEMES = [
    { n: 'Haber bandı', d: 'Kırmızı etiket, saat', s: { mode: 'scroll', band_style: 'full', bg_color: '#101010', bg_opacity: 0.9, color: '#ffffff', font_family: 'condensed', font_weight: 800, uppercase: true, italic: false, letter_spacing: 0.02, outline_width: 0, shadow: false, padding: 0.35, margin_x: 0, radius: 0, offset: 0, border_width: 4, border_color: '#d10000', label_enabled: true, label_text: 'SON DAKİKA', label_bg: '#d10000', label_color: '#ffffff', clock_enabled: true, clock_seconds: false } },
    { n: 'Kurumsal mavi', d: 'Beyaz etiket', s: { mode: 'scroll', band_style: 'full', bg_color: '#0b3d91', bg_opacity: 0.92, color: '#ffffff', font_family: 'sans', font_weight: 600, uppercase: false, italic: false, letter_spacing: 0, outline_width: 0, shadow: false, padding: 0.4, margin_x: 0, radius: 0, offset: 0, border_width: 0, label_enabled: true, label_text: 'DUYURU', label_bg: '#ffffff', label_color: '#0b3d91', clock_enabled: true, clock_seconds: false } },
    { n: 'Sinema altyazısı', d: 'Ortada, kutulu', s: { mode: 'static', band_style: 'box', bg_color: '#000000', bg_opacity: 0.55, color: '#ffffff', font_family: 'sans', font_weight: 600, uppercase: false, italic: false, letter_spacing: 0, outline_width: 0, shadow: true, padding: 0.25, margin_x: 5, radius: 8, offset: 7, border_width: 0, align: 'center', static_effect: 'fade', static_seconds: 6, label_enabled: false, clock_enabled: false } },
    { n: 'Konturlu yazı', d: 'Arka plansız', s: { band_style: 'none', color: '#ffffff', font_family: 'sans', font_weight: 800, outline_width: 3, outline_color: '#000000', shadow: true, padding: 0.2, offset: 3, margin_x: 0, label_enabled: false, clock_enabled: false } },
    { n: 'Sarı uyarı', d: 'Yüksek kontrast', s: { mode: 'scroll', band_style: 'full', bg_color: '#ffcc00', bg_opacity: 0.97, color: '#111111', font_family: 'sans', font_weight: 800, uppercase: true, italic: false, letter_spacing: 0.03, outline_width: 0, shadow: false, padding: 0.35, margin_x: 0, radius: 0, offset: 0, border_width: 0, label_enabled: true, label_text: 'UYARI', label_bg: '#111111', label_color: '#ffcc00', clock_enabled: false } },
    { n: 'Yüzen kapsül', d: 'Yuvarlak, kenardan ayrık', s: { mode: 'scroll', band_style: 'full', bg_color: '#111827', bg_opacity: 0.75, color: '#f9fafb', font_family: 'rounded', font_weight: 600, uppercase: false, italic: false, letter_spacing: 0, outline_width: 0, shadow: false, padding: 0.35, margin_x: 4, radius: 40, offset: 3, border_width: 2, border_color: '#60a5fa', label_enabled: true, label_text: 'BİLGİ', label_bg: '#2563eb', label_color: '#ffffff', clock_enabled: false } },
    { n: 'Zarif serif', d: 'Şeffaf koyu bant', s: { mode: 'static', band_style: 'full', bg_color: '#000000', bg_opacity: 0.45, color: '#f5e6c8', font_family: 'serif', font_weight: 400, uppercase: false, italic: true, letter_spacing: 0.02, outline_width: 0, shadow: true, padding: 0.4, margin_x: 0, radius: 0, offset: 0, border_width: 1, border_color: '#c9a45c', align: 'center', static_effect: 'slide', label_enabled: false, clock_enabled: false } },
    { n: 'Dijital saat', d: 'Mono, yeşil', s: { mode: 'scroll', band_style: 'full', bg_color: '#000000', bg_opacity: 0.85, color: '#39ff88', font_family: 'mono', font_weight: 600, uppercase: true, italic: false, letter_spacing: 0.05, outline_width: 0, shadow: false, padding: 0.3, margin_x: 0, radius: 0, offset: 0, border_width: 0, label_enabled: false, clock_enabled: true, clock_seconds: true, label_bg: '#0f3d22', label_color: '#39ff88' } },
  ];

  let TKW = 'ticker';   // düzenlenen yazı: 'ticker' (1) veya 'ticker2' (2)
  let tk = null;        // düzenleme taslağı (tek gerçek kaynak: kaydedilene kadar)
  let tkDirty = false;
  function setDirty(d) { tkDirty = d; $('#tk-dirty').textContent = d ? '● Kaydedilmemiş değişiklikler var — yayında henüz eski hâli görünüyor' : ''; }
  const postDraftNow = () => { if (tk) postTo(frameIn('pv-ticker'), { type: 'ticker-draft', which: TKW, ticker: { ...tk, enabled: true } }); };
  const postDraft = debounce(postDraftNow, 120);
  function changed() { setDirty(true); postDraft(); }

  function renderTicker(force) {
    $('#tk-en').checked = !!S[TKW].enabled;
    $('#tk-which-note').textContent = TKW === 'ticker2'
      ? 'Yazı 2, Yazı 1 de yayındaysa onunla aynı kenarda üst üste dizilir; tek başına yayınlanırsa kendi konumunda görünür.'
      : 'İsterseniz ikinci bir kayan yazıyı "Kayan yazı 2" sekmesinden açıp üst üste gösterebilirsiniz.';
    if (tkDirty && !force) return;
    tk = JSON.parse(JSON.stringify(S[TKW]));
    buildForm(); renderMsgs(); setDirty(false); postDraftNow();
  }

  // --- ayar formu
  function fieldHtml(f) {
    const id = 'tkf-' + f.k;
    const lab = `<label for="${id}">${f.l}${f.t === 'range' ? ` <span class="muted" id="${id}-v"></span>` : ''}</label>`;
    let inp;
    switch (f.t) {
      case 'select': inp = `<select id="${id}" class="input">${f.o.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select>`; break;
      case 'range': inp = `<input type="range" id="${id}" min="${f.min}" max="${f.max}" step="${f.step}">`; break;
      case 'color': inp = `<input type="color" id="${id}">`; break;
      case 'number': inp = `<input type="number" id="${id}" class="input" min="${f.min}" max="${f.max}">`; break;
      case 'text': inp = `<input id="${id}" class="input" maxlength="${f.max || 200}">`; break;
      case 'sep': inp = `<input id="${id}" class="input" maxlength="20"><div class="seps">${SEPS.map((v, i) => `<button type="button" class="btn xs" data-sep="${i}">${esc(v.trim() || 'boşluk')}</button>`).join('')}</div>`; break;
      case 'check': return `<label class="switch ${f.full ? 'full' : ''}" data-k="${f.k}"><input type="checkbox" id="${id}"><span class="sl"></span> ${f.l}</label>`;
      default: inp = '';
    }
    return `<div class="field ${f.full ? 'full' : ''}" data-k="${f.k}">${lab}${inp}</div>`;
  }
  function buildForm() {
    const form = $('#tk-form');
    if (!form.dataset.built) {
      form.innerHTML = TK_GROUPS.map(([g, fs]) => `<fieldset class="fgroup"><legend>${g}</legend><div class="fgrid">${fs.map(fieldHtml).join('')}</div></fieldset>`).join('');
      form.dataset.built = '1';
      form.addEventListener('input', onFormInput);
      form.addEventListener('change', onFormInput);
      form.addEventListener('click', (e) => {
        const b = e.target.closest('[data-sep]'); if (!b) return;
        tk.separator = SEPS[+b.dataset.sep]; $('#tkf-separator').value = tk.separator; changed();
      });
    }
    TK_FIELDS.forEach((f) => {
      const el = $('#tkf-' + f.k); const v = tk[f.k];
      if (f.t === 'check') el.checked = !!v; else el.value = v ?? '';
    });
    formMeta();
  }
  function onFormInput(e) {
    const id = e.target.id; if (!id || !id.startsWith('tkf-')) return;
    const f = TK_FIELDS.find((x) => 'tkf-' + x.k === id); if (!f) return;
    const el = e.target;
    let v;
    if (f.t === 'check') v = el.checked;
    else if (f.t === 'range' || f.t === 'number' || f.num) v = parseFloat(el.value);
    else v = el.value;
    if ((f.t === 'number' || f.t === 'range' || f.num) && !isFinite(v)) return;
    if (tk[f.k] === v) return;
    tk[f.k] = v;
    formMeta();
    changed();
  }
  function formMeta() {
    TK_FIELDS.forEach((f) => {
      const wrap = $(`#tk-form [data-k="${f.k}"]`);
      if (wrap) wrap.style.display = !f.show || f.show(tk) ? '' : 'none';
      if (f.t === 'range') {
        const v = tk[f.k];
        $('#tkf-' + f.k + '-v').textContent = '(' + (f.pct ? '%' + Math.round(v * 100) : v + (f.u || '')) + ')';
      }
    });
  }

  // --- temalar
  $('#tk-themes').innerHTML = TK_THEMES.map((th, i) => {
    const s = th.s, bg = s.band_style === 'none' ? 'transparent' : (s.bg_color || '#000');
    const sh = s.outline_width ? `text-shadow:0 0 2px ${s.outline_color},0 0 2px ${s.outline_color}` : '';
    return `<button class="theme" data-th="${i}"><div class="sw">${s.label_enabled ? `<b style="background:${s.label_bg};color:${s.label_color}">${esc(s.label_text)}</b>` : ''}<span style="flex:1;background:${bg};color:${s.color};height:100%;display:flex;align-items:center;${sh}">Örnek metin</span></div>${esc(th.n)}<br><small>${esc(th.d)}</small></button>`;
  }).join('');
  $('#tk-themes').addEventListener('click', (e) => {
    const b = e.target.closest('[data-th]'); if (!b || !tk) return;
    Object.assign(tk, TK_THEMES[+b.dataset.th].s);
    buildForm(); changed();
    toast('Tema uygulandı — kaydetmeyi unutmayın');
  });

  // --- mesajlar
  const fmtLocal = (str) => (str ? new Date(str).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' }) : '');
  function windowTag(m) {
    const now = Date.now();
    if (m.start && new Date(m.start).getTime() > now) return `<span class="tag proc">${fmtLocal(m.start)} tarihinde başlayacak</span>`;
    if (m.end && new Date(m.end).getTime() < now) return '<span class="tag errt">Süresi doldu</span>';
    if (m.start || m.end) return '<span class="tag">Zamanlı · şu an aktif</span>';
    return '';
  }
  function renderMsgs() {
    const box = $('#tk-msgs');
    if (!tk.messages.length) { box.innerHTML = '<div class="empty">Henüz mesaj yok. <b>+ Mesaj ekle</b> ile başlayın.</div>'; return; }
    box.innerHTML = tk.messages.map((m, i) => `<div class="msg ${m.enabled === false ? 'off' : ''}" data-i="${i}">
      <div class="msg-top">
        <input type="checkbox" data-f="enabled" ${m.enabled !== false ? 'checked' : ''} title="Yayında göster">
        <textarea class="input" rows="2" data-f="text" placeholder="Duyuru metni…">${esc(m.text)}</textarea>
        <div class="col"><button class="btn xs" data-a="up" ${i === 0 ? 'disabled' : ''} title="Yukarı">▲</button>
          <button class="btn xs" data-a="down" ${i === tk.messages.length - 1 ? 'disabled' : ''} title="Aşağı">▼</button>
          <button class="btn xs danger-o" data-a="del" title="Sil">✕</button></div>
      </div>
      <div class="msg-tools">
        <button class="btn xs" data-a="bold" title="Seçili metni kalın yap"><b>K</b></button>
        <label title="Seçili metni bu renge boya"><input type="color" data-f="pick" value="#ffcc00"><button class="btn xs" data-a="paint">🎨 Seçileni boya</button></label>
        <label><input type="checkbox" data-f="usecolor" ${m.color ? 'checked' : ''}> Mesaj rengi <input type="color" data-f="color" value="${esc(m.color || '#ffffff')}"></label>
        <label>Başlangıç <input type="datetime-local" data-f="start" value="${esc(m.start || '')}"></label>
        <label>Bitiş <input type="datetime-local" data-f="end" value="${esc(m.end || '')}"></label>
        ${windowTag(m)}
      </div></div>`).join('');
  }
  const msgBox = $('#tk-msgs');
  msgBox.addEventListener('input', (e) => {
    const row = e.target.closest('.msg'); if (!row) return;
    const m = tk.messages[+row.dataset.i], f = e.target.dataset.f;
    if (f === 'pick') return;
    if (f === 'text') m.text = e.target.value;
    else if (f === 'enabled') { m.enabled = e.target.checked; row.classList.toggle('off', !m.enabled); }
    else if (f === 'usecolor') m.color = e.target.checked ? row.querySelector('[data-f=color]').value : '';
    else if (f === 'color') { m.color = e.target.value; row.querySelector('[data-f=usecolor]').checked = true; }
    else if (f === 'start' || f === 'end') m[f] = e.target.value;
    else return;
    changed();
  });
  msgBox.addEventListener('change', (e) => {
    if (e.target.dataset.f === 'start' || e.target.dataset.f === 'end') renderMsgs();
  });
  function wrapSel(row, before, after) {
    const ta = row.querySelector('textarea'), m = tk.messages[+row.dataset.i];
    const a = ta.selectionStart, b = ta.selectionEnd;
    if (a === b) { toast('Önce mesajda biçimlendirilecek metni seçin', 'err'); return; }
    m.text = ta.value.slice(0, a) + before + ta.value.slice(a, b) + after + ta.value.slice(b);
    ta.value = m.text;
    ta.focus(); ta.setSelectionRange(a + before.length, b + before.length);
    changed();
  }
  msgBox.addEventListener('mousedown', (e) => { if (e.target.closest('[data-a=bold],[data-a=paint]')) e.preventDefault(); }); // seçim kaybolmasın
  msgBox.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-a]'); if (!b) return;
    const row = b.closest('.msg'), i = +row.dataset.i, L = tk.messages;
    switch (b.dataset.a) {
      case 'bold': wrapSel(row, '**', '**'); return;
      case 'paint': wrapSel(row, `[${row.querySelector('[data-f=pick]').value}]`, '[/]'); return;
      case 'del': L.splice(i, 1); break;
      case 'up': if (i > 0) [L[i - 1], L[i]] = [L[i], L[i - 1]]; break;
      case 'down': if (i < L.length - 1) [L[i + 1], L[i]] = [L[i], L[i + 1]]; break;
      default: return;
    }
    renderMsgs(); changed();
  });
  $('#tk-add').onclick = () => {
    tk.messages.push({ id: rid(), text: '', enabled: true, color: '', start: '', end: '' });
    renderMsgs(); changed();
    const tas = $$('#tk-msgs textarea'); tas[tas.length - 1].focus();
  };

  async function saveTicker(msg) {
    try {
      await api('PUT', '/api/' + TKW, { ...tk, enabled: $('#tk-en').checked });
      setDirty(false); toast(msg);
    } catch (e) { toast(e.message, 'err'); }
  }
  $('#tk-which').addEventListener('click', (e) => {
    const b = e.target.closest('[data-w]'); if (!b || b.dataset.w === TKW) return;
    if (tkDirty && !confirm('Kaydedilmemiş değişiklikler var, atılsın mı?')) return;
    TKW = b.dataset.w;
    $$('#tk-which button').forEach((x) => x.classList.toggle('on', x.dataset.w === TKW));
    renderTicker(true);
  });
  $('#tk-save').onclick = () => saveTicker(TKW === 'ticker2' ? 'Kayan yazı 2 yayına gönderildi' : 'Kayan yazı yayına gönderildi');
  $('#tk-revert').onclick = () => renderTicker(true);
  $('#tk-en').onchange = () => saveTicker($('#tk-en').checked ? 'Kayan yazı açıldı' : 'Kayan yazı kapatıldı');

  // ------------------------------------------------------------ ekran ayarları
  const DS_KEYS = ['margin_top', 'margin_bottom', 'margin_left', 'margin_right'];
  let dsPending = {};
  const dsFlush = debounce(() => { const d = dsPending; dsPending = {}; run(api('PUT', '/api/display', d)); }, 150);
  function dsSend(upd) { Object.assign(S.display, upd); Object.assign(dsPending, upd); dsLabels(); dsFlush(); }
  function dsLabels() { DS_KEYS.forEach((k) => { $('#ds-' + k + '-v').textContent = `(%${S.display[k]})`; }); }
  function renderDisplay() {
    const D = S.display;
    if (!isEditing($('#tab-ekran'))) {
      DS_KEYS.forEach((k) => { $('#ds-' + k).value = D[k]; });
      $('#ds-rotation').value = String(D.rotation); $('#ds-fit').value = D.fit; $('#ds-bg').value = D.bg || '#000000';
    }
    dsLabels();
    const tp = $('#ds-test');
    tp.classList.toggle('on', !!D.test_pattern);
    tp.textContent = D.test_pattern ? '▦ Test desenini kapat (şu an yayında görünüyor)' : '▦ Test desenini göster';
  }
  DS_KEYS.forEach((k) => {
    $('#ds-' + k).oninput = (e) => {
      const v = parseFloat(e.target.value), upd = {};
      if ($('#ds-link').checked) DS_KEYS.forEach((x) => { upd[x] = v; $('#ds-' + x).value = v; });
      else upd[k] = v;
      dsSend(upd);
    };
  });
  $('#ds-presets').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const upd = {};
    if (b.dataset.all != null) DS_KEYS.forEach((x) => { upd[x] = parseFloat(b.dataset.all); });
    else if (b.dataset.nudge) upd[b.dataset.nudge] = Math.min(20, (S.display[b.dataset.nudge] || 0) + 0.5);
    dsSend(upd);
    DS_KEYS.forEach((x) => { $('#ds-' + x).value = S.display[x]; });
  });
  $('#ds-rotation').onchange = (e) => dsSend({ rotation: parseInt(e.target.value, 10) });
  $('#ds-fit').onchange = (e) => dsSend({ fit: e.target.value });
  $('#ds-bg').oninput = (e) => dsSend({ bg: e.target.value });
  $('#ds-test').onclick = () => run(api('PUT', '/api/display', { test_pattern: !S.display.test_pattern }));
  function renderDisplayInfo() {
    if (!$('#tab-ekran').classList.contains('on')) return;
    const st = ST || {}, s = st.player && st.player.status;
    const rows = !s ? [['Durum', st.player_online ? 'Bilgi bekleniyor…' : 'Yayın ekranı bağlı değil']] : [
      ['Bilgisayar ekran çözünürlüğü', (s.screen || '—').replace('x', ' × ')],
      ['Yayın penceresi', (s.viewport || '—').replace('x', ' × ')],
      ['Kenar boşlukları sonrası yayın alanı', (s.area || '—').replace('x', ' × ')],
      ['Windows/sistem ölçeklendirme', s.dpr ? '%' + Math.round(s.dpr * 100) : '—'],
    ];
    $('#ds-info').innerHTML = rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('');
  }

  // ------------------------------------------------------------ takvim
  let serverOffset = 0;
  const srvNow = () => new Date(Date.now() + serverOffset);
  const DAYS = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];
  const jsDow = (d) => (d.getDay() + 6) % 7;     // 0 = Pazartesi
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const fmtWhen = (d) => d.toLocaleString('tr-TR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  function occOn(sc, day) {      // verilen gündeki başlama anı (Date) ya da null
    const [hh, mm] = (sc.time || '00:00').split(':').map(Number);
    if (sc.repeat === 'once') { if (sc.date !== ymd(day)) return null; }
    else if (sc.repeat === 'weekly' && !(sc.days || []).includes(jsDow(day))) return null;
    const d = new Date(day); d.setHours(hh, mm, 0, 0); return d;
  }
  function occurrences(sc, from, days) {
    const out = [];
    if (!sc.enabled) return out;
    for (let i = 0; i <= days; i++) {
      const day = new Date(from); day.setDate(day.getDate() + i);
      const d = occOn(sc, day);
      if (d && d >= from) out.push(d);
    }
    return out;
  }
  function itemSecs(it) {
    const m = S.media[it.media_id];
    if (!m) return 0;
    return m.kind === 'video' ? (m.duration || 0) : timedSecs(m, it);
  }
  function schedSecs(sc) {
    if (sc.play === 'until') {
      const [a, b] = (sc.time || '0:0').split(':').map(Number), [c, d] = (sc.until || '0:0').split(':').map(Number);
      let x = (c * 60 + d) - (a * 60 + b); if (x <= 0) x += 1440; return x * 60;
    }
    return (sc.items || []).reduce((t, it) => t + itemSecs(it), 0) * (sc.count || 1);
  }
  function schedSummary(sc) {
    const t = sc.time || '--:--';
    const when = sc.repeat === 'once' ? `${sc.date ? new Date(sc.date + 'T00:00').toLocaleDateString('tr-TR') : 'tarih yok'} ${t} (tek sefer)`
      : sc.repeat === 'daily' ? `Her gün ${t}` : `${(sc.days || []).sort().map((d) => DAYS[d]).join(', ') || 'gün seçilmedi'} ${t}`;
    const how = sc.play === 'until' ? `${sc.until || '?'} saatine kadar döngü` : `${sc.count || 1} tur`;
    return `${when} · ${how} · ${(sc.items || []).length} öğe, ≈ ${fmtDur(schedSecs(sc))}`;
  }

  function renderRunCard() {
    if (!S) return;
    const R = S.schedule_run, card = $('#run-card'), b = $('#runbadge');
    const s = ST && ST.player && ST.player.status;
    b.style.display = R ? '' : 'none';
    b.textContent = R ? `📅 Takvimli yayın: ${R.name}` : '';
    card.classList.toggle('on', !!R);
    const clock = srvNow().toLocaleTimeString('tr-TR');
    if (!R) {
      card.innerHTML = `<div class="grow"><b>Normal yayın akışı</b><div class="small muted">Şu an takvimli yayın yok. Yayın PC saati: ${clock}</div></div>`;
      return;
    }
    const pending = s && s.run_pending;
    const prog = s && s.run ? `${s.index + 1} / ${s.count} — ${esc(s.name || '')}` : pending ? 'oynayan video bitince başlayacak' : 'başlatılıyor…';
    const endTxt = R.play === 'until' ? `${new Date(R.until_ts * 1000).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })} saatine kadar` : `${R.count} tur, bitince normal yayına dönülecek`;
    card.innerHTML = `<div class="grow"><b>📅 Şu an takvimli yayın: ${esc(R.name)}</b>
      <div class="small muted">${prog} · ${endTxt} · başlama ${new Date(R.started * 1000).toLocaleTimeString('tr-TR')}</div></div>
      <button class="btn danger-o" id="run-stop">■ Durdur ve normal yayına dön</button>`;
    $('#run-stop').onclick = () => { if (confirm('Takvimli yayın durdurulsun ve normal yayına dönülsün mü?')) run(api('POST', '/api/schedule-run/stop'), 'Normal yayına dönüldü'); };
  }
  setInterval(() => { if (S && $('#tab-takvim').classList.contains('on')) { renderRunCard(); $('#sc-clock').textContent = 'Yayın PC saati: ' + srvNow().toLocaleTimeString('tr-TR'); } }, 1000);

  let ed = null;   // düzenlenen takvim kaydı
  function renderSchedules() {
    const list = S.schedules || [];
    const now = srvNow();
    const live = S.schedule_run && S.schedule_run.schedule_id;
    $('#sc-list').innerHTML = list.map((sc) => {
      const nx = occurrences(sc, now, 8)[0];
      const nextTxt = !sc.enabled ? 'Devre dışı' : nx ? 'Sıradaki: ' + fmtWhen(nx) : (sc.repeat === 'once' ? 'Tamamlandı / tarihi geçti' : '—');
      return `<div class="sc ${sc.enabled ? '' : 'off'} ${ed && ed.id === sc.id ? 'sel' : ''} ${live === sc.id ? 'live' : ''}" data-id="${esc(sc.id)}">
        <div class="sc-h"><span class="nm">${live === sc.id ? '▶ ' : ''}${esc(sc.name)}</span><span class="tag">${esc(nextTxt)}</span></div>
        <div class="small muted">${esc(schedSummary(sc))}</div>
        <div class="acts">
          <label class="switch" title="Etkin/devre dışı"><input type="checkbox" data-a="toggle" ${sc.enabled ? 'checked' : ''}><span class="sl"></span></label>
          <button class="btn xs" data-a="edit">Düzenle</button>
          <button class="btn xs primary" data-a="runnow">▶ Şimdi oynat</button>
          <button class="btn xs danger-o" data-a="del">Sil</button>
        </div></div>`;
    }).join('') || '<div class="empty">Henüz takvim yok. <b>+ Yeni takvim</b> ile ekleyin.</div>';

    // önümüzdeki 7 gün + çakışma uyarısı
    const ups = [];
    list.forEach((sc) => occurrences(sc, now, 7).forEach((d) => ups.push({ d, sc, end: new Date(d.getTime() + schedSecs(sc) * 1000) })));
    ups.sort((a, b) => a.d - b.d);
    const today = ymd(now);
    $('#sc-upcoming').innerHTML = ups.map((u, i) => {
      const clash = ups.some((o, j) => j !== i && o.d < u.end && u.d < o.end);
      return `<div class="up-row"><span class="when ${ymd(u.d) === today ? 'today' : ''}">${esc(fmtWhen(u.d))}</span>
        <span class="grow"><b>${esc(u.sc.name)}</b> <span class="small muted">≈ ${fmtDur(schedSecs(u.sc))}, ${u.d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })} – ${u.end.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}</span></span>
        ${clash ? '<span class="tag errt" title="Sonra başlayan takvim öncekini keser">⚠ çakışıyor</span>' : ''}</div>`;
    }).join('') || '<div class="empty">Önümüzdeki 7 günde planlanmış takvimli yayın yok.</div>';
    if (ed && !isEditing($('#sc-ed-card'))) renderPick();
  }

  function saveSchedules(list, msg) {
    return api('PUT', '/api/schedules', list).then(() => { if (msg) toast(msg); }).catch((e) => { toast(e.message, 'err'); throw e; });
  }
  $('#sc-list').addEventListener('click', (e) => {
    const card = e.target.closest('.sc'); if (!card) return;
    const sc = S.schedules.find((x) => x.id === card.dataset.id); if (!sc) return;
    const a = e.target.closest('[data-a]') && e.target.closest('[data-a]').dataset.a;
    if (a === 'toggle') {
      const list = S.schedules.map((x) => (x.id === sc.id ? { ...x, enabled: e.target.checked } : x));
      saveSchedules(list, e.target.checked ? 'Takvim etkinleştirildi' : 'Takvim devre dışı');
    } else if (a === 'runnow') {
      if (confirm(`"${sc.name}" şimdi oynatılsın mı? Normal yayın kesilir, bitince kaldığı yerden devam eder.`)) run(api('POST', `/api/schedules/${enc(sc.id)}/run`), 'Takvimli yayın başlatıldı');
    } else if (a === 'del') {
      if (confirm(`"${sc.name}" silinsin mi?`)) { if (ed && ed.id === sc.id) closeEditor(); saveSchedules(S.schedules.filter((x) => x.id !== sc.id), 'Silindi'); }
    } else if (!e.target.closest('.switch')) {
      openEditor(sc);
    }
  });

  // --- düzenleyici
  $('#sc-days').innerHTML = DAYS.map((d, i) => `<label data-d="${i}"><input type="checkbox" value="${i}">${d}</label>`).join('');
  function openEditor(sc) {
    const n = srvNow();
    ed = sc ? JSON.parse(JSON.stringify(sc)) : {
      id: null, name: '', enabled: true, items: [], repeat: 'once', date: ymd(n),
      time: `${pad((n.getHours() + 1) % 24)}:00`, days: [0, 1, 2, 3, 4], start_mode: 'after_current', play: 'count', count: 1, until: '',
    };
    $('#sc-ed-title').textContent = sc ? 'Takvimi düzenle' : 'Yeni takvim';
    $('#sc-ed-empty').style.display = 'none'; $('#sc-ed').style.display = '';
    $('#sc-del').style.display = sc ? '' : 'none';
    $('#sc-name').value = ed.name; $('#sc-repeat').value = ed.repeat; $('#sc-date').value = ed.date || ''; $('#sc-time').value = ed.time;
    $('#sc-start').value = ed.start_mode; $('#sc-play').value = ed.play; $('#sc-count').value = ed.count; $('#sc-until').value = ed.until || '';
    $('#sc-enabled').checked = ed.enabled !== false;
    edVisibility(); renderPick(); renderEdItems(); renderSchedules();
    if (window.innerWidth < 900) $('#sc-ed-card').scrollIntoView({ behavior: 'smooth' });
  }
  function closeEditor() { ed = null; $('#sc-ed').style.display = 'none'; $('#sc-ed-empty').style.display = ''; $('#sc-ed-title').textContent = 'Takvim'; renderSchedules(); }
  function edVisibility() {
    $('#sc-date-f').style.display = ed.repeat === 'once' ? '' : 'none';
    $('#sc-days-f').style.display = ed.repeat === 'weekly' ? '' : 'none';
    $('#sc-count-f').style.display = ed.play === 'count' ? '' : 'none';
    $('#sc-until-f').style.display = ed.play === 'until' ? '' : 'none';
    $$('#sc-days label').forEach((l) => { const on = (ed.days || []).includes(+l.dataset.d); l.classList.toggle('on', on); l.querySelector('input').checked = on; });
  }
  function renderPick() {
    const ready = Object.values(S.media).filter((m) => m.status === 'ready').sort((a, b) => a.original_name.localeCompare(b.original_name, 'tr'));
    const cur = $('#sc-pick').value;
    $('#sc-pick').innerHTML = ready.map((m) => `<option value="${esc(m.id)}">${kindIcon(m.kind)} ${esc(m.original_name)}${m.kind === 'video' ? ' (' + fmtDur(m.duration) + ')' : ''}</option>`).join('')
      || '<option value="">Önce Yayın sekmesinden dosya yükleyin</option>';
    if (cur) $('#sc-pick').value = cur;
  }
  function renderEdItems() {
    $('#sc-items').innerHTML = ed.items.map((it, i) => {
      const m = S.media[it.media_id];
      if (!m) return '';
      return `<li data-i="${i}">${thumbHtml(m)}<div class="grow"><div class="name">${esc(m.original_name)}</div>
        <div class="small muted">${m.kind === 'video' ? '🎬 ' + fmtDur(m.duration) : `${kindIcon(m.kind)} <input type="number" class="dur" min="1" value="${it.duration ?? ''}" placeholder="${slideSecs(m.kind)}"> sn`}</div></div>
        <div class="acts"><button class="btn xs" data-a="up" ${i === 0 ? 'disabled' : ''}>▲</button><button class="btn xs" data-a="down" ${i === ed.items.length - 1 ? 'disabled' : ''}>▼</button>
        <button class="btn xs danger-o" data-a="rm">✕</button></div></li>`;
    }).join('') || '<li class="empty">Henüz içerik eklenmedi.</li>';
    $('#sc-total').textContent = ed.items.length ? `Bir tur ≈ ${fmtDur(ed.items.reduce((t, it) => t + itemSecs(it), 0))}` : '';
  }
  const edBind = (sel, key, ev = 'input', conv = (v) => v) => { $(sel).addEventListener(ev, (e) => { ed[key] = conv(e.target.value); edVisibility(); }); };
  edBind('#sc-name', 'name'); edBind('#sc-repeat', 'repeat', 'change'); edBind('#sc-date', 'date', 'change'); edBind('#sc-time', 'time', 'change');
  edBind('#sc-start', 'start_mode', 'change'); edBind('#sc-play', 'play', 'change'); edBind('#sc-until', 'until', 'change');
  edBind('#sc-count', 'count', 'input', (v) => Math.max(1, parseInt(v, 10) || 1));
  $('#sc-enabled').onchange = (e) => { ed.enabled = e.target.checked; };
  $('#sc-days').addEventListener('change', () => { ed.days = $$('#sc-days input:checked').map((i) => +i.value); edVisibility(); });
  $('#sc-add').onclick = () => { const id = $('#sc-pick').value; if (!id) return; ed.items.push({ media_id: id, duration: null }); renderEdItems(); };
  $('#sc-items').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-a]'); if (!b) return;
    const i = +b.closest('li').dataset.i, L = ed.items;
    if (b.dataset.a === 'rm') L.splice(i, 1);
    if (b.dataset.a === 'up' && i > 0) [L[i - 1], L[i]] = [L[i], L[i - 1]];
    if (b.dataset.a === 'down' && i < L.length - 1) [L[i + 1], L[i]] = [L[i], L[i + 1]];
    renderEdItems();
  });
  $('#sc-items').addEventListener('change', (e) => {
    if (!e.target.classList.contains('dur')) return;
    const v = parseFloat(e.target.value);
    ed.items[+e.target.closest('li').dataset.i].duration = isFinite(v) && v > 0 ? v : null;
    renderEdItems();
  });
  $('#sc-cancel').onclick = closeEditor;
  $('#sc-del').onclick = () => { if (ed && ed.id && confirm('Bu takvim silinsin mi?')) { const id = ed.id; closeEditor(); saveSchedules(S.schedules.filter((x) => x.id !== id), 'Silindi'); } };
  $('#sc-save').onclick = async () => {
    if (!ed.name.trim()) { toast('Takvime bir ad verin', 'err'); return; }
    if (!ed.items.length) { toast('En az bir video ya da görsel ekleyin', 'err'); return; }
    if (!ed.time) { toast('Başlangıç saatini girin', 'err'); return; }
    if (ed.repeat === 'once' && !ed.date) { toast('Tarih seçin', 'err'); return; }
    if (ed.repeat === 'weekly' && !(ed.days || []).length) { toast('En az bir gün seçin', 'err'); return; }
    if (ed.play === 'until' && !ed.until) { toast('Bitiş saatini girin', 'err'); return; }
    if (ed.repeat === 'once' && new Date(`${ed.date}T${ed.time}`) < srvNow() && !confirm('Seçilen zaman geçmişte; bu takvim çalmayacak. Yine de kaydedilsin mi?')) return;
    const list = S.schedules.slice();
    const i = list.findIndex((x) => x.id === ed.id);
    if (i >= 0) list[i] = ed; else list.push(ed);
    try { await saveSchedules(list, 'Takvim kaydedildi'); closeEditor(); } catch (e) { /* toast gösterildi */ }
  };
  $('#sc-new').onclick = () => openEditor(null);

  // ------------------------------------------------------------ acil duyuru
  const PRESETS = {
    tahliye: { title: 'TAHLİYE', message: 'Lütfen sakin olun ve en yakın acil çıkışı kullanarak binayı terk edin.\nAsansörleri kullanmayın.', bg: '#b00020' },
    yangin: { title: 'YANGIN ALARMI', message: 'Binada yangın alarmı verilmiştir.\nGörevlilerin talimatlarına uyunuz.', bg: '#c2410c' },
    toplanti: { title: 'DUYURU', message: 'Tüm personelin saat 14:00\'te toplantı salonunda bulunması rica olunur.', bg: '#1d4ed8' },
    ariza: { title: 'TEKNİK ARIZA', message: 'Yayınımız kısa bir süre için durdurulmuştur.\nAnlayışınız için teşekkür ederiz.', bg: '#374151' },
  };
  let emDirty = false;
  ['#em-title', '#em-msg', '#em-bg', '#em-color', '#em-blink'].forEach((s) => $(s).addEventListener('input', () => { emDirty = true; }));
  function renderEmergency() {
    const E = S.emergency;
    const live = !!E.active;
    $('#em-quick').textContent = live ? '⚠ ACİL YAYINDA — Normale Dön' : '⚠ Acil Duyuru';
    $('#em-quick').classList.toggle('live', live);
    $('#em-state').className = 'em-state ' + (live ? 'on' : 'off');
    $('#em-state').textContent = live ? '⚠ Acil duyuru şu anda ekranda. Normal yayın bekletiliyor.' : '✓ Normal yayın sürüyor.';
    $('#em-go').textContent = live ? '⚠ Ekrandaki duyuruyu güncelle' : '⚠ ACİL DUYURUYU YAYINLA';
    $('#em-stop').disabled = !live;
    if (!emDirty && !isEditing($('#tab-acil'))) {
      $('#em-title').value = E.title || ''; $('#em-msg').value = E.message || '';
      $('#em-bg').value = E.bg || '#b00020'; $('#em-color').value = E.color || '#ffffff';
      $('#em-blink').checked = E.blink !== false;
    }
  }
  const emPayload = (active) => ({ active, title: $('#em-title').value, message: $('#em-msg').value,
    bg: $('#em-bg').value, color: $('#em-color').value, blink: $('#em-blink').checked });
  $('#em-go').onclick = () => {
    if (!$('#em-title').value.trim() && !$('#em-msg').value.trim()) { toast('Başlık veya mesaj yazın', 'err'); return; }
    if (!S.emergency.active && !confirm('Acil duyuru tüm yayın ekranında gösterilecek. Devam edilsin mi?')) return;
    emDirty = false;
    run(api('PUT', '/api/emergency', emPayload(true)), 'Acil duyuru yayında');
  };
  $('#em-stop').onclick = () => { emDirty = false; run(api('PUT', '/api/emergency', emPayload(false)), 'Normal yayına dönüldü'); };
  $('#em-quick').onclick = () => {
    if (S && S.emergency.active) $('#em-stop').onclick();
    else showTab('acil');
  };
  $$('#em-presets button').forEach((b) => {
    b.onclick = () => {
      const p = PRESETS[b.dataset.p];
      $('#em-title').value = p.title; $('#em-msg').value = p.message; $('#em-bg').value = p.bg; $('#em-color').value = '#ffffff';
      emDirty = true;
    };
  });


  // ------------------------------------------------------------ yemek listesi
  const MN = { draft: null, dirty: false, built: false };
  const DAY_NAMES = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];
  const MN_THEMES = [['dark', 'Koyu', 'linear-gradient(135deg,#1d2a42,#0c121d)'], ['light', 'Açık', 'linear-gradient(135deg,#fffaf0,#f0e2c6)'],
    ['green', 'Yeşil', 'linear-gradient(135deg,#17493a,#0a231c)'], ['warm', 'Sıcak', 'linear-gradient(135deg,#6a2f1b,#2a120b)']];
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const mondayOf = (d) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
  const inPlaylist = () => S.playlist.some((p) => p.media_id === 'menu');

  function mnBuild() {
    MN.built = true;
    $('#mn-days').innerHTML = DAY_NAMES.map((n, i) => `<div class="mn-ed" data-day="${i}">
      <div class="mn-ed-h"><b>${n}</b><span class="small muted" data-date></span>${i > 4 ? '<span class="small muted">(hafta sonu)</span>' : ''}</div>
      <textarea class="input items" rows="6" placeholder="Her satıra bir yemek&#10;ör. Mercimek çorbası&#10;Tavuk sote&#10;Pirinç pilavı&#10;Mevsim salata"></textarea>
      <input class="input note" maxlength="80" placeholder="Özel not (ör. Resmi tatil, yemek verilmeyecek)"></div>`).join('');
    $('#mn-themes').innerHTML = MN_THEMES.map(([k, n, bg]) => `<button type="button" class="mn-theme" data-theme="${k}"><i style="background:${bg}"></i>${n}</button>`).join('');
    const handler = () => { mnRead(); MN.dirty = true; mnDirtyUi(); mnPreview(); };
    $('#tab-yemek').addEventListener('input', handler);
    $('#tab-yemek').addEventListener('change', handler);
    $('#mn-themes').addEventListener('click', (e) => {
      const b = e.target.closest('[data-theme]'); if (!b) return;
      MN.draft.theme = b.dataset.theme; MN.dirty = true; mnFill(); mnDirtyUi(); mnPreview();
    });
  }

  function mnFill() {
    const D = MN.draft;
    $('#mn-title').value = D.title || ''; $('#mn-sub').value = D.subtitle || ''; $('#mn-footer').value = D.footer || '';
    $('#mn-week').value = D.week_start || ''; $('#mn-secs').value = D.slide_seconds; $('#mn-weekend').value = D.weekend || 'auto';
    $('#mn-today').checked = D.highlight_today !== false;
    $('#mn-view').value = D.view || 'focus'; $('#mn-count').value = String(D.days_count || 2); $('#mn-cycle').value = D.cycle_seconds || 8;
    mnToggle();
    $$('#mn-themes .mn-theme').forEach((b) => b.classList.toggle('on', b.dataset.theme === D.theme));
    $$('#mn-days .mn-ed').forEach((el) => {
      const i = +el.dataset.day, d = D.days[i] || { items: [], note: '' };
      const ta = $('.items', el), nt = $('.note', el);
      if (document.activeElement !== ta) ta.value = (d.items || []).join('\n');
      if (document.activeElement !== nt) nt.value = d.note || '';
    });
    mnDates();
  }
  function mnDates() {
    const ws = MN.draft && MN.draft.week_start ? new Date(MN.draft.week_start + 'T00:00') : null;
    const ti = window.ScreenMenu.todayIndex(MN.draft || {});
    $$('#mn-days .mn-ed').forEach((el) => {
      const i = +el.dataset.day;
      let t = '';
      if (ws && !isNaN(ws)) { const x = new Date(ws); x.setDate(x.getDate() + i); t = `${x.getDate()} ${window.ScreenMenu.MONTHS[x.getMonth()]}`; }
      $('[data-date]', el).textContent = t;
      el.classList.toggle('today', i === ti && MN.draft.highlight_today !== false);
    });
  }
  function mnToggle() {
    const v = $('#mn-view').value;
    $('#mn-count-f').style.display = v === 'focus' ? '' : 'none';
    $('#mn-cycle-f').style.display = v === 'cycle' ? '' : 'none';
  }
  function mnRead() {
    const D = MN.draft;
    D.title = $('#mn-title').value; D.subtitle = $('#mn-sub').value; D.footer = $('#mn-footer').value;
    D.week_start = $('#mn-week').value; D.slide_seconds = Math.max(3, +$('#mn-secs').value || 20);
    D.weekend = $('#mn-weekend').value; D.highlight_today = $('#mn-today').checked;
    D.view = $('#mn-view').value; D.days_count = +$('#mn-count').value || 2; D.cycle_seconds = Math.max(3, +$('#mn-cycle').value || 8);
    mnToggle();
    D.days = $$('#mn-days .mn-ed').map((el) => ({
      items: $('.items', el).value.split('\n').map((x) => x.trim()).filter(Boolean),
      note: $('.note', el).value,
    }));
    mnDates();
  }
  function mnPreview() {
    const host = $('#mn-pv');
    if (host && MN.draft && window.ScreenMenu) window.ScreenMenu.render(host, MN.draft);
  }
  window.mnPreviewRefresh = mnPreview;
  window.addEventListener('resize', () => { if (PV.tab === 'yemek') mnPreview(); });
  document.addEventListener('fullscreenchange', () => setTimeout(mnPreview, 60));
  function mnDirtyUi() {
    $('#mn-dirty').textContent = MN.dirty ? '● Kaydedilmemiş değişiklikler var — yayın ekranı henüz güncellenmedi.' : '';
    $('#mn-save').classList.toggle('pulse', MN.dirty);
  }

  function renderMenuTab() {
    if (!MN.built) mnBuild();
    if (!MN.dirty) { MN.draft = clone(S.menu); mnFill(); }
    mnDirtyUi(); mnPreview();
    const listed = inPlaylist();
    const cur = ST?.player?.status;
    const showing = !!cur && cur.media_id === 'menu';
    $('#mn-live').innerHTML = `<span class="live-pill ${listed ? 'on' : 'off'}">${listed ? '● Çalma listesinde' : '○ Çalma listesinde değil'}</span>`
      + (showing ? ' <span class="live-pill on">▶ Şu an ekranda</span>' : '');
    $('#mn-add').disabled = listed; $('#mn-remove').disabled = !listed; $('#mn-now').disabled = false;
  }

  $('#mn-save').onclick = async () => {
    mnRead();
    try { await api('PUT', '/api/menu', MN.draft); MN.dirty = false; toast('Yemek listesi yayına gönderildi'); }
    catch (e) { toast(e.message, 'err'); }
  };
  $('#mn-revert').onclick = () => { MN.dirty = false; MN.draft = clone(S.menu); mnFill(); mnDirtyUi(); mnPreview(); };
  $('#mn-thisweek').onclick = () => { $('#mn-week').value = isoDate(mondayOf(new Date())); $('#mn-week').dispatchEvent(new Event('change', { bubbles: true })); };
  $('#mn-next').onclick = () => {
    if (!confirm('Tarih 7 gün ileri alınacak ve tüm yemekler temizlenecek. Devam edilsin mi?')) return;
    const base = MN.draft.week_start ? new Date(MN.draft.week_start + 'T00:00') : mondayOf(new Date());
    base.setDate(base.getDate() + 7);
    MN.draft.week_start = isoDate(base);
    MN.draft.days = DAY_NAMES.map(() => ({ items: [], note: '' }));
    MN.dirty = true; mnFill(); mnDirtyUi(); mnPreview();
  };
  $('#mn-clear').onclick = () => {
    if (!confirm('Girilmiş tüm yemekler ve notlar temizlenecek (kaydedene kadar yayın etkilenmez). Devam edilsin mi?')) return;
    MN.draft.days = DAY_NAMES.map(() => ({ items: [], note: '' }));
    MN.dirty = true; mnFill(); mnDirtyUi(); mnPreview();
  };
  $('#mn-full').onclick = () => { const h = $('#mn-pv'); if (h.requestFullscreen) h.requestFullscreen().catch((e) => toast('Tam ekran açılamadı: ' + e.message, 'err')); };
  $('#mn-add').onclick = () => { savePlaylist([...S.playlist, { uid: rid(), media_id: 'menu', duration: null }]); toast('Yemek listesi çalma listesine eklendi'); };
  $('#mn-remove').onclick = () => { savePlaylist(S.playlist.filter((p) => p.media_id !== 'menu')); toast('Yemek listesi çalma listesinden çıkarıldı'); };
  $('#mn-now').onclick = async () => {
    try {
      if (MN.dirty && confirm('Kaydedilmemiş değişiklikler var. Önce kaydedilsin mi?')) { await $('#mn-save').onclick(); }
      let item = S.playlist.find((p) => p.media_id === 'menu');
      if (!item) {
        item = { uid: rid(), media_id: 'menu', duration: null };
        S.playlist = [...S.playlist, item];
        await api('PUT', '/api/playlist', S.playlist.map((p) => ({ uid: p.uid, media_id: p.media_id, duration: p.duration ?? null })));
        await new Promise((r) => setTimeout(r, 500));
      }
      await api('POST', '/api/control', { cmd: 'goto', uid: item.uid });
      toast('Yemek listesi ekranda gösteriliyor');
    } catch (e) { toast(e.message, 'err'); }
  };

  // ------------------------------------------------------------ sunum → video + müzik
  const SL = { file: null, music: lsGet('slMusic') || '', musicKey: '', caps: null, audio: null, playing: null };
  const STAGE_TR = { queued: 'Sırada', converting: 'Sunum çevriliyor', rendering: 'Slaytlar çiziliyor', encoding: 'Video oluşturuluyor', done: 'Hazır', error: 'Hata', cancelled: 'İptal edildi' };
  const fileExt = (n) => (n.match(/\.[^.]+$/) || [''])[0].toLowerCase();

  window.slLoadCaps = async () => {
    try {
      const info = await api('GET', '/api/info');
      SL.caps = info.slides || {};
      const c = SL.caps;
      const tag = (ok, t, bad) => `<span class="cap ${ok ? 'ok' : 'bad'}">${ok ? '✓' : '✗'} ${t}${ok ? '' : ' — ' + bad}</span>`;
      $('#sl-caps').innerHTML = tag(c.ffmpeg, 'ffmpeg', 'kurulu değil') + tag(c.libreoffice, 'LibreOffice', 'PPTX için gerekli; yoksa sunumu PDF olarak yükleyin') + tag(c.pymupdf, 'PyMuPDF', "pip install pymupdf");
      slGoState();
    } catch (e) { /* sunucuya erişilemiyor */ }
  };

  function slGoState() {
    const c = SL.caps || {};
    let why = '';
    if (!SL.file) why = 'Önce bir sunum seçin';
    else if (c.ffmpeg === false) why = 'ffmpeg kurulu değil';
    else if (c.pymupdf === false) why = 'PyMuPDF kurulu değil';
    else if (fileExt(SL.file.name) !== '.pdf' && c.libreoffice === false) why = 'PPTX için LibreOffice gerekli (ya da PDF yükleyin)';
    $('#sl-go').disabled = !!why || SL.busy;
    $('#sl-go-note').textContent = why;
  }

  function slPick(f) {
    if (!f) return;
    const ext = fileExt(f.name);
    if (!['.pptx', '.ppt', '.ppsx', '.pps', '.odp', '.pdf'].includes(ext)) { toast('PPTX, PPT, PPSX, ODP veya PDF seçin', 'err'); return; }
    SL.file = f;
    $('#sl-picked').innerHTML = `Seçilen: <b>${esc(f.name)}</b> (${fmtSize(f.size)})`;
    if (!$('#sl-title').value) $('#sl-title').placeholder = f.name.replace(/\.[^.]+$/, '');
    slGoState();
  }
  $('#sl-file').onchange = (e) => { slPick(e.target.files[0]); e.target.value = ''; };
  const sdrop = $('#sl-drop');
  ['dragenter', 'dragover'].forEach((ev) => sdrop.addEventListener(ev, (e) => { e.preventDefault(); sdrop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => sdrop.addEventListener(ev, () => sdrop.classList.remove('over')));
  sdrop.addEventListener('drop', (e) => { e.preventDefault(); slPick(e.dataTransfer.files[0]); });

  const mvUpdate = () => { $('#sl-mv-v').textContent = `(%${$('#sl-mv').value})`; };
  $('#sl-mv').oninput = mvUpdate; mvUpdate();

  // ---- müzik listesi
  function renderMusic() {
    const list = Object.values(S.music || {}).sort((a, b) => (b.builtin - a.builtin) || (a.created - b.created));
    if (SL.music && !S.music[SL.music]) SL.music = '';
    const key = JSON.stringify([list.map((m) => m.id), SL.music, SL.playing]);
    if (key === SL.musicKey) return;
    SL.musicKey = key;
    const row = (id, name, sub, extra) => `<label class="mu ${SL.music === id ? 'sel' : ''}" data-id="${esc(id)}">
      <input type="radio" name="sl-music" value="${esc(id)}" ${SL.music === id ? 'checked' : ''}>
      <div class="grow"><div class="nm">${esc(name)}</div><div class="small muted">${sub}</div></div>${extra}</label>`;
    $('#mu-list').innerHTML = row('', '🔇 Müziksiz', 'Videoda ses olmaz', '') + list.map((m) => row(m.id, '🎵 ' + m.name,
      `${esc(m.mood || m.credit || '')}${m.duration ? ' · ' + fmtDur(m.duration) : ''}${m.builtin ? ' · örnek parça' : ' · yüklenen'}`,
      `<button type="button" class="btn xs" data-play="${esc(m.id)}" title="Dinle">${SL.playing === m.id ? '⏸' : '▶'}</button>`
      + (m.builtin ? '' : `<button type="button" class="btn xs danger-o" data-del="${esc(m.id)}" title="Müziği sil">🗑</button>`))).join('');
  }
  $('#mu-list').addEventListener('click', (e) => {
    const play = e.target.closest('[data-play]'), del = e.target.closest('[data-del]');
    if (play) {
      e.preventDefault();
      const m = S.music[play.dataset.play]; if (!m) return;
      if (SL.audio) { SL.audio.pause(); SL.audio = null; }
      if (SL.playing === m.id) { SL.playing = null; renderMusic(); return; }
      SL.audio = new Audio('/music/' + enc(m.filename));
      SL.audio.volume = Math.min(1, $('#sl-mv').value / 100 + 0.3);
      SL.audio.onended = () => { SL.playing = null; renderMusic(); };
      SL.audio.play().catch((err) => toast('Çalınamadı: ' + err.message, 'err'));
      SL.playing = m.id; renderMusic();
    } else if (del) {
      e.preventDefault();
      const m = S.music[del.dataset.del];
      if (m && confirm(`"${m.name}" silinsin mi?`)) run(api('DELETE', '/api/music/' + enc(m.id)), 'Müzik silindi');
    }
  });
  $('#mu-list').addEventListener('change', (e) => {
    if (e.target.name !== 'sl-music') return;
    SL.music = e.target.value; lsSet('slMusic', SL.music); SL.musicKey = ''; renderMusic();
  });
  $('#mu-file').onchange = async (e) => {
    const files = [...e.target.files]; e.target.value = '';
    if (!files.length) return;
    const fd = new FormData(); files.forEach((f) => fd.append('files', f, f.name));
    toast('Müzik yükleniyor…');
    try {
      const r = await fetch('/api/music/upload', { method: 'POST', body: fd });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.detail || r.status);
      if (j.rejected && j.rejected.length) toast('Reddedildi: ' + j.rejected[0].reason, 'err');
      if (j.added && j.added.length) { SL.music = j.added[0]; lsSet('slMusic', SL.music); SL.musicKey = ''; toast('Müzik eklendi ve seçildi'); }
    } catch (err) { toast('Yükleme hatası: ' + err.message, 'err'); }
  };

  // ---- dönüştürme
  $('#sl-go').onclick = () => {
    if (!SL.file) return;
    const fd = new FormData();
    fd.append('file', SL.file, SL.file.name);
    fd.append('title', $('#sl-title').value.trim());
    fd.append('seconds', $('#sl-sec').value || '8');
    fd.append('fade', $('#sl-fade').value);
    fd.append('resolution', $('#sl-res').value);
    fd.append('use_timings', $('#sl-timings').checked ? 'true' : 'false');
    fd.append('add_to_playlist', $('#sl-add').checked ? 'true' : 'false');
    fd.append('screen', CUR);
    fd.append('music_id', SL.music || '');
    fd.append('music_volume', $('#sl-mv').value);
    SL.busy = true; slGoState();
    const xhr = new XMLHttpRequest();
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) $('#sl-go-note').textContent = `Yükleniyor %${Math.round((e.loaded / e.total) * 100)}`; };
    xhr.onload = () => {
      SL.busy = false;
      let j = {}; try { j = JSON.parse(xhr.responseText); } catch (e) { /* yok say */ }
      if (xhr.status >= 300) { toast('Hata: ' + (j.detail || xhr.status), 'err'); } else {
        toast('Sunum kuyruğa alındı, dönüştürme başladı');
        SL.file = null; $('#sl-picked').textContent = ''; $('#sl-title').value = ''; $('#sl-title').placeholder = 'Boş bırakırsanız sunum adı kullanılır';
      }
      slGoState();
    };
    xhr.onerror = () => { SL.busy = false; toast('Ağ hatası', 'err'); slGoState(); };
    xhr.open('POST', '/api/slides/convert');
    xhr.send(fd);
  };

  function renderSlides() {
    renderMusic();
    const jobs = Object.values(S.video_jobs || {}).sort((a, b) => b.created - a.created);
    $('#sl-jobs').innerHTML = jobs.map((j) => {
      const running = ['queued', 'converting', 'rendering', 'encoding'].includes(j.status);
      const m = j.media_id && S.media[j.media_id];
      const music = j.options.music_id && S.music[j.options.music_id];
      const info = [j.slides ? `${j.slides} slayt` : '', j.duration ? `≈ ${fmtDur(j.duration)}` : '', music ? `🎵 ${music.name}` : (j.options.music_id ? '' : 'müziksiz')].filter(Boolean).join(' · ');
      return `<div class="job ${j.status}" data-id="${esc(j.id)}">
        <div class="job-h"><span class="nm" title="${esc(j.name)}">${esc(j.title || j.name)}</span><span class="tag ${j.status === 'error' ? 'errt' : running ? 'proc' : ''}">${STAGE_TR[j.status] || j.status}</span></div>
        ${running || j.status === 'done' ? `<div class="bar"><div style="width:${j.status === 'done' ? 100 : (j.progress || 0)}%"></div></div>` : ''}
        <div class="small muted">${esc(running ? (j.stage || '') + (j.progress != null ? ` · %${Math.round(j.progress)}` : '') : '')}${running ? ' · ' : ''}${esc(info)}</div>
        ${j.status === 'error' ? `<div class="small err">${esc(j.error || '')}</div>` : ''}
        <div class="acts">
          ${j.status === 'done' && m ? `<button class="btn xs" data-a="preview">👁 Videoyu izle</button>${S.playlist.some((p) => p.media_id === m.id) ? '<span class="tag">listede</span>' : '<button class="btn xs primary" data-a="add">+ Çalma listesine ekle</button>'}` : ''}
          ${running ? '<button class="btn xs danger-o" data-a="cancel">İptal</button>' : '<button class="btn xs" data-a="remove">Listeden kaldır</button>'}
        </div></div>`;
    }).join('') || '<div class="empty">Henüz dönüştürme yok. Soldan bir sunum seçip <b>Videoya Çevir</b>\'e basın.</div>';
  }
  $('#sl-jobs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-a]'); if (!b) return;
    const j = S.video_jobs[b.closest('.job').dataset.id]; if (!j) return;
    const m = j.media_id && S.media[j.media_id];
    if (b.dataset.a === 'preview' && m) openPreview(m);
    else if (b.dataset.a === 'add' && m) { savePlaylist([...S.playlist, { uid: rid(), media_id: m.id, duration: null }]); toast('Listeye eklendi: ' + m.original_name); }
    else if (b.dataset.a === 'cancel' || b.dataset.a === 'remove') run(api('DELETE', '/api/slides/jobs/' + enc(j.id)));
  });

  // ------------------------------------------------------------ sistem
  function renderSettings() {
    if (!isEditing($('#tab-sistem'))) $('#set-imgdur').value = S.player.default_image_duration;
    $('#set-showip').checked = !!S.player.show_ip_on_start;
  }
  $('#set-imgdur').onchange = (e) => run(api('PUT', '/api/player', { default_image_duration: Math.max(1, +e.target.value || 10) }), 'Kaydedildi');
  $('#relaunch').onclick = () => { if (confirm('Yayın tarayıcısı kapatılıp yeniden açılacak (birkaç sn kararır). Devam edilsin mi?')) run(api('POST', '/api/player/relaunch'), 'Yeniden başlatılıyor…'); };
  $('#set-monitor').onchange = (e) => run(api('PUT', '/api/player', { monitor: +e.target.value }), 'Monitör kaydedildi');
  api('GET', '/api/monitors').then((d) => {
    const sel = $('#set-monitor'), ms = d.monitors || [];
    let h = '<option value="0">Otomatik (ana ekran)</option>';
    ms.forEach((m) => { h += `<option value="${m.index}">Monitör ${m.index}${m.primary ? ' (ana)' : ''} — ${m.w}×${m.h}</option>`; });
    if (!ms.length) for (let i = 1; i <= 3; i++) h += `<option value="${i}">Monitör ${i}</option>`;
    sel.innerHTML = h; sel.value = String(d.selected || 0);
  }).catch(() => {});
  $('#set-showip').onchange = (e) => run(api('PUT', '/api/player', { show_ip_on_start: e.target.checked }), 'Kaydedildi');

  function renderPlayerInfo() {
    const st = ST || {}, p = st.player, s = p && p.status;
    const rows = [
      ['Durum', st.player_online ? (st.main_online ? 'Çevrimiçi (ana ekran)' : 'Yalnız önizleme bağlı') : 'Çevrimdışı'],
      ['Bağlı oynatıcı sayısı', st.player_count ?? 0],
    ];
    if (p) {
      rows.push(['Oynatıcı IP', p.ip], ['Bağlantı zamanı', new Date(p.connected * 1000).toLocaleString('tr-TR')]);
      if (s) rows.push(['Ekran çözünürlüğü', s.screen || '—']);
    }
    $('#sys-player').innerHTML = rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('');
  }

  let sysTimer = null;
  async function loadSystem() {
    clearTimeout(sysTimer);
    try {
      const info = await api('GET', '/api/info');
      const urls = info.urls.map((u) => `<div class="url">🖥 <a href="${u}" target="_blank">${u}</a></div>`).join('') || '<div class="err">Ağ bağlantısı bulunamadı</div>';
      const md = info.mdns.enabled
        ? `<div class="url">🔗 <a href="${info.mdns.url}" target="_blank">${info.mdns.url}</a> <span class="small ${info.mdns.active ? 'muted' : 'warn'}">${info.mdns.active ? '(mDNS)' : '(mDNS başlatılamadı' + (info.mdns.error ? ': ' + esc(info.mdns.error) : '') + ')'}</span></div>` : '';
      $('#sys-urls').innerHTML = urls + md;
      const d = info.disk, usedPct = (d.used / d.total) * 100;
      $('#sys-disk').innerHTML = `<div>Disk: <b>${fmtSize(d.free)}</b> boş / ${fmtSize(d.total)}</div>
        <div class="diskbar"><div style="width:${usedPct.toFixed(1)}%;background:${usedPct > 90 ? 'var(--danger)' : usedPct > 75 ? 'var(--warn)' : 'var(--accent)'}"></div></div>
        <div class="small muted">Medya kütüphanesi: ${info.library_count} dosya, ${fmtSize(info.library_size)}</div>`;
      const up = info.uptime, rows = [
        ['Bilgisayar adı', info.hostname], ['Sürüm', info.version],
        ['Sunucu çalışma süresi', `${Math.floor(up / 3600)} sa ${Math.floor((up % 3600) / 60)} dk`],
        ['ffmpeg (dönüştürme)', info.ffmpeg ? '✓ kurulu' : '✗ yok — MKV/AVI dönüştürülemez'],
        ['LibreOffice (sunum → video)', info.slides && info.slides.libreoffice ? '✓ kurulu' : '✗ yok — PPTX çevrilemez (PDF yüklenebilir)'],
        ['PyMuPDF (slayt görüntüleri)', info.slides && info.slides.pymupdf ? '✓ kurulu' : "✗ yok — 'pip install pymupdf'"],
        ['Veri klasörü', info.data_dir],
      ];
      $('#sys-info').innerHTML = rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('');
    } catch (e) { toast('Sistem bilgisi alınamadı: ' + e.message, 'err'); }
    renderPlayerInfo();
    loadLogs();
    if ($('#tab-sistem').classList.contains('on')) sysTimer = setTimeout(loadSystem, 15000);
  }
  async function loadLogs() {
    try {
      const txt = await api('GET', `/api/logs?name=${$('#log-name').value}&lines=400`);
      const pre = $('#log-view');
      const atBottom = pre.scrollTop + pre.clientHeight >= pre.scrollHeight - 30;
      pre.textContent = txt;
      if (atBottom) pre.scrollTop = pre.scrollHeight;
    } catch (e) { $('#log-view').textContent = 'Log okunamadı: ' + e.message; }
  }
  $('#log-refresh').onclick = loadLogs;
  $('#log-name').onchange = loadLogs;

  connect();
})();
