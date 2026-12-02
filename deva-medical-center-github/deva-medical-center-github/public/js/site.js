/* Public website */
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const api = async (url, opts = {}) => {
    const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...opts, body: opts.body ? JSON.stringify(opts.body) : undefined });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error || 'Something went wrong');
    return json;
  };
  const toast = (msg) => { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(t._t); t._t = setTimeout(() => t.classList.remove('show'), 2600); };
  const PALETTE = [['#0b8a4f', '#3cbf7f'], ['#1a6fc0', '#5aa9ef'], ['#0b7a66', '#34b9a0'], ['#145c9e', '#4b8fd9'], ['#2f7d3b', '#7cc46a'], ['#0d6f8e', '#46b6d6']];
  const grad = (id) => { const [a, b] = PALETTE[id % PALETTE.length]; return `linear-gradient(140deg, ${a}, ${b})`; };
  const avatarStyle = (d) => (d.photo_url ? `background-image:url('${esc(d.photo_url)}')` : `background:${grad(d.id)}`);
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  let S = { settings: {}, services: [], doctors: [], posts: [], today: '' };
  const money = (v) => (v ? `${Number(v).toLocaleString('en-US')} ${S.settings.currency || ''}` : 'Price on request');
  const docName = (d) => `${d.title || ''} ${d.name}`.trim();
  const fillIcons = (root = document) => $$('[data-icon]', root).forEach((el) => { el.innerHTML = icon(el.dataset.icon, el.dataset.size || 20); el.removeAttribute('data-icon'); });
  const waLink = (text = 'Hi') => `https://wa.me/${(S.settings.whatsapp_number || '').replace(/\D/g, '')}?text=${encodeURIComponent(text)}`;

  // ---------------- Load & settings ----------------
  async function load() {
    ['#svcGrid', '#docGrid', '#homeDepts', '#homeDocs'].forEach((id) => ($(id).innerHTML = '<div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div>'));
    try { S = await api('/api/public/site'); } catch (e) { toast('Could not load the site. Please refresh.'); return; }
    applySettings();
    renderShow(); renderAbout(); renderServices(); renderDoctors(); renderSchedule(); renderNews(); renderHome(); setupQuick();
    fillIcons();
    route();
  }

  function applySettings() {
    const s = S.settings;
    document.documentElement.style.setProperty('--brand', s.primary_color || '#0b8a4f');
    document.documentElement.style.setProperty('--accent', s.accent_color || '#1a7fd6');
    document.title = `${s.hospital_name} — Book a doctor online or on WhatsApp`;
    $$('[data-s]').forEach((el) => (el.textContent = s[el.dataset.s] ?? ''));
    $$('[data-href-tel]').forEach((el) => (el.href = 'tel:' + String(s[el.dataset.hrefTel] || '').replace(/[^\d+]/g, '')));
    const plus = `<svg width="22" height="22" viewBox="0 0 24 24"><path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z" fill="#fff"/></svg>`;
    $('#brandMark').innerHTML = $('#brandMark2').innerHTML = plus;
    if (s.logo_url) $('#brandTop').innerHTML = `<img class="brand-logo" src="${esc(s.logo_url)}" alt="${esc(s.hospital_name)}">`;
    if (s.logo_light_url || s.logo_url) $('#brandFoot').innerHTML = `<img class="brand-logo" src="${esc(s.logo_light_url || s.logo_url)}" alt="${esc(s.hospital_name)}">`;
    S.markHTML = s.logo_mark_url ? `<img src="${esc(s.logo_mark_url)}" alt="">` : plus;
    ['heroWa', 'waFloat', 'contactWa'].forEach((id) => ($('#' + id).href = waLink('Hi')));
    $$('.wa-link').forEach((a) => (a.href = waLink('Hi')));
    $('#contactMail').href = 'mailto:' + s.email;
    $('#yr').textContent = new Date().getFullYear();
    $('#mailRow').hidden = !s.email;
    $('#socials').innerHTML = [['facebook_url', 'Facebook'], ['instagram_url', 'Instagram'], ['linkedin_url', 'LinkedIn'], ['x_url', 'X']].filter(([k]) => s[k]).map(([k, l]) => `<a href="${esc(s[k])}" target="_blank" rel="noopener">${l}</a>`).join('');
    const avail = S.doctors.filter((d) => d.available_today).length;
    $('#heroBadge').textContent = avail ? `${avail} doctor${avail > 1 ? 's' : ''} available today` : 'Book ahead for this week';
    const box = $('#mapBox');
    box.innerHTML = s.map_embed_url
      ? `<iframe src="${esc(s.map_embed_url)}" loading="lazy" referrerpolicy="no-referrer-when-downgrade" title="Map"></iframe>`
      : `<div class="map-ph"><div><div class="map-pin">${icon('plusSquare', 26)}</div><h3>${esc(s.hospital_name)}</h3><p class="muted">${esc(s.address)}</p>
         <a class="btn btn-primary" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(s.hospital_name + ' ' + s.address)}">Get directions</a></div></div>`;
  }


  // ---------------- Slideshow ----------------
  const SLIDE_THEMES = [
    ['#04331f', '#0b8a4f', '#3cbf7f'], ['#06274a', '#1a6fc0', '#4aa3ec'], ['#03322a', '#0b7a66', '#2fb39a'],
    ['#082743', '#145c9e', '#3f94dc'], ['#0b3319', '#2f7d3b', '#6cbf58'], ['#052c40', '#0d6f8e', '#36b0cf'],
  ];
  const ytId = (u) => (String(u).match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|embed\/|shorts\/))([\w-]{11})/) || [])[1];
  let show = { i: 0, n: 0, timer: null, paused: false, hover: false };

  function slideChips(sl, i) {
    if (sl.service_id) {
      const svc = S.services.find((x) => x.id === sl.service_id);
      const docs = S.doctors.filter((d) => d.service_ids.includes(sl.service_id));
      const next = docs.map((d) => d.next_available).filter(Boolean).sort()[0];
      return [
        svc ? [svc.icon, svc.name] : null,
        docs.length ? ['users', `${docs.length} specialist${docs.length > 1 ? 's' : ''}`] : ['phone', 'Book by phone or WhatsApp'],
        next ? ['clock', next === S.today ? 'Free slots today' : `Next free: ${fmtDate(next)}`] : null,
      ].filter(Boolean);
    }
    return [['users', `${S.doctors.length} doctors`], ['clock', S.settings.opening_hours.split('·')[0].trim()], ['whatsapp', 'WhatsApp booking']];
  }

  function slideHTML(sl, i) {
    const [a, b, c] = SLIDE_THEMES[i % SLIDE_THEMES.length];
    let media = '';
    if (sl.kind === 'photo') media = `<img class="sl-media" src="${esc(sl.media_url)}" alt="" loading="${i ? 'lazy' : 'eager'}">`;
    else if (sl.kind === 'video') {
      const id = ytId(sl.media_url);
      media = id
        ? `<div class="sl-media sl-yt"><iframe src="https://www.youtube-nocookie.com/embed/${id}?autoplay=1&mute=1&loop=1&playlist=${id}&controls=0&rel=0&playsinline=1&modestbranding=1" title="${esc(sl.title)}" allow="autoplay; encrypted-media" tabindex="-1"></iframe></div>`
        : `<video class="sl-media" src="${esc(sl.media_url)}"${/\.mp4$/.test(sl.media_url) && sl.media_url.startsWith('media/') ? ` poster="${esc(sl.media_url.replace(/\.mp4$/, '.jpg'))}"` : ''} muted playsinline preload="${i ? 'metadata' : 'auto'}"></video><button class="sl-sound" data-sound aria-label="Turn sound on">${icon('volumeOff', 20)}</button>`;
    }
    const art = sl.kind === 'art' ? `<div class="sl-art" aria-hidden="true"><div class="sl-orb">${sl.icon === 'logo' && S.settings.logo_mark_url ? `<span class="sl-logo"><img src="${esc(S.settings.logo_mark_url)}" alt=""></span>` : icon(sl.icon === 'logo' ? 'plusSquare' : sl.icon || 'plusSquare', 132)}</div>
      ${sl.icon === 'logo' ? '' : slideChips(sl, i).map(([ic, t], k) => `<span class="sl-chip c${k}">${icon(ic, 16)} ${esc(t)}</span>`).join('')}</div>` : '';
    const btn = sl.button_label ? `<button class="btn sl-cta" data-slide-go="${i}">${esc(sl.button_label)} ${icon(sl.button_link === '#whatsapp' ? 'whatsapp' : 'arrowRight', 18)}</button>` : '';
    const hasText = !!(String(sl.title || '').trim() || sl.subtitle || sl.button_label);
    const words = String(sl.title || '').trim().split(' ');
    const cut = Math.max(1, words.length - 2);
    const title = `${esc(words.slice(0, cut).join(' '))} <em>${esc(words.slice(cut).join(' '))}</em>`;
    const H = i === 0 ? 'h1' : 'h2';
    if (!hasText && sl.kind !== 'art') return `<div class="slide k-${sl.kind} no-text" role="group" aria-roledescription="slide" aria-label="${i + 1} of ${show.n}">${media}<div class="sl-shade"></div></div>`;
    return `<div class="slide k-${sl.kind}" role="group" aria-roledescription="slide" aria-label="${i + 1} of ${show.n}" style="--s1:${a};--s2:${b};--s3:${c}">
      ${media}<div class="sl-shade"></div>
      <div class="sl-inner wrap">${art}<div class="sl-copy">${sl.eyebrow ? `<span class="sl-eyebrow">${esc(sl.eyebrow)}</span>` : ''}${String(sl.title || '').trim() ? `<${H}>${title}</${H}>` : ''}${sl.subtitle ? `<p>${esc(sl.subtitle)}</p>` : ''}
        <div class="sl-actions">${btn}${i === 0 ? `<a class="btn sl-ghost" href="#about-us">About us</a>` : `<button class="btn sl-ghost" data-book>Book any doctor</button>`}</div></div></div></div>`;
  }

  function renderShow() {
    let slides = S.slides && S.slides.length ? S.slides : [{ kind: 'art', title: S.settings.hero_title, subtitle: S.settings.hero_subtitle, eyebrow: S.settings.tagline, icon: 'plusSquare', button_label: 'Book an appointment', button_link: '#book' }];
    S._slides = slides; show.n = slides.length;
    $('#showTrack').innerHTML = slides.map(slideHTML).join('');
    // Portrait (upright) photos and videos are shown whole in a frame instead of being cropped.
    $$('#showTrack .sl-media').forEach((m) => {
      const check = () => { const w = m.naturalWidth || m.videoWidth, h = m.naturalHeight || m.videoHeight; if (w && h) m.closest('.slide').classList.toggle('portrait', h > w * 1.05); };
      if (m.tagName === 'VIDEO') m.addEventListener('loadedmetadata', check); else if (m.tagName === 'IMG') { if (m.complete) check(); else m.addEventListener('load', check); }
    });
    $('#showDots').innerHTML = slides.map((sl, i) => `<button role="tab" aria-label="${esc(sl.eyebrow || sl.title)}" aria-selected="${i === 0}" data-dot="${i}"><span>${esc(sl.eyebrow || String(sl.title).split(' ').slice(0, 3).join(' '))}</span></button>`).join('');
    $('#show').classList.toggle('single', slides.length < 2);
    $('#showPrev').innerHTML = icon('arrowLeft', 30); $('#showNext').innerHTML = icon('arrowRight', 30);
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) show.paused = true;
    setPlayIcon(); activate(0);
  }
  const setPlayIcon = () => { $('#showPlay').innerHTML = show.paused ? icon('play', 16) : icon('pause', 16); $('#showPlay').setAttribute('aria-label', show.paused ? 'Play slideshow' : 'Pause slideshow'); };
  function goSlide(i) {
    if (!show.n) return;
    i = (i + show.n) % show.n;
    const track = $('#showTrack');
    track.scrollTo({ left: track.clientWidth * i, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    activate(i);
  }
  function activate(i) {
    show.i = i;
    $$('#showDots [data-dot]').forEach((d, k) => d.setAttribute('aria-selected', String(k === i)));
    $$('#showTrack .slide').forEach((s, k) => {
      s.classList.toggle('on', k === i);
      const v = s.querySelector('video');
      if (v) { if (k === i) { v.currentTime = 0; v.play().catch(() => {}); } else v.pause(); }
    });
    schedule();
  }
  function schedule() {
    clearTimeout(show.timer);
    const bar = $('#showBar');
    bar.style.transition = 'none'; bar.style.width = '0%';
    if (show.paused || show.hover || show.n < 2) return;
    const sl = S._slides[show.i];
    const v = $$('#showTrack .slide')[show.i]?.querySelector('video');
    if (v) { v.onended = () => { if (!show.paused && !show.hover) goSlide(show.i + 1); else { v.currentTime = 0; v.play().catch(() => {}); } }; show.timer = setTimeout(() => goSlide(show.i + 1), 90000); return; }
    const ms = sl.kind === 'video' ? 20000 : 7000;
    requestAnimationFrame(() => requestAnimationFrame(() => { bar.style.transition = `width ${ms}ms linear`; bar.style.width = '100%'; }));
    show.timer = setTimeout(() => goSlide(show.i + 1), ms);
  }
  let scrollT;
  $('#showTrack').addEventListener('scroll', () => {
    clearTimeout(scrollT);
    scrollT = setTimeout(() => { const t = $('#showTrack'); const i = Math.round(t.scrollLeft / t.clientWidth); if (i !== show.i) activate(i); }, 90);
  }, { passive: true });
  $('#showTrack').addEventListener('keydown', (e) => { if (e.key === 'ArrowRight') { e.preventDefault(); goSlide(show.i + 1); } if (e.key === 'ArrowLeft') { e.preventDefault(); goSlide(show.i - 1); } });
  $('#showPrev').onclick = () => goSlide(show.i - 1);
  $('#showNext').onclick = () => goSlide(show.i + 1);
  $('#showPlay').onclick = () => { show.paused = !show.paused; setPlayIcon(); schedule(); };
  $('#showDots').addEventListener('click', (e) => { const d = e.target.closest('[data-dot]'); if (d) goSlide(+d.dataset.dot); });
  ['mouseenter', 'focusin'].forEach((ev) => $('#show').addEventListener(ev, () => { show.hover = true; schedule(); }));
  ['mouseleave', 'focusout'].forEach((ev) => $('#show').addEventListener(ev, () => { show.hover = false; schedule(); }));
  addEventListener('resize', () => { const t = $('#showTrack'); t.scrollLeft = t.clientWidth * show.i; });
  $('#showTrack').addEventListener('click', (e) => {
    const snd = e.target.closest('[data-sound]');
    if (snd) { const v = snd.parentElement.querySelector('video'); v.muted = !v.muted; snd.innerHTML = icon(v.muted ? 'volumeOff' : 'volume', 20); snd.setAttribute('aria-label', v.muted ? 'Turn sound on' : 'Turn sound off'); if (!v.muted) v.play().catch(() => {}); return; }
    const b = e.target.closest('[data-slide-go]'); if (!b) return;
    const sl = S._slides[+b.dataset.slideGo];
    const link = sl.button_link || '#book';
    if (link === '#book') openBooking(sl.service_id ? { serviceId: sl.service_id } : {});
    else if (link === '#whatsapp') openWhatsApp(`Hello, I would like information about: ${sl.eyebrow || sl.title}`);
    else if (link.startsWith('#')) location.hash = link;
    else { const x = Object.assign(document.createElement('a'), { href: link, target: '_blank', rel: 'noopener' }); document.body.appendChild(x); x.click(); x.remove(); }
  });

  // ---------------- About us tabs ----------------
  function renderAbout() {
    const s = S.settings;
    $('#motto').innerHTML = s.about_motto ? `<span>Our motto</span>“${esc(s.about_motto)}”` : '';
    $('#values').innerHTML = String(s.values_text || '').split('\n').filter((l) => l.trim()).map((l, i) => {
      const [t, d] = l.split('|').map((x) => x.trim());
      return `<li><span class="vn">${i + 1}</span><div><b>${esc(t)}</b>${d ? `<p>${esc(d)}</p>` : ''}</div></li>`;
    }).join('');
    const langs = String(s.languages_text || '').split(',').filter((x) => x.trim()).length;
    $('#facts').innerHTML = [['stat_years', 'years of experience'], ['stat_doctors', 'medical staff'], ['stat_insurances', 'insurance partners']].map(([k, l]) => `<div><b>${esc(s[k])}</b><span>${l}</span></div>`).join('') + (langs ? `<div><b>${langs}</b><span>languages spoken</span></div>` : '');
  }
  $$('.atabs [role=tab]').forEach((t, i, all) => {
    t.addEventListener('click', () => selectTab(t));
    t.addEventListener('keydown', (e) => { const k = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (k) { const n = all[(i + k + all.length) % all.length]; n.focus(); selectTab(n); } });
  });
  function selectTab(t) {
    $$('.atabs [role=tab]').forEach((x) => { const on = x === t; x.setAttribute('aria-selected', String(on)); x.tabIndex = on ? 0 : -1; $('#' + x.getAttribute('aria-controls')).hidden = !on; });
  }


  // ---------------- WhatsApp ----------------
  // Opens WhatsApp. In the in-browser demo (no real WhatsApp number connected) it opens a
  // WhatsApp-style chat that runs the same booking assistant patients get on WhatsApp.
  function openWhatsApp(text = 'Hi') {
    if (window.__DEMO_WA) return openWaChat(text);
    const a = Object.assign(document.createElement('a'), { href: waLink(text), target: '_blank', rel: 'noopener' });
    document.body.appendChild(a); a.click(); a.remove();
  }
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[href^="https://wa.me/"]');
    if (!a || !window.__DEMO_WA || e.target.closest('#waChat')) return;
    e.preventDefault();
    openWaChat(decodeURIComponent((a.href.split('text=')[1] || 'Hi').replace(/\+/g, ' ')));
  });

  const waFmt = (t) => esc(t).replace(/\*(.+?)\*/g, '<b>$1</b>').replace(/(^|\s)_(.+?)_(?=\s|$)/g, '$1<i>$2</i>').replace(/\n/g, '<br>');
  const waTime = () => new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  let waBusy = false;
  let waChatPhone = null;
  function waPhone() {
    if (waChatPhone) return waChatPhone;
    let p = null;
    try { p = localStorage.getItem('deva-demo-wa-phone'); } catch {}
    if (!p) { p = '25078' + String(Math.floor(1e6 + Math.random() * 8.9e6)); try { localStorage.setItem('deva-demo-wa-phone', p); } catch {} }
    return p;
  }
  function openWaChat(first = 'Hi', { phone } = {}) {
    let box = $('#waChat');
    if (phone && box) { box.remove(); box = null; }
    if (phone) waChatPhone = phone;
    if (!box) {
      box = document.createElement('div');
      box.id = 'waChat'; box.className = 'wa-chat'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'WhatsApp chat');
      box.innerHTML = `<div class="wac-head"><span class="wac-av">${S.markHTML}</span><div><b>${esc(S.settings.hospital_name)}</b><small>Booking assistant · online</small></div>
          <button class="wac-x" id="wacClose" aria-label="Close chat">${icon('x', 18)}</button></div>
        <div class="wac-note">Demo chat: this runs the real WhatsApp booking assistant. Bookings you make here are saved.</div>
        <div class="wac-msgs" id="wacMsgs" aria-live="polite"></div>
        <div class="wac-quick" id="wacQuick">${['Hi', '1', '2', '3', '4', '5', '6', '0'].map((q) => `<button data-wq="${q}">${q === 'Hi' ? 'Menu' : q}</button>`).join('')}</div>
        <form class="wac-form" id="wacForm"><input id="wacInput" placeholder="Type a message" autocomplete="off" aria-label="Message"><button class="wac-send" aria-label="Send">${icon('send', 18)}</button></form>
        <a class="wac-real" href="${waLink('Hi')}" target="_blank" rel="noopener">${icon('whatsapp', 14)} Open the real WhatsApp chat instead</a>`;
      document.body.appendChild(box);
      $('#wacClose').onclick = () => (box.hidden = true);
      $('#wacForm').onsubmit = (e) => { e.preventDefault(); const v = $('#wacInput').value; $('#wacInput').value = ''; waSend(v); };
      $('#wacQuick').onclick = (e) => { const b = e.target.closest('[data-wq]'); if (b) waSend(b.dataset.wq); };
      box.hidden = false;
      if (phone) waHistory(phone); else waSend(first);
    } else {
      box.hidden = false;
      if (first && first !== 'Hi') waSend(first);
    }
    setTimeout(() => $('#wacInput').focus(), 50);
  }
  // Show the conversation so far (e.g. the automatic booking confirmation) — demo only.
  async function waHistory(phone) {
    try {
      const r = await api('/api/demo/whatsapp/history?phone=' + encodeURIComponent(phone));
      r.messages.forEach((m) => waBubble(m.direction === 'out' ? 'in' : 'out', m.body));
      waBubble('in', 'Reply *2* to see your bookings, *5* to cancel, or *Hi* for the menu.');
    } catch {}
  }
  // Phone-style notification for the automatic WhatsApp confirmation (demo).
  function waNotify(text, phone) {
    $('#waToast')?.remove();
    const t = document.createElement('div');
    t.id = 'waToast'; t.className = 'wa-toast'; t.setAttribute('role', 'status');
    t.innerHTML = `<span class="wat-ic">${icon('whatsapp', 22)}</span><div class="wat-b"><small>WhatsApp · now</small><b>${esc(S.settings.hospital_name)}</b><p>${esc(text.replace(/\*/g, '').split('\n').filter(Boolean).slice(0, 2).join(' '))}</p></div><button class="wat-x" aria-label="Dismiss">${icon('x', 16)}</button>`;
    document.body.appendChild(t);
    t.onclick = (e) => { if (e.target.closest('.wat-x')) { t.remove(); return; } t.remove(); openWaChat(null, { phone }); };
    setTimeout(() => t.classList.add('show'), 30);
    setTimeout(() => t.isConnected && t.classList.remove('show'), 12000);
  }
  function waBubble(dir, text) {
    const m = $('#wacMsgs');
    m.insertAdjacentHTML('beforeend', `<div class="wac-b ${dir}">${waFmt(text)}<small>${waTime()}${dir === 'out' ? ' ✓✓' : ''}</small></div>`);
    m.scrollTop = m.scrollHeight;
  }
  async function waSend(text) {
    text = String(text || '').trim();
    if (!text || waBusy) return;
    waBusy = true;
    waBubble('out', text);
    const m = $('#wacMsgs');
    m.insertAdjacentHTML('beforeend', '<div class="wac-b in wac-typing" id="wacTyping"><i></i><i></i><i></i></div>');
    m.scrollTop = m.scrollHeight;
    try {
      const r = await api('/api/demo/whatsapp', { method: 'POST', body: { phone: waPhone(), text } });
      await new Promise((ok) => setTimeout(ok, 450));
      $('#wacTyping')?.remove();
      if (!r.replies.length) waBubble('in', 'A receptionist will reply here shortly. Send *MENU* to go back to the assistant.');
      r.replies.forEach((t) => waBubble('in', t));
      if (r.replies.some((t) => /appointment is booked/i.test(t))) { S = { ...S, ...(await api('/api/public/site')) }; renderDoctors(); renderHome(); fillIcons(); setupQuick(); }
    } catch (err) { $('#wacTyping')?.remove(); waBubble('in', 'Sorry, something went wrong. Please try again.'); }
    waBusy = false;
  }

  // ---------------- Services ----------------
  let svcCat = 'All';
  function renderServices() {
    const cats = ['All', ...new Set(S.services.map((s) => s.category))];
    $('#svcFilter').innerHTML = cats.map((c) => `<button class="chip ${c === svcCat ? 'on' : ''}" data-cat="${esc(c)}">${esc(c)}</button>`).join('');
    const list = S.services.filter((s) => svcCat === 'All' || s.category === svcCat);
    $('#svcGrid').innerHTML = list.map((s) => `
      <article class="card svc reveal" data-svc="${s.id}">
        <div class="svc-ic">${icon(s.icon, 26)}</div>
        <span class="tag">${esc(s.category)}</span>
        <h3>${esc(s.name)}</h3>
        <p>${esc(s.description)}</p>
        <div class="svc-foot"><b>${money(s.price)}</b>${bookableService(s.id) ? `<span>Book ${icon('arrowRight', 16)}</span>` : `<span class="muted">Call to book</span>`}</div>
      </article>`).join('');
  }
  const bookableService = (sid) => S.doctors.some((d) => d.service_ids.includes(sid));
  $('#svcFilter').addEventListener('click', (e) => { const c = e.target.closest('[data-cat]'); if (!c) return; svcCat = c.dataset.cat; renderServices(); reveal(); });
  $('#svcGrid').addEventListener('click', (e) => { const c = e.target.closest('[data-svc]'); if (!c) return; const id = +c.dataset.svc; if (bookableService(id)) openBooking({ serviceId: id }); else toast('Please call or WhatsApp us to book this service.'); });

  // ---------------- Doctors ----------------
  function availBadge(d) {
    if (d.available_today) return `<span class="doc-badge"><i></i>Available today</span>`;
    if (d.next_available) return `<span class="doc-badge later"><i></i>Next: ${fmtDate(d.next_available)}</span>`;
    if (!d.schedule.length) return `<span class="doc-badge later"><i></i>By appointment</span>`;
    return `<span class="doc-badge none"><i></i>Fully booked</span>`;
  }
  const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function daysSummary(d) {
    const ws = [...new Set(d.schedule.map((x) => x.weekday))].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
    if (!ws.length) return 'By appointment';
    const isRun = ws.length > 2 && ws.every((w, i) => i === 0 || (ws[i - 1] + 1) % 7 === w);
    return isRun ? `${DAY_SHORT[ws[0]]}–${DAY_SHORT[ws[ws.length - 1]]}` : ws.map((w) => DAY_SHORT[w]).join(', ');
  }
  function docCard(d) {
    const status = d.available_today ? ['ok', 'Available today'] : d.next_available ? ['later', `Next: ${fmtDate(d.next_available)}`] : !d.schedule.length ? ['later', 'By appointment'] : ['none', 'Fully booked'];
    return `<article class="card doc2 reveal">
      <div class="doc2-top"><span class="doc2-av" style="${avatarStyle(d)}">${d.photo_url ? '' : initials(d.name)}</span>
        <div class="doc2-id"><h3>${esc(docName(d))}</h3><div class="doc-spec">${esc(d.specialty)}</div></div></div>
      <div class="doc2-meta"><span class="avail ${status[0]}"><i></i>${status[1]}</span><span class="doc2-days">${icon('calendar', 15)} ${daysSummary(d)}</span></div>
      ${d.bio ? `<p class="doc2-bio">${esc(d.bio)}</p>` : ''}
      <div class="doc-actions"><button class="btn btn-primary" data-book-doc="${d.id}">Book</button><button class="btn btn-ghost" data-sched-doc="${d.id}">Schedule</button></div>
    </article>`;
  }
  let docDept = 'all';
  function renderDoctors(q = $('#docSearch').value || '') {
    q = q.toLowerCase();
    const depts = S.services.filter((s) => S.doctors.some((d) => d.service_ids.includes(s.id)));
    $('#docFilter').innerHTML = `<button class="chip ${docDept === 'all' ? 'on' : ''}" data-dept="all">All doctors</button>` + depts.map((s) => `<button class="chip ${String(docDept) === String(s.id) ? 'on' : ''}" data-dept="${s.id}">${esc(s.name)}</button>`).join('');
    const list = S.doctors.filter((d) => (docDept === 'all' || d.service_ids.includes(+docDept)) && (!q || `${d.name} ${d.specialty}`.toLowerCase().includes(q)));
    $('#docGrid').innerHTML = list.length ? list.map(docCard).join('') : `<div class="empty-note">No doctor matches your search.</div>`;
  }
  $('#docSearch').addEventListener('input', () => { renderDoctors(); reveal(); });
  $('#docFilter').addEventListener('click', (e) => { const c = e.target.closest('[data-dept]'); if (c) { docDept = c.dataset.dept; renderDoctors(); reveal(); } });
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-book-doc]'); if (b) openBooking({ doctorId: +b.dataset.bookDoc });
    const s = e.target.closest('[data-sched-doc]');
    if (s) {
      const onHome = curPage === 'home';
      if (onHome) $('#home-schedule').scrollIntoView({ behavior: 'smooth', block: 'start' });
      else if (location.hash === '#schedule') route(); else location.hash = '#schedule';
      const row = $(`.page:not([hidden]) [data-sched-row="${s.dataset.schedDoc}"]`) || $(`[data-page="doctors"] [data-sched-row="${s.dataset.schedDoc}"]`);
      row && setTimeout(() => { row.style.background = 'var(--accent-soft)'; setTimeout(() => (row.style.background = ''), 1800); }, onHome ? 500 : 400);
    }
  });

  // ---------------- Home page blocks ----------------
  function renderHome() {
    const depts = [...S.services].sort((a, b) => b.featured - a.featured).slice(0, 8);
    $('#homeDepts').innerHTML = depts.map((s) => {
      const n = S.doctors.filter((d) => d.service_ids.includes(s.id)).length;
      return `<button class="dept reveal" data-svc="${s.id}"><span class="svc-ic">${icon(s.icon, 24)}</span><span class="dept-t"><b>${esc(s.name)}</b><small>${n ? `${n} doctor${n > 1 ? 's' : ''} · Book online` : 'Call or WhatsApp to book'}</small></span>${icon('arrowRight', 18, 'dept-go')}</button>`;
    }).join('');
    const docs = [...S.doctors].sort((a, b) => (b.available_today - a.available_today) || String(a.next_available || 'z').localeCompare(String(b.next_available || 'z'))).slice(0, 4);
    $('#homeDocs').innerHTML = docs.map(docCard).join('');
    $('#homeNews').innerHTML = S.posts.length ? S.posts.slice(0, 3).map(postCard).join('') : '<div class="empty-note">No news yet.</div>';
  }
  $('#homeDepts').addEventListener('click', (e) => { const c = e.target.closest('[data-svc]'); if (!c) return; const id = +c.dataset.svc; if (bookableService(id)) openBooking({ serviceId: id }); else toast('Please call or WhatsApp us to book this service.'); });

  // ---------------- Pages ----------------
  const PAGE_OF = { '': 'home', top: 'home', home: 'home', 'about-us': 'about-us', services: 'services', doctors: 'doctors', schedule: 'doctors', news: 'news', track: 'track', contact: 'contact' };
  let curPage = null;
  function route() {
    const h = decodeURIComponent(location.hash.slice(1));
    if (h === 'book') { openBooking(); return; }
    const page = PAGE_OF[h];
    if (!page) return;
    const changed = page !== curPage;
    curPage = page;
    $$('.page').forEach((p) => (p.hidden = p.dataset.page !== page));
    $$('#navLinks a').forEach((a) => { const on = PAGE_OF[a.getAttribute('href').slice(1)] === page; a.classList.toggle('on', on); on ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'); });
    const name = { home: '', 'about-us': 'About us', services: 'Services', doctors: 'Doctors & schedules', news: 'News', track: 'Track a booking', contact: 'Contact' }[page];
    if (S.settings.hospital_name) document.title = name ? `${name} — ${S.settings.hospital_name}` : `${S.settings.hospital_name} — Book a doctor online or on WhatsApp`;
    if (h === 'schedule') setTimeout(() => $('#schedule').scrollIntoView({ behavior: 'smooth' }), 60);
    else if (changed) scrollTo({ top: 0 });
    reveal();
  }
  addEventListener('hashchange', route);

  // ---------------- Schedule table ----------------
  function renderSchedule() {
    // Sunday is shown only if a doctor works on Sunday (the clinic is otherwise closed).
    const order = [1, 2, 3, 4, 5, 6].concat(S.doctors.some((d) => d.schedule.some((x) => x.weekday === 0)) ? [0] : []);
    const todayW = new Date(S.today + 'T00:00:00Z').getUTCDay();
    const html = `<thead><tr><th>Doctor</th>${order.map((w) => `<th class="${w === todayW ? 'today' : ''}">${DAYS[w]}${w === todayW ? ' · today' : ''}</th>`).join('')}</tr></thead>
      <tbody>${S.doctors.map((d) => `<tr data-sched-row="${d.id}">
        <td><div class="who" data-book-doc="${d.id}"><span class="mini-av" style="${avatarStyle(d)}">${d.photo_url ? '' : initials(d.name)}</span><div><b>${esc(docName(d))}</b><small>${esc(d.specialty)}</small></div></div></td>
        ${order.map((w) => { const b = d.schedule.filter((x) => x.weekday === w); return `<td class="${w === todayW ? 'today' : ''}">${b.length ? b.map((x) => `<span class="hrs">${x.start_time}–${x.end_time}</span>`).join('') : '<span class="off">—</span>'}</td>`; }).join('')}
      </tr>`).join('')}</tbody>`;
    $$('[data-sched]').forEach((t) => (t.innerHTML = html));
  }

  // ---------------- News ----------------
  const postCard = (p) => `
      <article class="card post reveal" data-post="${esc(p.slug)}" tabindex="0">
        <div class="post-cover" style="${p.cover_url ? `background-image:url('${esc(p.cover_url)}')` : ''}">${p.cover_url ? '' : icon('news', 34)}</div>
        <div class="post-body">
          <div class="post-meta">${p.pinned ? '<span class="tag pin">Pinned</span>' : ''}<span class="tag">${esc(p.category)}</span><span>${fmtDate(p.created_at.slice(0, 10), { day: 'numeric', month: 'short', year: 'numeric' })}</span></div>
          <h3>${esc(p.title)}</h3><p>${esc(p.excerpt)}</p><span class="read-more">Read article ${icon('arrowRight', 15)}</span>
        </div>
      </article>`;
  function renderNews() {
    $('#newsGrid').innerHTML = S.posts.length ? S.posts.map(postCard).join('') : '<div class="empty-note">No news yet.</div>';
  }
  document.addEventListener('click', async (e) => {
    const c = e.target.closest('[data-post]'); if (!c) return;
    try {
      const p = await api('/api/public/posts/' + c.dataset.post);
      $('#postBody').innerHTML = `${p.cover_url ? `<div class="post-cover" style="background-image:url('${esc(p.cover_url)}')"></div>` : ''}
        <div class="pm-body"><div class="post-meta"><span class="tag">${esc(p.category)}</span><span>${fmtDate(p.created_at.slice(0, 10), { day: 'numeric', month: 'long', year: 'numeric' })}</span></div>
        <h2>${esc(p.title)}</h2><div class="pm-text">${esc(p.body)}</div></div>`;
      openOverlay('#postOverlay');
    } catch (err) { toast(err.message); }
  });

  // ---------------- Quick booking ----------------
  function setupQuick() {
    const bookable = S.services.filter((s) => bookableService(s.id));
    $('#qService').innerHTML = bookable.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
    const upd = () => {
      const sid = +$('#qService').value;
      const docs = S.doctors.filter((d) => d.service_ids.includes(sid));
      $('#qDoctor').innerHTML = `<option value="">Any available doctor</option>` + docs.map((d) => `<option value="${d.id}">${esc(docName(d))}</option>`).join('');
      updNext();
    };
    const updNext = () => {
      const sid = +$('#qService').value; const did = +$('#qDoctor').value;
      const docs = S.doctors.filter((d) => d.service_ids.includes(sid) && (!did || d.id === did) && d.next_available).sort((a, b) => a.next_available.localeCompare(b.next_available));
      const d = docs[0];
      $('#qNext').innerHTML = d ? `${icon('clock', 18)} <span>Next available: <b>${d.next_available === S.today ? 'Today' : fmtDate(d.next_available)}</b> with ${esc(docName(d))}</span>` : `${icon('clock', 18)} <span>No free slots in the next 2 weeks — call us.</span>`;
    };
    $('#qService').onchange = upd; $('#qDoctor').onchange = updNext; upd();
    $('#qGo').onclick = () => {
      const sid = +$('#qService').value; let did = +$('#qDoctor').value;
      if (!did) { const d = S.doctors.filter((x) => x.service_ids.includes(sid) && x.next_available).sort((a, b) => a.next_available.localeCompare(b.next_available))[0]; did = d?.id; }
      openBooking({ serviceId: sid, doctorId: did });
    };
  }

  // ---------------- Booking drawer ----------------
  let B = {};
  function openBooking({ serviceId, doctorId } = {}) {
    B = { step: 1, service: null, doctor: null, date: null, time: null, days: [], slots: [], form: {} };
    if (serviceId) B.service = S.services.find((s) => s.id === serviceId);
    if (doctorId) {
      B.doctor = S.doctors.find((d) => d.id === doctorId);
      if (!B.service && B.doctor && B.doctor.service_ids.length === 1) B.service = S.services.find((s) => s.id === B.doctor.service_ids[0]);
    }
    B.step = B.service && B.doctor ? 3 : B.service ? 2 : 1;
    openOverlay('#bookOverlay');
    renderStep();
  }
  function go(step) { B.step = step; renderStep(); $('#bookBody').scrollTop = 0; }

  function renderStep() {
    $('#steps').innerHTML = [1, 2, 3, 4].map((i) => `<span class="${i <= Math.min(B.step, 4) ? 'on' : ''}"></span>`).join('');
    $('#bookBack').style.visibility = B.step > 1 && B.step < 5 ? 'visible' : 'hidden';
    const body = $('#bookBody');
    const sum = () => `<div class="sel-sum">${B.service ? `<span>${icon(B.service.icon, 16)} ${esc(B.service.name)}</span>` : ''}${B.doctor ? `<span>${icon('user', 16)} ${esc(docName(B.doctor))}</span>` : ''}${B.date && B.step > 3 ? `<span>${icon('calendar', 16)} ${fmtDate(B.date)} · ${B.time}</span>` : ''}</div>`;

    if (B.step === 1) {
      const list = S.services.filter((s) => bookableService(s.id));
      body.innerHTML = `<h2 id="bookTitle">What do you need?</h2><p class="step-sub">Choose a service. For emergencies, come straight to the hospital or call ${esc(S.settings.emergency_phone)}.</p>
        <div class="pick-grid">${list.map((s) => `<button class="pick ${B.service?.id === s.id ? 'on' : ''}" data-pick-svc="${s.id}"><span class="svc-ic">${icon(s.icon, 22)}</span><span><b>${esc(s.name)}</b><small>${money(s.price)} · ${s.duration_min} min</small></span></button>`).join('')}</div>`;
    }
    if (B.step === 2) {
      const docs = S.doctors.filter((d) => d.service_ids.includes(B.service.id));
      body.innerHTML = `<h2 id="bookTitle">Choose your doctor</h2><p class="step-sub">Showing doctors who offer ${esc(B.service.name)}.</p>${sum()}
        <div class="pick-grid">${docs.map((d) => `<button class="pick doc-pick ${B.doctor?.id === d.id ? 'on' : ''}" data-pick-doc="${d.id}"><span class="mini-av" style="${avatarStyle(d)}">${d.photo_url ? '' : initials(d.name)}</span>
          <span><b>${esc(docName(d))}</b><small>${esc(d.specialty)}</small><br><small style="color:var(--brand);font-weight:700">${d.available_today ? 'Available today' : d.next_available ? 'Next: ' + fmtDate(d.next_available) : 'Fully booked'}</small></span></button>`).join('')}</div>`;
    }
    if (B.step === 3) {
      body.innerHTML = `<h2 id="bookTitle">Pick a date & time</h2><p class="step-sub">Only times that are actually free are shown. Times are local hospital time.</p>${sum()}
        <div class="days" id="days"><div class="skeleton" style="min-height:76px;width:100%"></div></div><div id="slotArea"></div>
        <div class="sticky-cta"><button class="btn btn-primary btn-lg" id="toDetails" ${B.time ? '' : 'disabled'}>Continue ${icon('arrowRight', 18)}</button></div>`;
      loadDays();
    }
    if (B.step === 4) {
      const f = B.form;
      body.innerHTML = `<h2 id="bookTitle">Your details</h2><p class="step-sub">We'll send your confirmation to this phone number.</p>${sum()}
        <form id="detailsForm" class="form-grid" novalidate>
          <label class="full">Full name of patient<input name="name" required value="${esc(f.name || '')}" autocomplete="name" placeholder="e.g. Marie Uwase"></label>
          <label>Phone (WhatsApp)<input name="phone" required inputmode="tel" value="${esc(f.phone || '')}" autocomplete="tel" placeholder="07XX XXX XXX"></label>
          <label>Email <span style="font-weight:500">(optional)</span><input name="email" type="email" value="${esc(f.email || '')}" autocomplete="email"></label>
          <label>Date of birth<input name="dob" type="date" value="${esc(f.dob || '')}" max="${S.today}"></label>
          <label>Gender<select name="gender"><option value="">Prefer not to say</option>${['Female', 'Male'].map((g) => `<option ${f.gender === g ? 'selected' : ''}>${g}</option>`).join('')}</select></label>
          <label class="full">Reason for visit <span style="font-weight:500">(optional)</span><textarea name="reason" rows="3" placeholder="Briefly describe your symptoms or reason">${esc(f.reason || '')}</textarea></label>
          <input name="website" tabindex="-1" autocomplete="off" style="position:absolute;left:-9999px" aria-hidden="true">
          <label class="check full"><input type="checkbox" name="consent" required ${f.consent ? 'checked' : ''}> I agree that the hospital may use these details to manage my appointment and contact me on WhatsApp/SMS.</label>
          <div class="full" id="formErr"></div>
          <div class="sticky-cta full"><button class="btn btn-primary btn-lg" id="confirmBtn">Confirm booking ${icon('check', 18)}</button></div>
        </form>`;
      $('#detailsForm').addEventListener('submit', submitBooking);
    }
    if (B.step === 5) {
      const a = B.result.appointment;
      body.innerHTML = `<div class="ticket">
        <div class="ticket-top">${icon('check', 30)}<h2>You're booked!</h2><div>${a.status === 'pending' ? 'We will confirm shortly.' : 'Your appointment is confirmed.'}</div><div class="ticket-ref">${esc(a.ref)}</div><small>Booking reference</small></div>
        <div class="ticket-cut"></div>
        <div class="ticket-body">
          <div class="tr-grid">
            <div><small>Patient</small>${esc(a.patient_name)}</div><div><small>Patient no.</small>${esc(a.patient_no)}</div>
            <div><small>Service</small>${esc(a.service)}</div><div><small>Doctor</small>${esc(a.doctor)}</div>
            <div><small>Date</small>${fmtDate(a.date, { weekday: 'long', day: 'numeric', month: 'long' })}</div><div><small>Time</small>${esc(a.time)}</div>
            <div><small>Fee</small>${money(a.fee)}</div><div><small>Status</small><span class="status-pill st-${a.status}">${esc(a.status_label)}</span></div>
          </div>
          <div class="msg-box"><small>${icon('whatsapp', 16)} ${/^(sent|delivered)/.test(B.result.whatsapp || '') ? `Sent to your WhatsApp +${esc(B.result.phone)} ✓✓` : 'Your confirmation message'}</small>${esc(B.result.message)}</div>
          ${/^(sent|delivered)/.test(B.result.whatsapp || '') ? '' : `<p class="small muted" style="margin:10px 0 0">Keep your reference number. You can also save this message to WhatsApp with the button below.</p>`}
          <div class="ticket-actions">
            <button class="btn btn-ghost" id="copyRef">${icon('copy', 18)} Copy reference</button>
            <a class="btn btn-wa" target="_blank" rel="noopener" href="${waLink(B.result.message)}">${icon('whatsapp', 18)} Save on WhatsApp</a>
            <button class="btn btn-ghost" onclick="window.print()">${icon('print', 18)} Print</button>
          </div>
          <div class="ticket-actions"><button class="btn btn-primary" id="goTrack">Track this booking</button><button class="btn btn-ghost" id="bookAgain">Book another</button></div>
        </div></div>`;
      $('#copyRef').onclick = () => navigator.clipboard?.writeText(a.ref).then(() => toast('Reference copied'));
      $('#goTrack').onclick = () => { closeOverlays(); trackNow(a.ref, B.form.phone); location.hash = '#track'; };
      $('#bookAgain').onclick = () => openBooking();
    }
  }

  async function loadDays() {
    try {
      const max = Math.min(31, Number(S.settings.booking_window_days) || 14);
      B.days = await api(`/api/public/availability/days?doctor_id=${B.doctor.id}&days=${Math.min(max, 21)}`);
    } catch (e) { $('#days').innerHTML = `<div class="err">${esc(e.message)}</div>`; return; }
    if (!B.date || !B.days.find((d) => d.date === B.date && d.free)) B.date = (B.days.find((d) => d.free > 0) || {}).date || null;
    renderDays();
    if (B.date) loadSlots(); else $('#slotArea').innerHTML = `<div class="empty-note" style="margin-top:18px">${esc(docName(B.doctor))} has no free slots in the coming weeks. <br>Please choose another doctor or <a href="${waLink('Hi')}" target="_blank" style="color:var(--brand);font-weight:700">message us on WhatsApp</a>.</div>`;
  }
  function renderDays() {
    $('#days').innerHTML = B.days.map((d) => { const dt = new Date(d.date + 'T00:00:00Z');
      return `<button class="day ${d.free ? '' : 'full'} ${d.date === B.date ? 'on' : ''}" data-day="${d.date}" ${d.free ? '' : 'disabled'}><small>${d.date === S.today ? 'Today' : DAYS[dt.getUTCDay()]}</small><b>${dt.getUTCDate()}</b><i>${d.free ? d.free + ' free' : 'Full'}</i></button>`; }).join('');
    $('.day.on')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  }
  async function loadSlots() {
    $('#slotArea').innerHTML = '<div class="skeleton" style="min-height:120px;margin-top:18px"></div>';
    const r = await api(`/api/public/availability?doctor_id=${B.doctor.id}&date=${B.date}`);
    B.slots = r.slots;
    const groups = { Morning: [], Afternoon: [], Evening: [] };
    r.slots.forEach((s) => { const h = +s.time.slice(0, 2); (h < 12 ? groups.Morning : h < 17 ? groups.Afternoon : groups.Evening).push(s); });
    $('#slotArea').innerHTML = Object.entries(groups).filter(([, v]) => v.length).map(([k, v]) => `<h3 style="font-family:var(--sans);font-size:14px;font-weight:800;margin:22px 0 0;color:var(--muted);text-transform:uppercase;letter-spacing:.08em">${k}</h3>
      <div class="slots">${v.map((s) => `<button class="slot ${s.time === B.time ? 'on' : ''}" data-slot="${s.time}" ${s.free ? '' : 'disabled title="Already booked"'}>${s.time}</button>`).join('')}</div>`).join('') || '<div class="empty-note" style="margin-top:18px">No times left on this day.</div>';
  }

  async function submitBooking(e) {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target));
    B.form = { ...fd, consent: !!fd.consent };
    const err = $('#formErr');
    if (!fd.name || fd.name.trim().length < 3) return (err.innerHTML = '<div class="err">Please enter the patient\'s full name.</div>');
    if (String(fd.phone).replace(/\D/g, '').length < 9) return (err.innerHTML = '<div class="err">Please enter a valid phone number.</div>');
    if (!fd.consent) return (err.innerHTML = '<div class="err">Please accept the consent to continue.</div>');
    const btn = $('#confirmBtn'); btn.disabled = true; btn.textContent = 'Booking…';
    try {
      B.result = await api('/api/public/bookings', { method: 'POST', body: { ...fd, service_id: B.service.id, doctor_id: B.doctor.id, date: B.date, time: B.time } });
      go(5);
      if (window.__DEMO_WA && /^(sent|delivered)/.test(B.result.whatsapp || '')) setTimeout(() => waNotify(B.result.message, B.result.phone), 1200);
      S = { ...S, ...(await api('/api/public/site')) }; renderDoctors(); renderHome(); fillIcons(); setupQuick();
    } catch (ex) {
      err.innerHTML = `<div class="err">${esc(ex.message)}</div>`;
      btn.disabled = false; btn.innerHTML = 'Confirm booking';
      if (/taken|available/i.test(ex.message)) setTimeout(() => { B.time = null; go(3); toast('Please pick another time'); }, 1400);
    }
  }

  $('#bookBody').addEventListener('click', (e) => {
    const s = e.target.closest('[data-pick-svc]');
    if (s) { B.service = S.services.find((x) => x.id === +s.dataset.pickSvc); if (B.doctor && !B.doctor.service_ids.includes(B.service.id)) B.doctor = null; B.time = null; return go(B.doctor ? 3 : 2); }
    const d = e.target.closest('[data-pick-doc]');
    if (d) { B.doctor = S.doctors.find((x) => x.id === +d.dataset.pickDoc); B.date = null; B.time = null; return go(3); }
    const day = e.target.closest('[data-day]');
    if (day && !day.disabled) { B.date = day.dataset.day; B.time = null; renderDays(); loadSlots(); $('#toDetails').disabled = true; return; }
    const sl = e.target.closest('[data-slot]');
    if (sl && !sl.disabled) { B.time = sl.dataset.slot; $$('.slot').forEach((x) => x.classList.toggle('on', x === sl)); $('#toDetails').disabled = false; return; }
    if (e.target.closest('#toDetails')) go(4);
  });
  $('#bookBack').onclick = () => go(B.step === 3 && B.service && S.doctors.filter((d) => d.service_ids.includes(B.service.id)).length < 2 ? 1 : B.step - 1);

  // ---------------- Track ----------------
  const FLOW = [['booked', 'Booked'], ['confirmed', 'Confirmed'], ['checked_in', 'Checked in at reception'], ['in_consultation', 'With the doctor'], ['completed', 'Visit completed']];
  function renderTrack(a, phone) {
    const reached = new Set(a.events.map((e) => e.status));
    const eventAt = (st) => a.events.filter((e) => e.status === st).pop();
    const bad = ['cancelled', 'no_show'].includes(a.status);
    const curIdx = FLOW.findIndex(([k]) => k === a.status);
    const steps = FLOW.map(([k, label], i) => {
      const ev = eventAt(k);
      const done = reached.has(k) && (bad || i <= curIdx || k === 'booked');
      const cls = !bad && k === a.status && a.status !== 'completed' ? 'now' : done ? 'done' : 'todo';
      return `<li class="${cls}"><span class="dot">${done || cls === 'now' ? icon('check', 14) : ''}</span><div><b>${label}</b><small>${ev ? new Date(ev.at.replace(' ', 'T') + 'Z').toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'Waiting'}</small></div></li>`;
    });
    if (bad) { const ev = eventAt(a.status); steps.push(`<li class="bad"><span class="dot">${icon('x', 14)}</span><div><b>${esc(a.status_label)}</b><small>${ev ? esc(ev.note || '') : ''}</small></div></li>`); }
    const resched = a.events.filter((e) => e.status === 'rescheduled').pop();
    $('#trackResult').innerHTML = `
      <div class="tr-head"><div><small class="muted">Booking reference</small><div class="tr-ref">${esc(a.ref)}</div></div><span class="status-pill st-${a.status}">${esc(a.status_label)}</span></div>
      <div class="tr-grid">
        <div><small>Patient</small>${esc(a.patient_name)}</div><div><small>Doctor</small>${esc(a.doctor)}</div>
        <div><small>Service</small>${esc(a.service)}</div><div><small>When</small>${fmtDate(a.date)} · ${esc(a.time)}</div>
      </div>
      ${resched ? `<div class="queue" style="background:#eef0fb;color:#2f4bbf">${icon('calendar', 18)} ${esc(resched.note)}</div>` : ''}
      ${a.queue ? `<div class="queue">${icon('users', 18)} ${a.queue.ahead ? `${a.queue.ahead} patient${a.queue.ahead > 1 ? 's' : ''} ahead of you today` : 'You are next in line'}</div>` : ''}
      <ul class="timeline">${steps.join('')}</ul>
      ${['pending', 'confirmed'].includes(a.status) ? `<button class="btn btn-ghost btn-block" id="cancelBk">Cancel this booking</button>` : ''}`;
    const c = $('#cancelBk');
    if (c) c.onclick = async () => {
      if (!c.dataset.armed) { c.dataset.armed = '1'; c.textContent = `Tap again to cancel ${a.ref}`; c.style.borderColor = '#dc2626'; c.style.color = '#b42318'; return; }
      try { renderTrack(await api('/api/public/track/cancel', { method: 'POST', body: { ref: a.ref, phone } }), phone); toast('Booking cancelled'); } catch (e) { toast(e.message); }
    };
  }
  async function trackNow(ref, phone) {
    $('#trackForm').ref.value = ref; $('#trackForm').phone.value = phone;
    $('#trackResult').innerHTML = '<div class="skeleton" style="min-height:260px"></div>';
    try { renderTrack(await api(`/api/public/track?ref=${encodeURIComponent(ref.trim())}&phone=${encodeURIComponent(phone)}`), phone); }
    catch (e) { $('#trackResult').innerHTML = `<div class="track-empty">${icon('search', 40)}<p><b>${esc(e.message)}</b><br>Check the reference (e.g. DMC-AB12CD) and use the same phone number you booked with.</p></div>`; }
  }
  $('#trackForm').addEventListener('submit', (e) => { e.preventDefault(); trackNow(e.target.ref.value, e.target.phone.value); });

  // ---------------- Overlays & nav ----------------
  function openOverlay(sel) { $(sel).hidden = false; document.body.style.overflow = 'hidden'; }
  function closeOverlays() { $$('.overlay').forEach((o) => (o.hidden = true)); document.body.style.overflow = ''; if (location.hash === '#book') history.replaceState(null, '', location.pathname); }
  $$('.overlay').forEach((o) => o.addEventListener('click', (e) => { if (e.target === o || e.target.closest('[data-close]')) closeOverlays(); }));
  document.addEventListener('keydown', (e) => e.key === 'Escape' && closeOverlays());
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-book]')) { e.preventDefault(); openBooking(); }
    if (e.target.closest('[data-track]')) location.hash = '#track';
    if (e.target.closest('#navLinks a')) $('#navLinks').classList.remove('open');
  });
  $('#burger').innerHTML = icon('menu', 20);
  $('#burger').onclick = () => $('#navLinks').classList.toggle('open');
  addEventListener('scroll', () => $('#nav').classList.toggle('scrolled', scrollY > 10), { passive: true });

  function reveal() {
    $$('.page:not([hidden]) .reveal:not(.in)').forEach((el, i) => { el.style.transitionDelay = `${Math.min(i, 8) * 40}ms`; requestAnimationFrame(() => el.classList.add('in')); });
  }

  fillIcons();
  load();
})();
