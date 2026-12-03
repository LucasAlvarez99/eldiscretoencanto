'use strict';
(() => {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (n) => String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, '.'); // 2700 → 2.700
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parse = (s) => new Date(s + 'T00:00:00');
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

  let data = { settings: {}, categories: [], items: [], events: [], texts: {}, config: { blocks: {} } };
  let T = {};

  fetch('/api/public')
    .then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then((d) => { data = d; init(); })
    .catch(() => { $('#carta-list').innerHTML = '<p class="empty" style="color:#6b5648">No pudimos cargar la carta. Probá recargar.</p>'; });

  function init() {
    const s = data.settings;
    T = data.texts || {};
    document.querySelectorAll('[data-t]').forEach((el) => {
      const v = T[el.dataset.t];
      if (v === undefined) return;
      el.textContent = v;
      el.hidden = !v;
    });
    const blocks = (data.config && data.config.blocks) || {};
    document.querySelectorAll('[data-block]').forEach((el) => { if (blocks[el.dataset.block] === false) el.hidden = true; });
    document.title = [s.name, T.pageTitle].filter(Boolean).join(' · ');
    if (s.tagline) $('#tagline').textContent = s.tagline;

    const maps = s.mapsUrl || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(s.address || '')}`;
    ['#navMaps', '#heroMaps', '#mapsBtn'].forEach((id) => { $(id).href = maps; });
    $('#waBtn').href = `https://wa.me/${s.whatsapp}?text=${encodeURIComponent(T.waMessage || '')}`;
    $('#igBtn').href = `https://instagram.com/${s.instagram}`;
    $('#footIg').href = `https://instagram.com/${s.instagram}`;
    $('#footIg').textContent = `@${s.instagram}`;
    $('#footPhone').textContent = s.phoneDisplay || '';
    ['#heroAddr', '#address', '#footAddr'].forEach((id) => { $(id).textContent = s.address || ''; });
    const hrs = [s.hours, s.hoursWeekend].filter(Boolean);
    if (hrs.length) { $('#hours').innerHTML = hrs.map((h) => `<span>${esc(h)}</span>`).join(''); $('#hours').hidden = false; }

    renderTicker();
    renderCarta();
    renderCalendar();
    if (blocks.feedback !== false) initFeedback();
    // El contenido cambia el alto de la página: si se llegó con #ancla, se vuelve a ubicar.
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }

  function renderTicker() {
    const words = [...String(T.ticker || '').split('\n').map((w) => w.trim()).filter(Boolean), `@${data.settings.instagram}`];
    const one = words.map((w) => `<span>${esc(w)}</span><span>✦</span>`).join('');
    $('#ticker').innerHTML = one + one + one + one;
  }

  // ---------- Carta ----------
  function renderCarta() {
    const cats = [...data.categories].sort((a, b) => a.order - b.order);
    const groups = [];
    cats.forEach((c) => {
      const items = data.items.filter((i) => i.categoryId === c.id);
      if (!items.length) return;
      const name = c.group || 'Carta';
      let g = groups.find((x) => x.name === name);
      if (!g) { g = { name, cats: [] }; groups.push(g); }
      g.cats.push({ c, items });
    });

    $('#carta-list').innerHTML = groups.map((g) => `
      <section class="group" aria-label="${esc(g.name)}">
        <h3 class="group__title">${esc(g.name)}</h3>
        <div class="group__body">${g.cats.map(({ c, items }) => subHtml(c, items)).join('')}</div>
      </section>`).join('') || '<p class="empty" style="color:#6b5648">Todavía no hay productos cargados.</p>';
  }

  function subHtml(c, items) {
    const two = !!c.altLabel;
    const head = `<div class="sub__head"><span>${esc(c.name)}</span>${two ? `<span class="col">${esc(c.mainLabel || '')}</span><span class="col">${esc(c.altLabel)}</span>` : '<span></span>'}</div>`;
    const rows = items.map((i) => {
      const off = i.available === false;
      const prices = off
        ? `<span class="price price--off">${esc(T.soldOut)}</span>`
        : `<span class="price">${fmt(i.price)}</span>${two ? `<span class="price">${i.priceAlt == null ? '' : fmt(i.priceAlt)}</span>` : ''}`;
      return `<div class="row${off ? ' row--off' : ''}">
        <div class="row__name">${esc(i.name)}${i.description ? `<small>${esc(i.description)}</small>` : ''}</div>${prices}</div>`;
    }).join('');
    const note = c.note ? `<p class="note">${String(c.note).split('\n').map((l) => `<span>${esc(l)}</span>`).join('')}</p>` : '';
    return `<div class="sub sub--${two ? 2 : 1}">${head}${rows}${note}</div>`;
  }

  // ---------- Calendario ----------
  const today = new Date();
  let view = new Date(today.getFullYear(), today.getMonth(), 1);
  let selected = null;

  function renderCalendar() {
    const byDate = {};
    data.events.forEach((e) => { (byDate[e.date] ||= []).push(e); });
    const first = new Date(view.getFullYear(), view.getMonth(), 1);
    const offset = (first.getDay() + 6) % 7; // semana desde el lunes
    const days = new Date(view.getFullYear(), view.getMonth() + 1, 0).getDate();
    const title = cap(view.toLocaleDateString('es-AR', { month: 'long' })) + ' ' + view.getFullYear();

    let cells = ['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((d) => `<div class="cal__dow">${d}</div>`).join('');
    cells += '<span></span>'.repeat(offset);
    for (let d = 1; d <= days; d++) {
      const key = `${view.getFullYear()}-${pad(view.getMonth() + 1)}-${pad(d)}`;
      const has = byDate[key];
      const cls = ['cal__day', has && 'has-event', key === ymd(today) && 'is-today', key === selected && 'is-selected'].filter(Boolean).join(' ');
      cells += `<button class="${cls}" data-day="${key}" ${has ? '' : 'disabled'} aria-label="${d}${has ? ', hay evento' : ''}">${d}</button>`;
    }
    $('#cal').innerHTML = `
      <div class="cal__head">
        <button class="cal__nav" data-nav="-1" aria-label="Mes anterior">‹</button>
        <div class="cal__title">${esc(title)}</div>
        <button class="cal__nav" data-nav="1" aria-label="Mes siguiente">›</button>
      </div>
      <div class="cal__grid">${cells}</div>`;

    $('#cal').onclick = (e) => {
      const n = e.target.closest('[data-nav]');
      if (n) { view = new Date(view.getFullYear(), view.getMonth() + Number(n.dataset.nav), 1); selected = null; return renderCalendar(); }
      const d = e.target.closest('[data-day]');
      if (d && !d.disabled) { selected = selected === d.dataset.day ? null : d.dataset.day; renderCalendar(); }
    };
    renderEvents();
  }

  function seatsHtml(e) {
    if (e.capacity == null) return '';
    const left = Math.max(0, e.capacity - (e.reserved || 0));
    if (left === 0) return `<p class="ev__seats ev__seats--out">${esc(T.eventsSoldOut)}</p>`;
    const d = parse(e.date).toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' });
    const msg = `¡Hola! Quiero reservar para "${e.title}" (${d}${e.time ? ' ' + e.time + ' hs' : ''}).`;
    const wa = `https://wa.me/${data.settings.whatsapp}?text=${encodeURIComponent(msg)}`;
    return `<p class="ev__seats">${left === 1 ? 'Queda 1 lugar' : `Quedan ${left} lugares`} · cupos limitados</p>
      <a class="btn btn--small ev__book" href="${wa}" target="_blank" rel="noopener">${esc(T.eventsBook)}</a>`;
  }

  function renderEvents() {
    let list; let title;
    if (selected) {
      list = data.events.filter((e) => e.date === selected);
      title = cap(parse(selected).toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' }));
    } else {
      list = data.events.filter((e) => e.date >= ymd(today));
      title = T.eventsUpcoming;
    }
    $('#eventsTitle').textContent = title;
    $('#eventsList').innerHTML = list.length
      ? list.map((e) => {
          const d = parse(e.date);
          return `<article class="ev">
            <div class="ev__date"><span class="ev__day">${d.getDate()}</span><span class="ev__mon">${esc(d.toLocaleDateString('es-AR', { month: 'short' }).replace('.', ''))}</span></div>
            <div>
              <h4>${esc(e.title)}</h4>
              <div class="ev__meta">${esc(cap(d.toLocaleDateString('es-AR', { weekday: 'long' })))}${e.time ? ` · ${esc(e.time)} hs` : ''}</div>
              ${e.description ? `<p>${esc(e.description)}</p>` : ''}
              ${seatsHtml(e)}
            </div>
          </article>`;
        }).join('')
      : `<p class="empty">${esc(T.eventsEmpty)}</p>`;
  }

  // ---------- Comentarios y sugerencias ----------
  let comments = [];
  let hasMore = false;

  function commentHtml(c) {
    const when = new Date(c.createdAt).toLocaleDateString('es-AR', { day: 'numeric', month: 'long', year: 'numeric' });
    return `<article class="com">
      <p class="com__msg">${esc(c.message)}</p>
      <p class="com__by"><strong>${esc(c.name)}</strong><time datetime="${esc(c.createdAt)}">${esc(when)}</time></p>
    </article>`;
  }
  function renderComments() {
    $('#fbList').innerHTML = comments.length ? comments.map(commentHtml).join('') : `<p class="com__empty">${esc(T.fbEmpty)}</p>`;
    $('#fbMore').hidden = !hasMore;
  }
  async function loadComments() {
    $('#fbMore').disabled = true;
    try {
      const r = await fetch(`/api/comments?offset=${comments.length}`);
      if (!r.ok) throw new Error(r.status);
      const j = await r.json();
      comments = comments.concat(j.comments.filter((c) => !comments.some((x) => x.id === c.id)));
      hasMore = j.hasMore;
      renderComments();
    } catch {
      if (!comments.length) $('#fbList').innerHTML = '<p class="com__empty">No pudimos cargar los comentarios.</p>';
    } finally { $('#fbMore').disabled = false; }
  }

  function initFeedback() {
    const form = $('#fbForm');
    const type = () => form.elements.type.value;
    const status = (msg, isError) => { $('#fbStatus').textContent = msg; $('#fbStatus').classList.toggle('is-error', !!isError); };
    const count = () => { $('#fbCount').textContent = `${form.elements.message.value.length} / 500`; };
    function paint() {
      const sug = type() === 'suggestion';
      $('#fbHelp').textContent = (sug ? T.fbSuggestionHelp : T.fbCommentHelp) || '';
      $('#fbContactField').hidden = !sug;
      $('#fbMsgLabel').textContent = sug ? T.fbSuggestionLabel : T.fbCommentLabel;
      $('#fbSend').textContent = sug ? T.fbSendSuggestion : T.fbSendComment;
    }
    form.addEventListener('change', (e) => { if (e.target.name === 'type') { paint(); status(''); } });
    form.addEventListener('input', count);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(form));
      if (body.type === 'comment' && body.name.trim().length < 2) { status('Decinos tu nombre.', true); return form.elements.name.focus(); }
      if (body.message.trim().length < 3) { status('Escribí un mensaje un poco más largo.', true); return form.elements.message.focus(); }
      $('#fbSend').disabled = true; status('Enviando…');
      try {
        const r = await fetch('/api/feedback', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || 'No pudimos enviar tu mensaje.');
        form.elements.message.value = ''; form.elements.contact.value = ''; count();
        if (body.type === 'suggestion') status(T.fbOkSuggestion);
        else if (j.comment) { comments.unshift(j.comment); renderComments(); status(T.fbOkComment); }
        else status(T.fbOkPending);
      } catch (err) {
        status(err instanceof TypeError ? 'Sin conexión. Probá de nuevo.' : err.message, true);
      } finally { $('#fbSend').disabled = false; }
    });
    $('#fbMore').onclick = loadComments;
    paint();
    loadComments();
  }
})();
