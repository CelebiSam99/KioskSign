/* Haftalık yemek listesi çizici — player.js ve panel.js ortak kullanır.
 *   ScreenMenu.render(hostEl, menu)   // hostEl içini çizer; aynı içerik/boyutta tekrar çağrılırsa hiçbir şey yapmaz
 *   ScreenMenu.todayIndex(menu)       // 0 = Pazartesi … 6 = Pazar, hafta dışındaysa -1
 */
(() => {
  'use strict';
  const DAYS = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];
  const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
  const THEMES = ['dark', 'light', 'green', 'warm'];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function parseDate(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
    return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
  }
  function startOfDay(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
  function todayIndex(menu, now = new Date()) {
    const ws = parseDate(menu.week_start);
    const today = startOfDay(now);
    if (ws) {
      const diff = Math.round((today - ws) / 86400000);
      return diff >= 0 && diff <= 6 ? diff : -1;
    }
    return (today.getDay() + 6) % 7;
  }
  function visibleDays(menu) {
    const days = menu.days || [];
    const has = (i) => days[i] && ((days[i].items || []).length || (days[i].note || '').trim());
    const wk = menu.weekend || 'auto';
    const out = [];
    for (let i = 0; i < 7; i++) {
      if (i < 5 || wk === 'always' || (wk === 'auto' && has(i))) out.push(i);
    }
    return out;
  }
  function weekLabel(menu) {
    const ws = parseDate(menu.week_start);
    if (!ws) return '';
    const vis = visibleDays(menu);
    const a = new Date(ws); a.setDate(a.getDate() + vis[0]);
    const b = new Date(ws); b.setDate(b.getDate() + vis[vis.length - 1]);
    const f = (d) => `${d.getDate()} ${MONTHS[d.getMonth()]}`;
    return a.getMonth() === b.getMonth() ? `${a.getDate()} – ${b.getDate()} ${MONTHS[b.getMonth()]} ${b.getFullYear()}` : `${f(a)} – ${f(b)} ${b.getFullYear()}`;
  }

  const hasContent = (menu, i) => { const d = (menu.days || [])[i]; return !!d && ((d.items || []).some((t) => String(t).trim()) || (d.note || '').trim()); };

  // Hangi günler, hangi düzenle gösterilecek?
  function plan(menu, now) {
    const vis = visibleDays(menu);
    const ti = todayIndex(menu, now);
    const view = ['focus', 'week', 'cycle'].includes(menu.view) ? menu.view : 'focus';
    if (view === 'week') return { view, shown: vis, ti };
    let pos = -1;
    if (ti >= 0) pos = vis.findIndex((i) => i >= ti);
    else if (menu.week_start && parseDate(menu.week_start) > startOfDay(now)) pos = 0;   // hafta henüz başlamadı
    if (pos < 0) return { view: 'week', shown: vis, ti, fallback: true };                // hafta bitti / hafta sonu: tüm hafta
    const tail = vis.slice(pos);
    if (view === 'cycle') return { view, shown: tail, ti };
    const count = Math.max(1, Math.min(5, parseInt(menu.days_count, 10) || 2));
    return { view, shown: tail.slice(0, count), ti };
  }

  function build(menu, now, P, page) {
    const ti = menu.highlight_today === false ? -1 : P.ti;
    const ws = parseDate(menu.week_start);
    const shown = P.view === 'cycle' ? [P.shown[page % P.shown.length]] : P.shown;
    const n = shown.length;
    const anyFood = shown.some((i) => hasContent(menu, i));
    const cols = shown.map((i) => {
      const d = (menu.days || [])[i] || { items: [], note: '' };
      let date = '';
      if (ws) { const x = new Date(ws); x.setDate(x.getDate() + i); date = `${x.getDate()} ${MONTHS[x.getMonth()]}`; }
      const items = (d.items || []).filter((t) => String(t).trim());
      const note = (d.note || '').trim();
      return `<div class="mn-day${i === ti ? ' today' : ''}">
        <div class="mn-dh"><div><div class="mn-dn">${DAYS[i]}</div>${date ? `<div class="mn-dd">${esc(date)}</div>` : ''}</div>${i === ti ? '<span class="mn-tag">BUGÜN</span>' : ''}</div>
        ${items.length ? `<ul class="mn-list">${items.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : `<div class="mn-empty">${note ? '' : 'Menü girilmedi'}</div>`}
        ${note ? `<div class="mn-note">${esc(note)}</div>` : ''}</div>`;
    }).join('');
    const wl = weekLabel(menu);
    // Bugünün kartı, yanındakilerden biraz geniş
    const tpl = P.view === 'focus' && n > 1 && shown[0] === ti ? `1.14fr repeat(${n - 1}, minmax(0, 1fr))` : `repeat(${n}, minmax(0, 1fr))`;
    const k = n === 1 ? 1.7 : n === 2 ? 1.4 : n === 3 ? 1.15 : 1;
    const dots = P.view === 'cycle' && P.shown.length > 1
      ? `<div class="mn-dots">${P.shown.map((_, j) => `<i class="${j === page % P.shown.length ? 'on' : ''}"></i>`).join('')}</div>` : '';
    return `<div class="mn-in" data-n="${n}" style="--k:${k}">
      <div class="mn-head"><div class="mn-title">${esc(menu.title || 'Haftalık Yemek Listesi')}</div>
        <div class="mn-meta">${wl ? `<div class="mn-week">${esc(wl)}</div>` : ''}${menu.subtitle ? `<div class="mn-sub">${esc(menu.subtitle)}</div>` : ''}</div></div>
      ${anyFood || shown.some((i) => (menu.days[i]?.note || '').trim())
        ? `<div class="mn-grid" style="--cols:${n};grid-template-columns:${tpl}">${cols}</div>`
        : '<div class="mn-none">Bu hafta için yemek listesi henüz girilmedi.</div>'}
      ${dots}${menu.footer ? `<div class="mn-foot">${esc(menu.footer)}</div>` : ''}</div>`;
  }

  // En uzun listeye göre yazı boyutunu küçülterek hiçbir günün taşmamasını sağlar.
  function fit(root) {
    const grid = root.querySelector('.mn-grid');
    if (!grid || !root.clientHeight) return;
    const n = +(root.querySelector('.mn-in')?.dataset.n) || 5;
    let fs = n === 1 ? 8.5 : n === 2 ? 6.6 : n === 3 ? 5.4 : n === 4 ? 4.7 : 4.2;
    const lists = [...grid.querySelectorAll('.mn-list')];
    for (let k = 0; k < 18; k++) {
      root.style.setProperty('--fs', fs.toFixed(2));
      root.style.setProperty('--gap', Math.min(3, Math.max(0.5, fs * 0.38)).toFixed(2));
      const over = lists.some((l) => l.scrollHeight > l.clientHeight + 1 || l.scrollWidth > l.clientWidth + 1);
      if (!over) break;
      fs *= 0.93;
      if (fs < 1.3) break;
    }
  }

  function render(host, menu, now = new Date()) {
    if (!host || !menu) return;
    const theme = THEMES.includes(menu.theme) ? menu.theme : 'dark';
    const P = plan(menu, now);
    const page = host._mnPage || 0;
    host._mnMenu = menu;
    // Günleri tek tek döndürme düzeni: zamanlayıcı
    const want = P.view === 'cycle' && P.shown.length > 1 ? Math.max(3, Number(menu.cycle_seconds) || 8) : 0;
    if (host._mnTimerSec !== want) {
      clearInterval(host._mnTimer); host._mnTimer = null; host._mnTimerSec = want;
      if (want) host._mnTimer = setInterval(() => { host._mnPage = (host._mnPage || 0) + 1; render(host, host._mnMenu); }, want * 1000);
    }
    const key = JSON.stringify([menu, startOfDay(now).getTime(), host.clientWidth, host.clientHeight, getComputedStyle(host).getPropertyValue('--tb'), getComputedStyle(host).getPropertyValue('--tt'), P.view === 'cycle' ? page % Math.max(1, P.shown.length) : 0]);
    if (host._mnKey === key) return;
    host._mnKey = key;
    let root = host.querySelector(':scope > .mn');
    if (!root) { host.innerHTML = '<div class="mn"></div>'; root = host.firstChild; }
    root.className = 'mn t-' + theme;
    root.innerHTML = build(menu, now, P, page);
    fit(root);
  }
  function reset(host) { if (host) { host._mnPage = 0; host._mnKey = ''; } }

  window.ScreenMenu = { render, reset, todayIndex, DAYS, MONTHS };
})();
