/* KioskSign oynatıcı — iki katmanlı (çift tampon) kesintisiz oynatma.
 * Bir katman oynarken diğeri sıradaki öğeyi önceden yükler; geçişte kısa çapraz geçiş yapılır.
 */
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const QS = new URLSearchParams(location.search);
  const IS_MAIN = QS.get('main') === '1';
  const SCR_ID = (QS.get('screen') || 'main').replace(/[^\w-]/g, '').slice(0, 20) || 'main';   // çoklu ekran kimliği
  const IS_PREVIEW = QS.get('preview') === '1';   // panel içindeki canlı önizleme
  if (!IS_PREVIEW) document.body.classList.add('kiosk');
  const FADE_MS = 350;
  const SCREEN = document.getElementById('screen');

  const layers = [0, 1].map((i) => {
    const el = document.getElementById('L' + i);
    return { el, video: el.querySelector('video'), img: el.querySelector('img'), menu: el.querySelector('.mnhost'), info: el.querySelector('.ifhost'), item: null, key: '', failed: false };
  });

  let state = null;
  let playlist = [];
  let active = 0;
  let curIndex = -1;
  let curUid = null;
  let token = 0;               // her geçişte artar; eski zamanlayıcıları geçersiz kılar
  let paused = false;
  let emergencyOn = false;
  let forcedMute = false;
  let idleShown = false;
  let started = false;
  let errorStreak = 0;
  let fadeUntil = 0;
  let ws = null;
  let previewMuted = IS_PREVIEW && QS.get('sound') !== '1';
  const draftTickers = { ticker: null, ticker2: null };
  // takvimli yayın
  let normalList = [];
  let runList = null, runInfo = null;
  let run = null;               // {key, name, mode, pending, saved}
  const doneKeys = new Set();      // önizlemede kaydedilmemiş kayan yazı taslağı
  const image = { timer: null, start: 0, remaining: 0 };
  const stall = { t: -1, count: 0 };

  // ------------------------------------------------------------ yardımcılar
  const send = (msg) => { if (!IS_PREVIEW && ws && ws.readyState === 1) ws.send(JSON.stringify(msg)); };
  const mediaUrl = (m) => '/media/' + encodeURIComponent(m.filename);
  const itemKey = (it) => it.uid + '|' + it.media.filename;
  const curLayer = () => layers[active];
  const otherLayer = () => layers[1 - active];
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  function resolvePlaylist() {
    const media = state.media || {};
    const ready = (p) => p.media && p.media.status === 'ready';
    normalList = (state.playlist || [])
      .map((p) => ({ uid: p.uid, duration: p.duration, media: media[p.media_id] }))
      .filter(ready);
    const R = state.schedule_run;
    runList = null; runInfo = null;
    if (R && !doneKeys.has(R.key)) {
      const base = (R.items || []).map((p, i) => ({ i, duration: p.duration, media: media[p.media_id], run: true })).filter(ready);
      const rounds = R.play === 'until' ? 1 : Math.max(1, Number(R.count) || 1);
      const items = [];
      for (let k = 0; k < rounds; k++) base.forEach((it) => items.push({ ...it, uid: `run-${R.key}-${k}-${it.i}` }));
      if (items.length) { runList = items; runInfo = R; }
    }
  }

  function imageMs(it) {
    const menuSec = it.media.kind === 'menu' ? Number(state.menu && state.menu.slide_seconds)
      : it.media.kind === 'info' ? Number(state.info && state.info.slide_seconds) : 0;
    const d = Number(it.duration) || menuSec || Number(state.player.default_image_duration) || 10;
    return Math.max(1, d) * 1000;
  }

  function applyAudio(v) {
    v.volume = clamp(Number(state?.player?.volume ?? 0.8), 0, 1);
    v.muted = !!state?.player?.muted || forcedMute || previewMuted;
  }

  function resetVideo(v) {
    try { v.pause(); } catch (e) { /* yok say */ }
    v.removeAttribute('src');
    delete v.dataset.src;
    try { v.load(); } catch (e) { /* yok say */ }
  }

  function load(layer, item) {
    layer.item = item;
    layer.key = itemKey(item);
    layer.failed = false;
    const m = item.media, v = layer.video, img = layer.img;
    layer.menu.style.display = m.kind === 'menu' ? 'block' : 'none';
    layer.info.style.display = m.kind === 'info' ? 'flex' : 'none';
    if (m.kind === 'info') {                         // tam ekran bilgi slaytı
      resetVideo(v);
      v.style.display = 'none';
      img.style.display = 'none';
      img.removeAttribute('src');
      layer.info._sig = null;
      if (window.InfoBox) window.InfoBox.renderFull(layer.info, state);
    } else if (m.kind === 'menu') {                         // yemek listesi: HTML ile çizilir, dosya yok
      resetVideo(v);
      v.style.display = 'none';
      img.style.display = 'none';
      img.removeAttribute('src');
      window.ScreenMenu.reset(layer.menu);
      window.ScreenMenu.render(layer.menu, state.menu || {});
    } else if (m.kind === 'video') {
      img.style.display = 'none';
      img.removeAttribute('src');
      v.style.display = 'block';
      const url = mediaUrl(m);
      if (v.dataset.src === url) {
        try { v.pause(); v.currentTime = 0; } catch (e) { /* yok say */ }
      } else {
        v.dataset.src = url;
        v.src = url;
        v.load();
      }
    } else {
      resetVideo(v);
      v.style.display = 'none';
      img.style.display = 'block';
      img.src = mediaUrl(m);
    }
  }

  function safePlay(v) {
    applyAudio(v);
    const p = v.play();
    if (p && p.catch) {
      p.catch((err) => {
        // Normal tarayıcıda (kiosk bayrağı olmadan) sesli otomatik oynatma engellenir:
        // sessiz oynat ve kullanıcıdan bir tıklama iste.
        if (err && err.name === 'NotAllowedError' && !v.muted) {
          forcedMute = true;
          $('#sound-hint').style.display = 'block';
          v.muted = true;
          v.play().catch(() => {});
        }
      });
    }
  }

  // ------------------------------------------------------------ resim zamanlayıcısı
  function clearImageTimer() {
    if (image.timer) clearTimeout(image.timer);
    image.timer = null; image.remaining = 0;
  }
  function resumeImageTimer() {
    if (image.timer || image.remaining <= 0) return;
    image.start = Date.now();
    const my = token;
    image.timer = setTimeout(() => { image.timer = null; if (my === token) next(); }, image.remaining);
  }
  function pauseImageTimer() {
    if (!image.timer) return;
    clearTimeout(image.timer);
    image.timer = null;
    image.remaining -= Date.now() - image.start;
  }
  function startImageTimer(ms) {
    clearImageTimer();
    image.remaining = ms;
    if (!paused && !emergencyOn) resumeImageTimer();
  }

  // ------------------------------------------------------------ oynatma akışı
  function startIndex(idx) {
    const my = ++token;
    clearImageTimer();
    stall.t = -1; stall.count = 0;
    if (!playlist.length) { goIdle(); return; }
    showIdle(false);
    idx = ((idx % playlist.length) + playlist.length) % playlist.length;
    const item = playlist[idx];
    const layer = otherLayer();
    const prev = curLayer();
    if (layer.key !== itemKey(item) || layer.failed) load(layer, item);
    active = layers.indexOf(layer);
    curIndex = idx;
    curUid = item.uid;

    let shown = false;
    const show = () => {
      if (shown || my !== token) return;
      shown = true;
      fadeUntil = Date.now() + FADE_MS + 60;
      layer.el.classList.add('active');
      prev.el.classList.remove('active');
      renderInfo();
      setTimeout(() => {
        if (my !== token) return;
        try { prev.video.pause(); } catch (e) { /* yok say */ }
        prepareNext();
      }, FADE_MS + 80);
    };

    if (item.media.kind === 'video') {
      const v = layer.video;
      try { if (v.currentTime > 0.05) v.currentTime = 0; } catch (e) { /* yok say */ }
      v.addEventListener('playing', show, { once: true });
      setTimeout(show, 1500);                 // 'playing' gelmezse yine de göster
      if (!paused && !emergencyOn) safePlay(v); else show();
    } else if (item.media.kind === 'menu' || item.media.kind === 'info') {
      requestAnimationFrame(() => {
        if (my !== token) return;
        if (item.media.kind === 'menu') window.ScreenMenu.render(layer.menu, state.menu || {});
        else if (window.InfoBox) window.InfoBox.renderFull(layer.info, state);
        show(); startImageTimer(imageMs(item));
      });
    } else {
      layer.img.decode()
        .then(() => { if (my !== token) return; show(); startImageTimer(imageMs(item)); })
        .catch(() => { if (my === token) onError(layer, 'Görsel yüklenemedi'); });
    }
    send({ type: 'now_playing', uid: item.uid, media_id: item.media.id, name: item.media.original_name, index: idx, run: !!item.run });
    sendStatus();
  }

  function next() {
    if (run && run.pending) {               // "mevcut video bitince" başlayan takvim
      const n = normalList.length ? (curIndex + 1) % normalList.length : 0;
      run.pending = false;
      run.saved = normalList[n] ? { uid: normalList[n].uid, index: n, time: 0 } : null;
      playlist = runList;
      startIndex(0);
      return;
    }
    if (run && run.mode !== 'until' && curIndex + 1 >= playlist.length) { finishRun(); return; }
    startIndex(curIndex + 1);
  }

  // ------------------------------------------------------------ takvimli yayın
  function savePos() {
    if (curUid === null || idleShown || String(curUid).startsWith('run-')) return null;
    const l = curLayer();
    return { uid: curUid, index: curIndex, time: l.item && l.item.media.kind === 'video' ? l.video.currentTime : 0 };
  }
  function beginRun() {
    const saved = run ? run.saved : savePos();
    run = { key: runInfo.key, name: runInfo.name, mode: runInfo.play, saved, pending: false };
    const playingNormal = curUid !== null && !idleShown && !String(curUid).startsWith('run-');
    if (runInfo.start_mode === 'after_current' && playingNormal) {
      run.pending = true;
      playlist = normalList;
      sendStatus();
      return;
    }
    playlist = runList;
    startIndex(0);
  }
  function endRun() {
    const saved = run && run.saved, wasPending = run && run.pending;
    run = null;
    playlist = normalList;
    if (wasPending) {
      const i = playlist.findIndex((p) => p.uid === curUid);
      if (i >= 0) { curIndex = i; prepareNext(); sendStatus(); return; }
    }
    if (!playlist.length) { curUid = null; curIndex = -1; goIdle(); return; }
    let idx = saved ? playlist.findIndex((p) => p.uid === saved.uid) : -1;
    if (idx >= 0) {
      if (saved.time > 1) syncSeek = Math.max(0, saved.time - 0.5);   // kesildiği saniyeden devam
    } else {
      idx = clamp(saved ? saved.index : (Number(state.player.resume_index) || 0), 0, playlist.length - 1);
    }
    startIndex(idx);
  }
  function finishRun() {
    const key = run.key;
    doneKeys.add(key);
    send({ type: 'schedule_done', key });
    runList = null; runInfo = null;
    endRun();
  }
  const prevItem = () => startIndex(curIndex - 1);

  function prepareNext() {
    if (!playlist.length || idleShown || Date.now() < fadeUntil) return;
    const nxt = playlist[(curIndex + 1) % playlist.length];
    const layer = otherLayer();
    if (layer.key === itemKey(nxt) && !layer.failed) return;
    load(layer, nxt);
  }

  function goIdle(msg) {
    token++;
    clearImageTimer();
    layers.forEach((l) => {
      l.el.classList.remove('active');
      resetVideo(l.video);
      l.img.removeAttribute('src');
      l.item = null; l.key = ''; l.failed = false;
    });
    showIdle(true, msg);
    sendStatus();
  }

  function showIdle(on, msg) {
    idleShown = on;
    $('#idle').style.display = on ? 'flex' : 'none';
    $('#idle-msg').textContent = msg || 'Çalma listesi boş — yönetim panelinden içerik ekleyin';
    if (on) loadInfo();
  }

  function onError(layer, why) {
    layer.failed = true;
    const name = layer.item ? layer.item.media.original_name : '?';
    send({ type: 'error', message: why + ': ' + name });
    errorStreak++;
    if (errorStreak >= Math.max(1, playlist.length)) {
      goIdle('Oynatılabilir içerik bulunamadı — 10 sn sonra yeniden denenecek');
      const my = token;
      setTimeout(() => { if (my === token) { errorStreak = 0; startIndex(curIndex + 1); } }, 10000);
      return;
    }
    const my = token;
    setTimeout(() => { if (my === token) next(); }, 400);
  }

  layers.forEach((layer) => {
    layer.video.addEventListener('ended', () => {
      if (layer === curLayer() && layer.item && !idleShown) { errorStreak = 0; next(); }
    });
    layer.video.addEventListener('playing', () => { if (layer === curLayer()) errorStreak = 0; });
    layer.video.addEventListener('error', () => {
      if (!layer.item || !layer.video.dataset.src) return;
      if (layer === curLayer() && !idleShown) onError(layer, 'Video oynatılamadı');
      else layer.failed = true;
    });
  });

  // Takılma bekçisi: video 20 sn ilerlemezse sonrakine geç
  setInterval(() => {
    const layer = curLayer();
    if (idleShown || !layer.item || layer.item.media.kind !== 'video' || paused || emergencyOn) {
      stall.count = 0; stall.t = -1; return;
    }
    const t = layer.video.currentTime;
    if (Math.abs(t - stall.t) < 0.01) {
      if (++stall.count >= 4) {
        stall.count = 0;
        send({ type: 'error', message: 'Video takıldı, sonrakine geçiliyor: ' + layer.item.media.original_name });
        layer.failed = true;
        next();
      }
    } else { stall.count = 0; stall.t = t; }
  }, 5000);

  function setPaused(p) {
    paused = p;
    const layer = curLayer();
    if (layer.item && !idleShown) {
      const hold = paused || emergencyOn;
      if (layer.item.media.kind === 'video') {
        if (hold) layer.video.pause(); else safePlay(layer.video);
      } else if (hold) pauseImageTimer(); else resumeImageTimer();
    }
    sendStatus();
  }

  // ------------------------------------------------------------ durum (sunucudan)
  function onState(s) {
    state = s;
    resolvePlaylist();
    applyDisplay();
    applyLogo();
    applyTicker(false);
    applyEmergency();
    layers.forEach((l) => applyAudio(l.video));
    refreshMenus();
    renderInfo();

    if (!started) {
      started = true;
      if (state.player.show_ip_on_start && !IS_PREVIEW) showInfo(30000);
    }
    const wantKey = runList ? runInfo.key : null;
    if (wantKey !== (run ? run.key : null)) {
      if (wantKey) beginRun(); else endRun();
      return;
    }
    playlist = run && !run.pending ? runList : normalList;
    if (!playlist.length) {
      curUid = null; curIndex = -1;
      if (!idleShown || layers.some((l) => l.item)) goIdle();
      return;
    }
    if (curUid === null) {
      const r = Number(state.player.resume_index) || 0;
      startIndex(r < playlist.length ? r : 0);
      state.player.resume_index = 0;   // yalnızca ilk açılışta kaldığı yerden devam
      return;
    }
    const idx = playlist.findIndex((p) => p.uid === curUid);
    if (idx === -1) { startIndex(clamp(curIndex, 0, playlist.length - 1)); return; }
    if (idleShown || itemKey(playlist[idx]) !== curLayer().key) { startIndex(idx); return; }
    curIndex = idx;
    prepareNext();
  }

  function renderInfo() {
    const box = document.getElementById('infobox');
    if (!box || !window.InfoBox || !state) return;
    // Tam ekran bilgi slaytı ekrandayken köşe kutusu gösterilmez (aynı bilgi zaten tam ekran)
    const fullShown = layers.some((l) => l.el.classList.contains('active') && l.item && l.item.media.kind === 'info');
    if (fullShown) { window.InfoBox.render(box, { info: { enabled: false } }, SCREEN); return; }
    window.InfoBox.render(box, state, SCREEN);
  }
  window.addEventListener('resize', () => { const b = document.getElementById('infobox'); if (b) b._sig = null; renderInfo(); });

  // Yemek listesi değişince / gün değişince açık katmanlardaki menüyü yeniden çiz
  function refreshMenus() {
    if (!state || !window.ScreenMenu) return;
    layers.forEach((l) => {
      if (!l.item) return;
      if (l.item.media.kind === 'menu') window.ScreenMenu.render(l.menu, state.menu || {});
      else if (l.item.media.kind === 'info' && window.InfoBox) window.InfoBox.renderFull(l.info, state);
    });
  }
  setInterval(refreshMenus, 60000);

  function onCmd(m) {
    switch (m.cmd) {
      case 'next': errorStreak = 0; next(); break;
      case 'prev': prevItem(); break;
      case 'play': setPaused(false); break;
      case 'pause': setPaused(true); break;
      case 'toggle': setPaused(!paused); break;
      case 'restart': startIndex(curIndex); break;
      case 'goto': {
        const i = playlist.findIndex((p) => p.uid === m.uid);
        if (i >= 0) startIndex(i);
        break;
      }
      case 'reload': location.reload(); break;
      case 'identify': showInfo(20000); break;
      default: break;
    }
  }


  // ------------------------------------------------------------ önizleme modu
  // Önizleme kendi başına oynar ama ana yayın ekranının durumunu (öğe, konum, duraklatma) takip eder.
  function followMain(st) {
    const mine = st && st.screens && st.screens[SCR_ID];
    const s = mine && mine.kiosk && mine.status;
    if (!s || !state || !playlist.length) return;
    if (s.paused !== paused) setPaused(!!s.paused);
    if (s.idle || !s.uid) return;
    if (s.uid !== curUid) {
      const i = playlist.findIndex((p) => p.uid === s.uid);
      if (i < 0) return;
      // Önizleme bir öğeyi ana ekrandan birkaç ms önce bitirdiyse geri dönme
      const nextUid = playlist[(i + 1) % playlist.length].uid;
      if (nextUid === curUid && s.duration && s.duration - s.position < 4) return;
      startIndex(i);
      syncSeek = s.position + 0.6;
      return;
    }
    const layer = curLayer();
    if (layer.item && layer.item.media.kind === 'video' && !idleShown) {
      const target = s.position + 0.25;
      if (Math.abs(layer.video.currentTime - target) > 2) { try { layer.video.currentTime = target; } catch (e) { /* yok say */ } }
    }
  }
  let syncSeek = null;
  layers.forEach((l) => l.video.addEventListener('playing', () => {
    if (syncSeek != null && l === curLayer()) { const t = syncSeek; syncSeek = null; try { if (t > 1) l.video.currentTime = t; } catch (e) { /* yok say */ } }
  }));

  window.addEventListener('message', (e) => {
    if (e.origin !== location.origin || !e.data) return;
    const d = e.data;
    if (d.type === 'sound') {
      previewMuted = !d.on;
      if (d.on) { forcedMute = false; $('#sound-hint').style.display = 'none'; }
      layers.forEach((l) => applyAudio(l.video));
      const v = curLayer().video;
      if (d.on && !v.paused) v.play().catch(() => {});
    } else if (d.type === 'ticker-draft') {
      draftTickers[d.which === 'ticker2' ? 'ticker2' : 'ticker'] = d.ticker || null;
      if (state) applyTicker(true);
    }
  });
  if (IS_PREVIEW) {
    document.addEventListener('dblclick', () => {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      else document.documentElement.requestFullscreen().catch(() => {});
    });
  }

  // ------------------------------------------------------------ ekran alanı
  let lastScreenKey = '';
  function applyDisplay() {
    const D = state.display || {};
    const W = window.innerWidth, H = window.innerHeight;
    const pct = (v) => clamp(Number(v) || 0, 0, 30) / 100;
    const l = W * pct(D.margin_left), r = W * pct(D.margin_right);
    const t = H * pct(D.margin_top), b = H * pct(D.margin_bottom);
    const aw = Math.max(50, W - l - r), ah = Math.max(50, H - t - b);
    const rot = [90, 180, 270].includes(Number(D.rotation)) ? Number(D.rotation) : 0;
    const swap = rot === 90 || rot === 270;
    const w = swap ? ah : aw, h = swap ? aw : ah;
    Object.assign(SCREEN.style, {
      width: w + 'px', height: h + 'px', left: (l + aw / 2 - w / 2) + 'px', top: (t + ah / 2 - h / 2) + 'px',
      transform: rot ? `rotate(${rot}deg)` : 'none',
    });
    document.body.style.background = D.bg || '#000';
    const fit = ['contain', 'cover', 'fill'].includes(D.fit) ? D.fit : 'contain';
    layers.forEach((L) => { L.video.style.objectFit = fit; L.img.style.objectFit = fit; });
    $('#testpattern').classList.toggle('on', !!D.test_pattern);
    $('#tp-res').textContent = `Yayın alanı ${Math.round(w)}×${Math.round(h)} px · pencere ${W}×${H} · ekran ${window.screen.width}×${window.screen.height} · ölçek ${window.devicePixelRatio}`;
    const key = [w, h, rot].join();
    if (key !== lastScreenKey) { lastScreenKey = key; applyTicker(true); setTimeout(refreshMenus, 50); }
  }

  // ------------------------------------------------------------ katmanlar
  function applyLogo() {
    const L = state.logo || {};
    const el = $('#logo');
    if (!L.enabled || !L.file) { el.style.display = 'none'; return; }
    const src = '/logo/' + encodeURIComponent(L.file);
    if (el.getAttribute('src') !== src) el.src = src;
    el.className = L.position || 'top-right';
    el.style.width = (Number(L.size) || 12) + 'cqw';
    el.style.opacity = L.opacity ?? 1;
    document.documentElement.style.setProperty('--m', (L.margin ?? 2) + 'cqw');
    el.style.display = 'block';
  }

  function hexToRgba(hex, a) {
    const h = String(hex || '#000000').replace('#', '');
    const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h.slice(0, 6), 16) || 0;
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  }
  const escHtml = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const COLOR_RE = /^#[0-9a-fA-F]{3,8}$/;
  // Basit biçimlendirme: **kalın**  ve  [#ff0000]renkli metin[/]
  // {saat} {tarih} yer tutucuları: saniyede bir güncellenir (bkz. tickTickerClock)
  const timeStr = () => new Date().toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  const dateStr = () => new Date().toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', weekday: 'long' });
  function markup(text, color) {
    let h = escHtml(text)
      .replace(/\{saat\}/gi, () => `<span class="lv-time">${timeStr()}</span>`)
      .replace(/\{tarih\}/gi, () => `<span class="lv-date">${dateStr()}</span>`)
      .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
      .replace(/\[(#[0-9a-fA-F]{3,8})\](.+?)\[\/\]/g, '<span style="color:$1">$2</span>');
    if (color && COLOR_RE.test(color)) h = `<span style="color:${color}">${h}</span>`;
    return h;
  }
  const FONTS = {
    sans: '"Segoe UI", Roboto, "Noto Sans", "DejaVu Sans", Arial, sans-serif',
    serif: 'Georgia, "Times New Roman", "DejaVu Serif", "Noto Serif", serif',
    mono: 'Consolas, "DejaVu Sans Mono", "Liberation Mono", monospace',
    condensed: '"Arial Narrow", "Roboto Condensed", "Liberation Sans Narrow", "DejaVu Sans Condensed", sans-serif-condensed, sans-serif',
    rounded: '"Segoe UI Rounded", "Arial Rounded MT Bold", Nunito, "Varela Round", "Comfortaa", sans-serif',
    display: 'Impact, "Anton", "Bebas Neue", "Arial Black", "DejaVu Sans", sans-serif',
  };
  // Otomatik mesajlar: saat + hava durumu (isteğe bağlı olarak her N dakikada bir, N sn görünür)
  function autoMsgs(T, now) {
    if (!(T.auto_time || T.auto_weather)) return [];
    const every = (Number(T.auto_every) || 0) * 60000;
    if (every > 0 && (now % every) >= Math.max(5, Number(T.auto_for) || 30) * 1000) return [];
    const out = [];
    if (T.auto_time) out.push({ id: 'auto-time', text: 'Saat {saat} · {tarih}' });
    const w = state && state.info_data && state.info_data.weather;
    if (T.auto_weather && w && w.temp != null && window.InfoBox) {
      const city = (state.info && state.info.city && state.info.city.name) || '';
      const [d0] = window.InfoBox.wmo(w.code);
      let txt = `${city} ${Math.round(w.temp)}°C, ${d0}`;
      const tm = w.days && w.days[1];
      if (tm) txt += ` · Yarın ${Math.round(tm.tmax)}°/${Math.round(tm.tmin)}° ${window.InfoBox.wmo(tm.code)[0]}`;
      out.push({ id: 'auto-weather', text: txt });
    }
    return out;
  }
  function inWindow(m, now) {
    if (m.start) { const t = new Date(m.start).getTime(); if (isFinite(t) && now < t) return false; }
    if (m.end) { const t = new Date(m.end).getTime(); if (isFinite(t) && now > t) return false; }
    return true;
  }
  function textShadow(T) {
    const parts = [];
    const w = Number(T.outline_width) || 0;
    if (w > 0) {
      const c = T.outline_color || '#000';
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2;
        parts.push(`${(Math.cos(a) * w).toFixed(2)}px ${(Math.sin(a) * w).toFixed(2)}px 0 ${c}`);
      }
    }
    if (T.shadow) parts.push('0 .06em .18em rgba(0,0,0,.75)');
    return parts.join(',') || 'none';
  }

  // İki bağımsız kayan yazı: #ticker (1) ve #ticker2 (2). İkisi de görünürse aynı kenarda üst üste dizilir.
  function mkTk(id, key) {
    const box = $('#' + id);
    return { key, box, track: box.querySelector('.tk-track'), view: box.querySelector('.tk-view'),
      label: box.querySelector('.tk-label'), clock: box.querySelector('.tk-clock'), st: { key: '', anim: null, rot: null, i: 0 } };
  }
  const TK = [mkTk('ticker', 'ticker'), mkTk('ticker2', 'ticker2')];
  TK.forEach((I) => { I.pop = document.createElement('div'); I.pop.className = 'tkpop'; SCREEN.appendChild(I.pop); });

  // Etiket/saat alanının yanında açılan küçük kutu: her N dakikada bir, N sn boyunca saat ve/veya hava durumu
  function popKind(T, now) {
    const clockPop = !!(T.clock_enabled && T.clock_where === 'popup');   // sabit saat yerine açılır kutuda
    if (!T.enabled || !(T.popup_enabled || clockPop)) return null;
    const every = Math.max(1, Number(T.popup_every) || 5) * 60000, dur = Math.max(3, Number(T.popup_for) || 10) * 1000;
    const ph = now % every;
    if (ph >= dur) return null;
    const haveW = !!(state && state.info_data && state.info_data.weather && state.info_data.weather.temp != null);
    const content = !T.popup_enabled ? 'time' : (clockPop && T.popup_content === 'weather' ? 'both' : T.popup_content);
    let kinds = content === 'time' ? ['time'] : content === 'weather' ? ['weather'] : ['time', 'weather'];
    kinds = kinds.filter((k) => k !== 'weather' || haveW);
    if (!kinds.length) return null;
    return kinds[Math.min(kinds.length - 1, Math.floor(ph / (dur / kinds.length)))];
  }
  function popHtml(kind) {
    if (kind === 'time') return `<div><span class="big lv-time">${timeStr()}</span><small class="lv-date">${dateStr()}</small></div>`;
    const w = state.info_data.weather, IB = window.InfoBox;
    const [desc, ic] = IB.wmo(w.code);
    const city = (state.info && state.info.city && state.info.city.name) || '';
    const tm = w.days && w.days[1];
    const next = tm ? ` · Yarın ${Math.round(tm.tmax)}°/${Math.round(tm.tmin)}°` : '';
    return `${IB.icon(ic, 'tp-ic')}<div><span class="big">${Math.round(w.temp)}°C</span> ${escHtml(desc)}<small>${escHtml(city)}${next}</small></div>`;
  }
  function tickPopups() {
    const now = Date.now();
    TK.forEach((I) => {
      const T = cfgOf(I), pop = I.pop;
      const kind = I.box.style.display === 'none' ? null : popKind(T, now);
      if (!kind) { pop.classList.remove('on'); pop._k = null; return; }
      const top = T.position === 'top', gap = 6;
      const st = pop.style;
      st.fontFamily = I.box.style.fontFamily; st.fontSize = `calc(${I.box.style.fontSize || '4.5cqh'} * .8)`;
      st.background = T.label_bg || '#d10000'; st.color = T.label_color || '#fff';
      const mx = Number(T.margin_x) || 0;
      if (T.popup_side === 'left') { st.left = mx + 'cqw'; st.right = 'auto'; } else { st.right = mx + 'cqw'; st.left = 'auto'; }
      if (top) { st.top = (I.box.offsetTop + I.box.offsetHeight + gap) + 'px'; st.bottom = 'auto'; }
      else { st.bottom = (SCREEN.clientHeight - I.box.offsetTop + gap) + 'px'; st.top = 'auto'; }
      pop.classList.toggle('top-anchor', top);
      if (pop._k !== kind) { pop._k = kind; pop.innerHTML = popHtml(kind); }
      pop.classList.add('on');
    });
  }
  setInterval(tickPopups, 1000);
  const cfgOf = (I) => draftTickers[I.key] || (state && state[I.key]) || {};
  function stopTicker(I) {
    if (I.st.anim) I.st.anim.cancel();
    if (I.st.rot) clearInterval(I.st.rot);
    I.st.anim = null; I.st.rot = null;
  }
  function place(I, top, offCqh, extraPx) {
    const st = I.box.style, v = extraPx ? `calc(${offCqh}cqh + ${extraPx}px)` : offCqh + 'cqh';
    st.top = top ? v : 'auto'; st.bottom = top ? 'auto' : v;
    I.box.classList.toggle('top', top); I.box.classList.toggle('bottom', !top);
  }
  // Kenar boşluğu hesabı: ikisi de görünürse yazı 2, yazı 1'in bulunduğu kenara dizilir
  function restack() {
    TK.forEach((I) => { const T = cfgOf(I); place(I, T.position === 'top', Number(T.offset) || 0, 0); });
    if (TK.every((I) => I.box.style.display === 'flex')) {
      const T1 = cfgOf(TK[0]), T2 = cfgOf(TK[1]);
      const top = T1.position === 'top', edge = T2.stack === 'edge';
      const inner = edge ? TK[1] : TK[0], outer = edge ? TK[0] : TK[1];
      const off = Number(cfgOf(inner).offset) || 0;
      place(inner, top, off, 0);
      place(outer, top, off, inner.box.offsetHeight);
    }
  }
  function setTickerVars() {
    restack();
    const r = document.documentElement.style;
    let tb = 0, tt = 0;
    TK.forEach((I) => {
      if (I.box.style.display === 'none') return;
      if (I.box.classList.contains('top')) tt = Math.max(tt, I.box.offsetTop + I.box.offsetHeight);   // offsetTop: döndürmeden etkilenmez
      else tb = Math.max(tb, Math.max(0, SCREEN.clientHeight - I.box.offsetTop));
    });
    r.setProperty('--tb', tb + 'px'); r.setProperty('--tt', tt + 'px');
    if (typeof refreshMenus === 'function') refreshMenus();
  }
  function applyTicker(force) {
    TK.forEach((I) => applyOne(I, force));
    setTickerVars();
  }

  function applyOne(I, force) {
    const T = cfgOf(I);
    const { box, track, view, label, clock } = I;
    const tk = I.st;
    const now = Date.now();
    const msgs = autoMsgs(T, now).concat((T.messages || []).filter((m) => m.enabled !== false && (m.text || '').trim() && inWindow(m, now)));
    if (!T.enabled || !msgs.length) {
      box.style.display = 'none'; stopTicker(I); tk.key = ''; return;
    }
    const key = JSON.stringify([T, msgs.map((m) => m.id + m.text), SCREEN.clientWidth, SCREEN.clientHeight]);
    if (key === tk.key && !force) return;
    tk.key = key;
    stopTicker(I);

    const isStatic = T.mode === 'static';
    const band = ['full', 'box', 'none'].includes(T.band_style) ? T.band_style : 'full';
    const boxed = band === 'box' && isStatic;     // kutu yalnız sabit modda metne sarılır
    const top = T.position === 'top';
    box.className = ['tkbox', top ? 'top' : 'bottom', isStatic ? 'static' : 'scroll', boxed ? 'box' : ''].join(' ');
    const st = box.style;
    st.display = 'flex';
    st.fontFamily = FONTS[T.font_family] || FONTS.sans;
    st.fontSize = (Number(T.font_size) || 4.5) + 'cqh';
    st.fontWeight = T.font_weight || 600;
    st.fontStyle = T.italic ? 'italic' : 'normal';
    st.textTransform = T.uppercase ? 'uppercase' : 'none';
    st.letterSpacing = (Number(T.letter_spacing) || 0) + 'em';
    st.color = T.color || '#fff';
    st.background = band === 'none' ? 'transparent' : hexToRgba(T.bg_color, T.bg_opacity ?? 0.7);
    st.borderRadius = (Number(T.radius) || 0) + 'px';
    st.top = top ? (Number(T.offset) || 0) + 'cqh' : 'auto';
    st.bottom = top ? 'auto' : (Number(T.offset) || 0) + 'cqh';
    const mx = Number(T.margin_x) || 0;
    if (boxed) { st.left = '50%'; st.right = 'auto'; st.maxWidth = (100 - 2 * mx) + 'cqw'; }
    else { st.left = mx + 'cqw'; st.right = mx + 'cqw'; st.maxWidth = ''; }
    const bw = band === 'none' ? 0 : (Number(T.border_width) || 0);
    st.borderColor = T.border_color || '#fff';
    st.borderWidth = '0';
    if (bw) {
      if (boxed || T.radius > 0 || T.offset > 0 || mx > 0) st.borderWidth = bw + 'px';
      else if (top) st.borderBottomWidth = bw + 'px'; else st.borderTopWidth = bw + 'px';
    }
    const padN = parseFloat(T.padding);
    const pad = (isFinite(padN) ? padN : 0.3) + 'em';
    view.style.padding = `${pad} 0`;
    view.style.textShadow = textShadow(T);
    view.style.justifyContent = isStatic ? ({ left: 'flex-start', right: 'flex-end' }[T.align] || 'center') : 'flex-start';
    track.style.textAlign = T.align || 'center';
    track.style.padding = isStatic ? '0 1em' : '0';
    track.style.transform = '';
    track.style.opacity = '';

    // Etiket ve saat
    const showLabel = T.label_enabled && (T.label_text || '').trim();
    label.style.display = showLabel ? 'flex' : 'none';
    label.textContent = showLabel ? T.label_text : '';
    clock.style.display = (T.clock_enabled && T.clock_where !== 'popup') ? 'flex' : 'none';
    [label, clock].forEach((el) => { el.style.background = T.label_bg || '#d10000'; el.style.color = T.label_color || '#fff'; });
    tickTickerClock();

    if (isStatic) {
      tk.i = 0;
      const show = () => {
        const m = msgs[tk.i % msgs.length]; tk.i++;
        track.innerHTML = markup(m.text.trim(), m.color);
        const eff = T.static_effect || 'fade';
        if (eff === 'fade') track.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 450, easing: 'ease-out' });
        else if (eff === 'slide') track.animate([{ opacity: 0, transform: 'translateY(60%)' }, { opacity: 1, transform: 'translateY(0)' }], { duration: 450, easing: 'ease-out' });
        setTickerVars();
      };
      show();
      if (msgs.length > 1) tk.rot = setInterval(show, Math.max(1, Number(T.static_seconds) || 6) * 1000);
      return;
    }

    // Kayan yazı
    const sep = escHtml(T.separator ?? '   •   ').replace(/ /g, '&nbsp;');
    const unit = msgs.map((m) => markup(m.text.trim(), m.color)).join(`<span class="sep">${sep}</span>`);
    const speed = Math.max(10, Number(T.speed) || 120) * (SCREEN.clientWidth / 1920); // 1080p'ye göre ölçekli
    const toRight = T.direction === 'right';
    requestAnimationFrame(() => {
      const W = view.clientWidth;
      if (T.seamless !== false) {
        track.innerHTML = `<span class="u">${unit}<span class="sep">${sep}</span></span>`;
        const uw = track.firstChild.getBoundingClientRect().width || 1;
        const copies = Math.ceil(W / uw) + 1;
        track.innerHTML = track.innerHTML.repeat(copies);
        const frames = [{ transform: 'translateX(0)' }, { transform: `translateX(${-uw}px)` }];
        tk.anim = track.animate(toRight ? frames.reverse() : frames,
          { duration: (uw / speed) * 1000, iterations: Infinity, easing: 'linear' });
      } else {
        track.innerHTML = unit;
        const w = track.scrollWidth;
        const frames = [{ transform: `translateX(${W}px)` }, { transform: `translateX(${-w}px)` }];
        tk.anim = track.animate(toRight ? frames.reverse() : frames,
          { duration: ((W + w) / speed) * 1000, iterations: Infinity, easing: 'linear' });
      }
      setTickerVars();
    });
  }
  function tickTickerClock() {
    const ts = timeStr(), ds = dateStr();
    document.querySelectorAll('.lv-time').forEach((e) => { if (e.textContent !== ts) e.textContent = ts; });
    document.querySelectorAll('.lv-date').forEach((e) => { if (e.textContent !== ds) e.textContent = ds; });
    TK.forEach((I) => {
      const T = cfgOf(I);
      if (!T || !T.clock_enabled) return;
      const opt = { hour: '2-digit', minute: '2-digit' };
      if (T.clock_seconds) opt.second = '2-digit';
      I.clock.textContent = new Date().toLocaleTimeString('tr-TR', opt);
    });
  }
  setInterval(tickTickerClock, 1000);
  setInterval(() => { if (state) applyTicker(false); }, 10000);   // zamanlanmış ve "her N dakikada bir" mesajları
  window.addEventListener('resize', () => { if (state) applyDisplay(); });

  function applyEmergency() {
    const E = state.emergency || {};
    const el = $('#emergency');
    const on = !!E.active;
    if (on) {
      el.style.background = E.bg || '#b00020';
      el.style.color = E.color || '#fff';
      el.classList.toggle('blink', E.blink !== false);
      el.querySelector('.em-title').textContent = E.title || '';
      el.querySelector('.em-msg').textContent = E.message || '';
      el.style.display = 'flex';
    } else {
      el.style.display = 'none';
    }
    if (on !== emergencyOn) { emergencyOn = on; setPaused(paused); }
  }

  // ------------------------------------------------------------ bilgi / saat
  let infoTimer = null;
  async function loadInfo() {
    try {
      const info = await (await fetch('/api/info')).json();
      const urls = info.urls.slice();
      if (info.mdns && info.mdns.enabled) urls.push(info.mdns.url);
      const html = urls.map((u) => `<div>${u}</div>`).join('');
      $('#idle-urls').innerHTML = '<div style="opacity:.7">Yönetim paneli:</div>' + html;
      const nm = (state && (state.screen_name || (state.player && state.player.screen_name))) ? `<div style="opacity:.7">Ekran: ${String(state.screen_name || state.player.screen_name).replace(/[<>&]/g, '')}</div>` : '';
      $('#info').innerHTML = nm + '<div>Yönetim paneli adresi:</div>' + urls.map((u) => `<b>${u}</b>`).join('<br>');
    } catch (e) { /* sunucu yoksa sessizce geç */ }
  }
  async function showInfo(ms) {
    await loadInfo();
    const el = $('#info');
    el.style.display = 'block';
    clearTimeout(infoTimer);
    infoTimer = setTimeout(() => { el.style.display = 'none'; }, ms);
  }
  function tickClock() {
    const d = new Date();
    $('#idle-clock').textContent = d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
    $('#idle-date').textContent = d.toLocaleDateString('tr-TR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  }
  setInterval(tickClock, 1000); tickClock();

  // ------------------------------------------------------------ durum bildirimi
  function sendStatus() {
    const layer = curLayer();
    const it = idleShown ? null : layer.item;
    let pos = 0, dur = 0;
    if (it) {
      if (it.media.kind === 'video') {
        pos = layer.video.currentTime || 0;
        dur = isFinite(layer.video.duration) ? layer.video.duration : (it.media.duration || 0);
      } else {
        dur = imageMs(it) / 1000;
        const rem = image.timer ? image.remaining - (Date.now() - image.start) : image.remaining;
        pos = rem > 0 ? clamp(dur - rem / 1000, 0, dur) : 0;
      }
    }
    send({
      type: 'status', uid: it ? it.uid : null, media_id: it ? it.media.id : null,
      name: it ? it.media.original_name : null, kind: it ? it.media.kind : null,
      index: it ? curIndex : -1, count: playlist.length, paused, emergency: emergencyOn,
      position: pos, duration: dur, forced_mute: forcedMute, idle: idleShown,
      screen: `${window.screen.width}x${window.screen.height}`,
      viewport: `${window.innerWidth}x${window.innerHeight}`, dpr: window.devicePixelRatio,
      area: `${SCREEN.clientWidth}x${SCREEN.clientHeight}`,
      run: run && !run.pending ? { name: run.name, key: run.key } : null,
      run_pending: run && run.pending ? run.name : null,
    });
  }
  setInterval(sendStatus, 2000);

  document.addEventListener('click', () => {
    if (!forcedMute) return;
    forcedMute = false;
    $('#sound-hint').style.display = 'none';
    layers.forEach((l) => applyAudio(l.video));
  });

  // ------------------------------------------------------------ bağlantı
  let offlineTimer = null;
  function connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const role = IS_PREVIEW ? 'role=preview' : `role=player${IS_MAIN ? '&main=1' : ''}`;
    ws = new WebSocket(`${proto}://${location.host}/ws?${role}&screen=${SCR_ID}`);
    ws.onopen = () => { clearTimeout(offlineTimer); $('#offline').style.display = 'none'; sendStatus(); };
    ws.onmessage = (ev) => {
      let m;
      try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (m.type === 'state') onState(m.state);
      else if (m.type === 'cmd' && !IS_PREVIEW) onCmd(m);
      else if (m.type === 'status' && IS_PREVIEW) followMain(m.status);
    };
    ws.onclose = () => {
      ws = null;
      clearTimeout(offlineTimer);
      offlineTimer = setTimeout(() => { $('#offline').style.display = 'block'; }, 15000);
      setTimeout(connect, 2000);
    };
    ws.onerror = () => { try { ws.close(); } catch (e) { /* yok say */ } };
  }
  connect();
})();
