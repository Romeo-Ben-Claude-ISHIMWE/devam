/* Staff portal */
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  let ME = null, META = null, timer = null;
  const STATUS_FLOW = ['pending', 'confirmed', 'checked_in', 'in_consultation', 'completed'];
  const NEXT_ACTION = { pending: ['confirmed', 'Confirm'], confirmed: ['checked_in', 'Check in'], checked_in: ['in_consultation', 'Send to doctor'], in_consultation: ['completed', 'Complete'] };
  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const ICON_CHOICES = ['stethoscope', 'heart', 'baby', 'female', 'tooth', 'bone', 'eye', 'flask', 'scan', 'ambulance', 'pill', 'brain', 'activity', 'shield', 'users'];

  // ---------- helpers ----------
  async function api(url, opts = {}) {
    const res = await fetch(url, { method: opts.method || 'GET', headers: { 'Content-Type': 'application/json' }, body: opts.body ? JSON.stringify(opts.body) : undefined, credentials: 'same-origin' });
    const json = await res.json().catch(() => ({}));
    if (res.status === 401 && !url.includes('/auth/login')) { showLogin(); throw new Error(json.error || 'Please sign in'); }
    if (!res.ok) throw new Error(json.error || 'Request failed');
    return json;
  }
  const toast = (msg, bad = false) => { const t = $('#toast'); t.textContent = msg; t.className = 'toast show' + (bad ? ' bad' : ''); clearTimeout(t._t); t._t = setTimeout(() => (t.className = 'toast'), 2800); };
  const can = (p) => ME && (ME.role === 'superadmin' || ME.permissions.includes(p));
  const money = (v) => `${Number(v || 0).toLocaleString('en-US')} ${META?.currency || ''}`;
  const pill = (s) => `<span class="pill s-${s}">${esc(META.statuses[s] || s)}</span>`;
  const chan = (c) => `<span class="ch ch-${c}">${icon(c === 'whatsapp' ? 'whatsapp' : c === 'web' ? 'home' : 'user', 14)} ${c === 'web' ? 'Website' : c === 'whatsapp' ? 'WhatsApp' : 'Reception'}</span>`;
  const docLabel = (a) => (a.doctor_name ? `${a.doctor_title || ''} ${a.doctor_name}`.trim() : '—');
  const today = () => META.today;
  const addDays = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  const empty = (msg, ic = 'list') => `<div class="empty">${icon(ic, 34)}${esc(msg)}</div>`;
  const dt = (s) => (s ? new Date(s.replace(' ', 'T') + 'Z').toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
  // Large photos are resized in the browser (max 2000 px, JPEG) so they upload fast and load fast on the website.
  async function shrinkImage(file, max = 2000) {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return readFile(file);
    try {
      const img = await createImageBitmap(file);
      const k = Math.min(1, max / Math.max(img.width, img.height));
      if (k === 1 && file.size < 900 * 1024) return readFile(file);
      const c = Object.assign(document.createElement('canvas'), { width: Math.round(img.width * k), height: Math.round(img.height * k) });
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', 0.85);
    } catch { return readFile(file); }
  }
  const readFile = (file) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(file); });
  const fmtPhone = (p) => (p ? '+' + p : '');

  // ---------- modal & forms ----------
  function modal({ title, body, foot = '', wide = false, onOpen }) {
    $('#modalBox').className = 'modal' + (wide ? ' wide' : '');
    $('#modalBox').innerHTML = `<div class="modal-h"><h2>${title}</h2><button class="icon-btn" data-x>${icon('x', 18)}</button></div><div class="modal-b">${body}</div>${foot ? `<div class="modal-f">${foot}</div>` : ''}`;
    $('#modal').hidden = false;
    onOpen && onOpen($('#modalBox'));
    return $('#modalBox');
  }
  let modalLocked = false;
  const closeModal = (force) => { if (modalLocked && force !== true) return; modalLocked = false; $('#modal').hidden = true; $('#modalBox').innerHTML = ''; };
  $('#modal').addEventListener('mousedown', (e) => { if (e.target.id === 'modal' || e.target.closest('[data-x]')) closeModal(); });
  document.addEventListener('keydown', (e) => e.key === 'Escape' && !$('#modal').hidden && closeModal());
  const confirmBox = (msg, okLabel = 'Delete') => new Promise((ok) => {
    modal({ title: 'Please confirm', body: `<p>${msg}</p>`, foot: `<button class="btn" data-x>Cancel</button><button class="btn btn-primary" id="cfOk">${okLabel}</button>` });
    $('#cfOk').onclick = () => { closeModal(); ok(true); };
  });

  function field(f, v) {
    const val = v ?? f.default ?? '';
    const cls = f.full ? 'full' : '';
    const help = f.help ? `<span class="help">${f.help}</span>` : '';
    if (f.type === 'section') return `<h4>${esc(f.label)}</h4>`;
    if (f.type === 'checkbox') return `<label class="check ${cls}"><input type="checkbox" name="${f.k}" ${Number(val) || val === true ? 'checked' : ''}> ${esc(f.label)}</label>`;
    if (f.type === 'textarea') return `<label class="${cls}">${esc(f.label)}<textarea name="${f.k}" rows="${f.rows || 4}" ${f.required ? 'required' : ''}>${esc(val)}</textarea>${help}</label>`;
    if (f.type === 'select') return `<label class="${cls}">${esc(f.label)}<select name="${f.k}">${f.options.map((o) => { const [ov, ol] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(ov)}" ${String(ov) === String(val) ? 'selected' : ''}>${esc(ol)}</option>`; }).join('')}</select>${help}</label>`;
    if (f.type === 'multi') return `<div class="${cls}"><label>${esc(f.label)}</label><div class="checks">${f.options.map(([ov, ol]) => `<label class="check"><input type="checkbox" data-multi="${f.k}" value="${ov}" ${(val || []).map(String).includes(String(ov)) ? 'checked' : ''}> ${esc(ol)}</label>`).join('')}</div></div>`;
    if (f.type === 'media') { const isVid = /\.(mp4|webm)(\?|$)|^data:video|youtu/.test(val) || f._kind === 'video'; return `<label class="${cls}">${esc(f.label)}<div class="img-field"><div class="prev" style="${val && !isVid ? `background-image:url('${esc(val.startsWith('data:video') ? '' : val)}')` : ''}">${val && !isVid ? '' : icon(isVid ? 'play' : 'image', 22)}</div><input name="${f.k}" value="${esc(/^(data|blob):/.test(val) ? '' : val)}" data-full="${/^(data|blob):/.test(val) ? '1' : ''}" placeholder="${/^(data|blob):/.test(val) ? 'Uploaded file — paste a link to replace' : 'Paste a link or upload'}"><input type="file" accept="image/*,video/mp4,video/webm" data-upload="${f.k}" style="width:auto"></div>${help}</label>`; }
    if (f.type === 'image') return `<label class="${cls}">${esc(f.label)}<div class="img-field"><div class="prev" style="${val ? `background-image:url('${esc(val)}')` : ''}">${val ? '' : icon('image', 22)}</div><input name="${f.k}" value="${esc(val)}" placeholder="Paste an image URL or upload"><input type="file" accept="image/*" data-upload="${f.k}" style="width:auto"></div>${help}</label>`;
    return `<label class="${cls}">${esc(f.label)}<input name="${f.k}" type="${f.type || 'text'}" value="${esc(val)}" ${f.required ? 'required' : ''} ${f.attrs || ''}>${help}</label>`;
  }
  const formHTML = (fields, data = {}) => `<form class="form" id="mform" novalidate>${fields.map((f) => field(f, data[f.k])).join('')}<div class="full" id="mErr"></div></form>`;
  function readForm(form, fields) {
    const out = {};
    fields.forEach((f) => {
      if (f.type === 'section') return;
      if (f.type === 'checkbox') out[f.k] = form.elements[f.k]?.checked ? 1 : 0;
      else if (f.type === 'multi') out[f.k] = $$(`[data-multi="${f.k}"]:checked`, form).map((x) => Number(x.value) || x.value);
      else if (f.type === 'media') { const el = form.elements[f.k]; out[f.k] = el._full || el.value || (el.dataset.full ? f._orig : ''); }
      else out[f.k] = form.elements[f.k]?.value ?? '';
    });
    return out;
  }
  function wireUploads(root) {
    $$('[data-upload]', root).forEach((inp) => inp.addEventListener('change', async () => {
      const f = inp.files[0]; if (!f) return;
      const vid = f.type.startsWith('video/');
      const isMedia = root.querySelector(`[name="${inp.dataset.upload}"]`)?.closest('label')?.textContent.includes('Photo or video');
      if (f.size > (vid ? 40 : isMedia ? 15 : 4) * 1024 * 1024) return toast(vid ? 'Video must be under 40 MB — or paste a YouTube link instead' : 'Image is too large', true);
      toast(vid ? 'Uploading video…' : 'Uploading…');
      try {
        const { url } = await api('/api/admin/upload', { method: 'POST', body: { data_url: vid || !isMedia ? await readFile(f) : await shrinkImage(f) } });
        const target = root.querySelector(`[name="${inp.dataset.upload}"]`);
        if (/^(data|blob):/.test(url)) { target._full = url; target.value = ''; target.placeholder = `Uploaded: ${f.name}`; } else target.value = url;
        const prev = inp.parentElement.querySelector('.prev');
        if (vid) { prev.style.backgroundImage = ''; prev.innerHTML = icon('play', 22); } else { prev.style.backgroundImage = `url('${url}')`; prev.innerHTML = ''; }
        toast('Image uploaded');
      } catch (e) { toast(e.message, true); }
    }));
  }
  function formModal({ title, fields, data = {}, onSave, wide, extraFoot = '', onOpen }) {
    fields.forEach((f) => { if (f.type === 'media') { f._orig = data[f.k] || ''; f._kind = data.kind; } });
    modal({ title, wide, body: formHTML(fields, data), foot: `${extraFoot}<button class="btn" data-x>Cancel</button><button class="btn btn-primary" id="mSave">Save</button>`,
      onOpen: (box) => { wireUploads(box); onOpen && onOpen(box); } });
    const save = async (e) => {
      e?.preventDefault();
      const btn = $('#mSave'); btn.disabled = true;
      try { await onSave(readForm($('#mform'), fields)); closeModal(); } catch (err) { $('#mErr').innerHTML = `<div class="err">${esc(err.message)}</div>`; btn.disabled = false; }
    };
    $('#mSave').onclick = save; $('#mform').onsubmit = save;
  }

  // ---------- auth ----------
  function showLogin() {
    clearInterval(timer);
    $('#app').hidden = true; $('#login').hidden = false;
    fetch('/api/public/site').then((r) => r.json()).then(({ settings: s }) => { const src = s.logo_light_url || s.logo_url; $('#loginBrand').innerHTML = src ? `<img class="login-logo" src="${esc(src)}" alt="${esc(s.hospital_name)}">` : `<b>${esc(s.hospital_name)}</b>`; }).catch(() => {});
  }
  $('#loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target));
    $('#loginErr').innerHTML = '';
    try { const { user } = await api('/api/auth/login', { method: 'POST', body: fd }); ME = user; await boot(); }
    catch (err) { $('#loginErr').innerHTML = `<div class="err">${esc(err.message)}</div>`; }
  });
  async function logout() { await api('/api/auth/logout', { method: 'POST' }).catch(() => {}); ME = null; showLogin(); }
  function changePassword(forced = false) {
    modal({ title: forced ? 'Set a new password' : 'Change password',
      body: `${forced ? '<div class="perm-note" style="margin-bottom:14px">For security, please replace the temporary password before continuing.</div>' : ''}
        <form class="form" id="pwForm"><label class="full">Current password<input type="password" name="current" required></label>
        <label class="full">New password (min. 8 characters)<input type="password" name="next" required minlength="8"></label>
        <label class="full">Repeat new password<input type="password" name="again" required></label><div class="full" id="pwErr"></div></form>`,
      foot: `${forced ? '' : '<button class="btn" data-x>Cancel</button>'}<button class="btn btn-primary" id="pwSave">Update password</button>` });
    if (forced) { $('#modalBox [data-x]').remove(); modalLocked = true; }
    $('#pwSave').onclick = async () => {
      const f = Object.fromEntries(new FormData($('#pwForm')));
      if (f.next !== f.again) return ($('#pwErr').innerHTML = '<div class="err">Passwords do not match</div>');
      try { await api('/api/auth/password', { method: 'POST', body: f }); ME.must_change_password = false; closeModal(true); toast('Password updated'); }
      catch (e) { $('#pwErr').innerHTML = `<div class="err">${esc(e.message)}</div>`; }
    };
  }

  // ---------- shell ----------
  const NAV = [
    ['Overview'],
    ['dashboard', 'Dashboard', 'home', 'dashboard.view'],
    ['appointments', 'Appointments', 'calendar', 'bookings.view'],
    ['patients', 'Patients', 'users', 'patients.view'],
    ['whatsapp', 'WhatsApp', 'whatsapp', 'whatsapp.manage'],
    ['reports', 'Daily reports', 'file', 'reports.view'],
    ['Clinic & website'],
    ['doctors', 'Doctors & schedules', 'stethoscope', ['doctors.manage', 'schedules.manage']],
    ['slides', 'Front-page slideshow', 'image', 'slides.manage'],
    ['services', 'Services', 'plusSquare', 'services.manage'],
    ['posts', 'News & posts', 'news', 'posts.manage'],
    ['settings', 'Website & clinic info', 'settings', 'settings.manage'],
    ['Administration'],
    ['users', 'Staff & access', 'shield', 'users.manage'],
    ['audit', 'Activity log', 'activity', 'audit.view'],
  ];
  const allowed = (perm) => (Array.isArray(perm) ? perm.some(can) : can(perm));
  function renderNav(badges = {}) {
    const items = NAV.filter((n) => n.length === 1 || allowed(n[3]));
    const html = items.filter((n, i) => n.length > 1 || (items[i + 1] && items[i + 1].length > 1))
      .map((n) => (n.length === 1 ? `<div class="nav-sec">${n[0]}</div>` : `<a class="nav-item" href="#/${n[0]}" data-route="${n[0]}">${icon(n[2], 18)} ${n[1]}${badges[n[0]] ? `<span class="badge">${badges[n[0]]}</span>` : ''}</a>`)).join('');
    $('#sideNav').innerHTML = html;
    markNav();
  }
  const markNav = () => $$('.nav-item').forEach((a) => a.classList.toggle('on', a.dataset.route === route().name));
  function route() { const [name, arg] = location.hash.replace(/^#\/?/, '').split('/'); return { name: name || '', arg }; }

  async function boot() {
    try { if (!ME) ME = (await api('/api/auth/me')).user; } catch { return; }
    META = await api('/api/admin/meta');
    $('#login').hidden = true; $('#app').hidden = false;
    $('#sideHospital').textContent = META.hospital_name;
    const sideSrc = META.logo_light_url || META.logo_url;
    if (sideSrc) { $('#sideLogo').src = sideSrc; $('#sideLogo').alt = META.hospital_name; $('#sideLogo').hidden = false; $('#sideHospital').hidden = true; } else { $('#sideLogo').hidden = true; $('#sideHospital').hidden = false; }
    $('#viewSite').innerHTML = `${icon('home', 18)} View website`;
    $('#me').innerHTML = `<span class="av">${initials(ME.name)}</span><div><b>${esc(ME.name)}</b><small>${ME.role === 'superadmin' ? 'Super admin' : ME.role}</small></div>
      <div class="acts"><button title="Change password" id="pwBtn">${icon('lock', 17)}</button><button title="Sign out" id="outBtn">${icon('logout', 17)}</button></div>`;
    $('#pwBtn').onclick = () => changePassword(); $('#outBtn').onclick = logout;
    $('#menuBtn').innerHTML = icon('menu', 18); $('#menuBtn').onclick = () => $('#side').classList.toggle('open');
    renderNav();
    if (!route().name || !VIEWS[route().name]) location.hash = '#/' + (NAV.find((n) => n.length > 1 && allowed(n[3]))?.[0] || 'dashboard');
    else render();
    if (ME.must_change_password) changePassword(true);
    refreshBadges();
  }
  async function refreshBadges() {
    if (!can('whatsapp.manage')) return;
    try { const c = await api('/api/admin/whatsapp/conversations'); renderNav({ whatsapp: c.filter((x) => x.handoff).length || '' }); } catch {}
  }
  addEventListener('hashchange', render);
  function setHead(title, actions = '') { $('#pageTitle').textContent = title; $('#topActions').innerHTML = actions; document.title = `${title} — Staff portal`; }

  function render() {
    clearInterval(timer);
    $('#side').classList.remove('open');
    const r = route();
    const v = VIEWS[r.name];
    const navDef = NAV.find((n) => n[0] === r.name);
    if (!v) return;
    if (navDef && !allowed(navDef[3])) { setHead('No access'); $('#view').innerHTML = `<div class="card">${empty('You do not have access to this section. Ask the super admin to grant it.', 'lock')}</div>`; return; }
    markNav();
    $('#view').innerHTML = '<div class="card" style="height:200px"></div>';
    v(r.arg).catch((e) => { $('#view').innerHTML = `<div class="err">${esc(e.message)}</div>`; });
  }

  // ======================= DASHBOARD =======================
  let dashDate = null;
  async function viewDashboard() {
    dashDate ||= today();
    setHead('Dashboard', `<div class="date-nav"><button data-dd="-1">${icon('arrowLeft', 16)}</button><input type="date" id="dashDate" value="${dashDate}"><button data-dd="1">${icon('arrowRight', 16)}</button></div>
      ${can('bookings.manage') ? `<button class="btn btn-primary" id="dashNew">${icon('plus', 16)} New booking</button>` : ''}`);
    const load = async () => {
      const s = await api('/api/admin/stats?date=' + dashDate);
      const max = Math.max(1, ...s.week.map((w) => w.count));
      const waiting = s.byStatus.checked_in + s.byStatus.in_consultation;
      $('#view').innerHTML = `
        <div class="kpis">
          <div class="card kpi hl"><small>${icon('calendar', 15)} Appointments</small><b>${s.total}</b><i>${dashDate === today() ? 'today' : fmtDate(dashDate)}</i></div>
          <div class="card kpi"><small>${icon('clock', 15)} Upcoming</small><b>${s.byStatus.confirmed + s.byStatus.pending}</b><i>${s.byStatus.pending} awaiting confirmation</i></div>
          <div class="card kpi"><small>${icon('users', 15)} In the building</small><b>${waiting}</b><i>${s.byStatus.in_consultation} with doctor</i></div>
          <div class="card kpi"><small>${icon('checkCircle', 15)} Completed</small><b>${s.byStatus.completed}</b><i>${s.byStatus.cancelled + s.byStatus.no_show} cancelled / no-show</i></div>
          <div class="card kpi"><small>${icon('user', 15)} New patients</small><b>${s.newPatients}</b><i>${s.totalPatients.toLocaleString()} registered</i></div>
          <div class="card kpi"><small>${icon('chart', 15)} Revenue</small><b style="font-size:24px;padding:5px 0 3px">${money(s.revenue)}</b><i>from completed visits</i></div>
        </div>
        <div class="grid2">
          <div class="card"><div class="card-h"><h3>Live queue</h3><span class="muted">${s.queue.length} active · auto-refreshes</span></div>
            <div class="tbl-wrap">${s.queue.length ? `<table class="tbl"><thead><tr><th>Time</th><th>Patient</th><th>Doctor</th><th>Status</th><th></th></tr></thead><tbody>
            ${s.queue.map((a) => `<tr class="click" data-appt="${a.id}"><td class="time">${a.time}</td><td><b>${esc(a.patient_name)}</b><span class="sub">${esc(a.service_name || '')} · <span class="ref">${a.ref}</span></span></td><td>${esc(docLabel(a))}</td><td>${pill(a.status)}</td>
              <td>${can('bookings.manage') && NEXT_ACTION[a.status] ? `<div class="qa"><button class="btn btn-sm btn-primary" data-next="${a.id}" data-to="${NEXT_ACTION[a.status][0]}">${NEXT_ACTION[a.status][1]}</button></div>` : ''}</td></tr>`).join('')}
            </tbody></table>` : empty('No one waiting. Bookings for this day will appear here.', 'users')}</div></div>
          <div style="display:grid;gap:20px">
            <div class="card"><div class="card-h"><h3>Last 7 days</h3></div><div class="card-b"><div class="bars">${s.week.map((w) => `<div class="bar ${w.date === dashDate ? 'today' : ''}"><b>${w.count}</b><span style="height:${(w.count / max) * 100}%"></span><small>${fmtDate(w.date, { weekday: 'short' })}</small></div>`).join('')}</div></div></div>
            <div class="card"><div class="card-h"><h3>Doctors' load</h3><span class="muted">booked / free</span></div><div class="card-b load">
              ${s.doctorsToday.filter((d) => d.booked || d.free).map((d) => `<div class="load-row"><b>${esc(d.title + ' ' + d.name)}</b><span class="muted">${d.booked} / ${d.free}</span><div class="track"><i style="width:${(d.booked / Math.max(1, d.booked + d.free)) * 100}%"></i></div></div>`).join('') || '<span class="muted">No doctors scheduled.</span>'}
            </div></div>
            <div class="card"><div class="card-h"><h3>Booking channels</h3>${s.waOpen ? `<a class="btn btn-sm" href="#/whatsapp">${s.waOpen} chat${s.waOpen > 1 ? 's' : ''} need reply</a>` : ''}</div><div class="card-b" style="display:flex;gap:18px;flex-wrap:wrap">
              ${['web', 'whatsapp', 'reception'].map((c) => `<div>${chan(c)}<div style="font-family:var(--serif);font-size:26px">${s.byChannel.find((x) => x.channel === c)?.c || 0}</div></div>`).join('')}
            </div></div>
          </div>
        </div>`;
    };
    await load();
    timer = setInterval(() => !document.hidden && $('#modal').hidden && load().catch(() => {}), 20000);
    $('#topActions').onclick = (e) => { const b = e.target.closest('[data-dd]'); if (b) { dashDate = addDays(dashDate, +b.dataset.dd); viewDashboard(); } if (e.target.closest('#dashNew')) newBooking({ date: dashDate, after: load }); };
    $('#dashDate').onchange = (e) => { dashDate = e.target.value || today(); viewDashboard(); };
    $('#view').onclick = async (e) => {
      const nb = e.target.closest('[data-next]');
      if (nb) { e.stopPropagation(); try { await api('/api/admin/appointments/' + nb.dataset.next, { method: 'PATCH', body: { status: nb.dataset.to } }); toast('Updated'); load(); } catch (err) { toast(err.message, true); } return; }
      const row = e.target.closest('[data-appt]'); if (row) openAppointment(+row.dataset.appt, load);
    };
  }

  // ======================= APPOINTMENTS =======================
  const AF = { date: null, status: '', doctor_id: '', q: '', all: false };
  let DOCS = [], SVCS = [];
  const loadRefs = async () => { [DOCS, SVCS] = await Promise.all([api('/api/admin/doctors'), api('/api/admin/services')]); };
  async function viewAppointments() {
    AF.date ||= today();
    await loadRefs();
    setHead('Appointments', `${can('bookings.manage') ? `<button class="btn btn-primary" id="apNew">${icon('plus', 16)} New booking</button>` : ''}`);
    $('#view').innerHTML = `
      <div class="toolbar">
        <div class="date-nav"><button data-ad="-1">${icon('arrowLeft', 16)}</button><input type="date" id="apDate" value="${AF.date}" ${AF.all ? 'disabled' : ''}><button data-ad="1">${icon('arrowRight', 16)}</button></div>
        <label class="check"><input type="checkbox" id="apAll" ${AF.all ? 'checked' : ''}> All dates</label>
        <select id="apStatus"><option value="">All statuses</option>${Object.entries(META.statuses).map(([k, v]) => `<option value="${k}" ${AF.status === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
        <select id="apDoc"><option value="">All doctors</option>${DOCS.map((d) => `<option value="${d.id}" ${String(AF.doctor_id) === String(d.id) ? 'selected' : ''}>${esc(d.title + ' ' + d.name)}</option>`).join('')}</select>
        <input class="search" id="apQ" placeholder="Search name, phone, reference…" value="${esc(AF.q)}">
        <button class="btn" id="apCsv">${icon('file', 16)} Export CSV</button>
      </div>
      <div class="card"><div class="tbl-wrap" id="apTable"></div></div>`;
    let rows = [];
    const load = async () => {
      const qs = new URLSearchParams({ ...(AF.all ? {} : { date: AF.date }), status: AF.status, doctor_id: AF.doctor_id, q: AF.q });
      rows = await api('/api/admin/appointments?' + qs);
      if (!AF.all) rows.sort((a, b) => a.time.localeCompare(b.time));
      $('#apTable').innerHTML = rows.length ? `<table class="tbl"><thead><tr><th>${AF.all ? 'Date & time' : 'Time'}</th><th>Patient</th><th>Doctor / service</th><th>Channel</th><th>Status</th><th></th></tr></thead><tbody>
        ${rows.map((a) => `<tr class="click" data-appt="${a.id}"><td class="time">${AF.all ? `${fmtDate(a.date)} · ` : ''}${a.time}<span class="sub ref" style="display:inline-block;margin-top:3px">${a.ref}</span></td>
          <td><b>${esc(a.patient_name)}</b><span class="sub">${fmtPhone(a.patient_phone)} · ${esc(a.patient_no || '')}</span></td>
          <td>${esc(docLabel(a))}<span class="sub">${esc(a.service_name || '—')}</span></td><td>${chan(a.channel)}</td><td>${pill(a.status)}</td>
          <td>${can('bookings.manage') ? `<select class="status-sel" data-status="${a.id}">${Object.entries(META.statuses).map(([k, v]) => `<option value="${k}" ${k === a.status ? 'selected' : ''}>${v}</option>`).join('')}</select>` : ''}</td></tr>`).join('')}
        </tbody></table>` : empty('No appointments match these filters.', 'calendar');
    };
    await load();
    timer = setInterval(() => !document.hidden && $('#modal').hidden && load().catch(() => {}), 30000);
    const reload = () => viewAppointments();
    $('#apDate').onchange = (e) => { AF.date = e.target.value || today(); reload(); };
    $('#apAll').onchange = (e) => { AF.all = e.target.checked; reload(); };
    $('#apStatus').onchange = (e) => { AF.status = e.target.value; load(); };
    $('#apDoc').onchange = (e) => { AF.doctor_id = e.target.value; load(); };
    let qt; $('#apQ').oninput = (e) => { clearTimeout(qt); qt = setTimeout(() => { AF.q = e.target.value; load(); }, 250); };
    $('#apCsv').onclick = () => {
      const head = ['Reference', 'Date', 'Time', 'Patient', 'Patient no', 'Phone', 'Doctor', 'Service', 'Channel', 'Status', 'Fee'];
      const lines = rows.map((a) => [a.ref, a.date, a.time, a.patient_name, a.patient_no, a.patient_phone, docLabel(a), a.service_name, a.channel, META.statuses[a.status], a.fee]);
      const csv = [head, ...lines].map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
      Object.assign(document.createElement('a'), { href: url, download: `appointments-${AF.all ? 'all' : AF.date}.csv` }).click();
    };
    $$('[data-ad]').forEach((b) => (b.onclick = () => { AF.date = addDays(AF.date, +b.dataset.ad); AF.all = false; reload(); }));
    $('#topActions').onclick = (e) => e.target.closest('#apNew') && newBooking({ date: AF.all ? today() : AF.date, after: load });
    $('#apTable').onclick = (e) => { if (e.target.closest('select')) return; const r = e.target.closest('[data-appt]'); r && openAppointment(+r.dataset.appt, load); };
    $('#apTable').onchange = async (e) => {
      const s = e.target.closest('[data-status]'); if (!s) return;
      try { await api('/api/admin/appointments/' + s.dataset.status, { method: 'PATCH', body: { status: s.value } }); toast('Status updated'); load(); } catch (err) { toast(err.message, true); load(); }
    };
  }

  async function openAppointment(id, after) {
    if (!DOCS.length) await loadRefs();
    const a = await api('/api/admin/appointments/' + id);
    const manage = can('bookings.manage');
    modal({ title: `Appointment <span class="ref" style="font-size:15px;vertical-align:middle">${a.ref}</span>`, wide: true,
      body: `<div class="grid-eq">
        <div>
          <div style="display:flex;gap:8px;align-items:center;margin-bottom:14px">${pill(a.status)} ${chan(a.channel)}</div>
          <div class="dl">
            <div><small>Patient</small><b>${esc(a.patient_name)}</b><br><span class="muted">${esc(a.patient_no)}</span></div>
            <div><small>Phone</small>${fmtPhone(a.patient_phone)}${a.patient_email ? `<br><span class="muted">${esc(a.patient_email)}</span>` : ''}</div>
            <div><small>Doctor</small>${esc(docLabel(a))}</div><div><small>Service</small>${esc(a.service_name || '—')}</div>
            <div><small>Date & time</small>${fmtDate(a.date, { weekday: 'long', day: 'numeric', month: 'long' })} · <b>${a.time}</b></div><div><small>Fee</small>${money(a.fee)}</div>
            <div class="full" style="grid-column:1/-1"><small>Reason</small>${esc(a.reason || '—')}</div>
          </div>
          ${manage ? `<div class="sec-title">Change status</div><div style="display:flex;flex-wrap:wrap;gap:6px">${Object.entries(META.statuses).map(([k, v]) => `<button class="btn btn-sm ${k === a.status ? 'btn-primary' : ''}" data-set="${k}">${v}</button>`).join('')}</div>
          <div class="sec-title">Internal notes</div><textarea id="apNotes" rows="3" placeholder="Visible to staff only">${esc(a.notes || '')}</textarea>` : ''}
        </div>
        <div>
          ${manage ? `<div class="sec-title" style="margin-top:0">Reschedule</div>
          <div class="form"><label>Doctor<select id="rsDoc">${DOCS.filter((d) => d.active).map((d) => `<option value="${d.id}" ${d.id === a.doctor_id ? 'selected' : ''}>${esc(d.title + ' ' + d.name)}</option>`).join('')}</select></label>
          <label>Date<input type="date" id="rsDate" value="${a.date}"></label>
          <label class="full">Time<select id="rsTime"></select></label></div>
          <button class="btn btn-sm" id="rsGo" style="margin-top:10px">${icon('calendar', 15)} Move appointment</button>` : ''}
          <div class="sec-title">History</div>
          <ul class="events">${a.events.map((e) => `<li><div><b>${esc(META.statuses[e.status] || e.status)}</b> <span class="muted">· ${dt(e.at)}${e.by_user ? ' · ' + esc(e.by_user) : ''}</span>${e.note ? `<br><span class="muted">${esc(e.note)}</span>` : ''}</div></li>`).join('')}</ul>
        </div></div>`,
      foot: `${manage ? `<button class="btn btn-danger left" id="apDel">${icon('trash', 15)} Delete</button>` : ''}<button class="btn" id="apSlip">${icon('print', 15)} Print slip</button>${manage ? `<button class="btn btn-primary" id="apSaveNotes">Save notes</button>` : '<button class="btn" data-x>Close</button>'}`,
    });
    const done = () => { closeModal(); after && after(); };
    $$('[data-set]').forEach((b) => (b.onclick = async () => { try { await api('/api/admin/appointments/' + id, { method: 'PATCH', body: { status: b.dataset.set } }); toast('Status updated'); done(); } catch (e) { toast(e.message, true); } }));
    $('#apSaveNotes') && ($('#apSaveNotes').onclick = async () => { await api('/api/admin/appointments/' + id, { method: 'PATCH', body: { notes: $('#apNotes').value } }); toast('Notes saved'); done(); });
    $('#apDel') && ($('#apDel').onclick = async () => { if (await confirmBox(`Delete appointment ${a.ref} permanently? To keep a record, set it to “Cancelled” instead.`)) { await api('/api/admin/appointments/' + id, { method: 'DELETE' }); toast('Deleted'); after && after(); } });
    $('#apSlip').onclick = () => printSlip(a);
    if (manage) {
      const loadT = async () => {
        const slots = await api(`/api/admin/slots?doctor_id=${$('#rsDoc').value}&date=${$('#rsDate').value}`);
        $('#rsTime').innerHTML = slots.filter((s) => s.free || s.time === a.time).map((s) => `<option ${s.time === a.time ? 'selected' : ''}>${s.time}</option>`).join('') || '<option value="">No free slots</option>';
      };
      $('#rsDoc').onchange = loadT; $('#rsDate').onchange = loadT; loadT();
      $('#rsGo').onclick = async () => {
        if (!$('#rsTime').value) return toast('Choose a free time', true);
        try { await api('/api/admin/appointments/' + id, { method: 'PATCH', body: { doctor_id: +$('#rsDoc').value, date: $('#rsDate').value, time: $('#rsTime').value } }); toast('Appointment moved'); done(); } catch (e) { toast(e.message, true); }
      };
    }
  }

  function printSlip(a) {
    const w = open('', '_blank', 'width=420,height=600');
    if (!w) return toast('Your browser blocked the print window. Allow pop-ups for this site and try again.', true);
    w.document.write(`<html><head><title>${a.ref}</title><style>body{font-family:system-ui,sans-serif;padding:24px;color:#111}h2{margin:0}table{width:100%;margin-top:14px;border-collapse:collapse}td{padding:6px 0;border-bottom:1px dashed #ccc}td:first-child{color:#666;width:40%}.ref{font-size:26px;font-weight:800;letter-spacing:2px;margin:12px 0}</style></head><body>
      <h2>${esc(META.hospital_name)}</h2><div>Appointment slip</div><div class="ref">${a.ref}</div>
      <table><tr><td>Patient</td><td><b>${esc(a.patient_name)}</b> (${esc(a.patient_no)})</td></tr><tr><td>Phone</td><td>${fmtPhone(a.patient_phone)}</td></tr>
      <tr><td>Doctor</td><td>${esc(docLabel(a))}</td></tr><tr><td>Service</td><td>${esc(a.service_name || '')}</td></tr>
      <tr><td>Date</td><td>${fmtDate(a.date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</td></tr><tr><td>Time</td><td><b>${a.time}</b></td></tr>
      <tr><td>Fee</td><td>${money(a.fee)}</td></tr><tr><td>Status</td><td>${esc(META.statuses[a.status])}</td></tr></table>
      <p style="font-size:12px;color:#666;margin-top:18px">Printed ${new Date().toLocaleString()}</p><script>print()<\/script></body></html>`);
    w.document.close();
  }

  async function newBooking({ date, patient = {}, after } = {}) {
    if (!DOCS.length) await loadRefs();
    const svcs = SVCS.filter((s) => s.active && s.doctors);
    modal({ title: 'New booking', wide: true, body: `<form class="form" id="nbForm">
        <h4>Patient</h4>
        <label>Phone<input name="phone" required value="${esc(patient.phone || '')}" placeholder="07XX XXX XXX" autocomplete="off"><span class="help" id="nbFound"></span></label>
        <label>Full name<input name="name" required value="${esc(patient.name || '')}"></label>
        <label>Date of birth<input type="date" name="dob" value="${esc(patient.dob || '')}"></label>
        <label>Gender<select name="gender"><option value="">—</option><option ${patient.gender === 'Female' ? 'selected' : ''}>Female</option><option ${patient.gender === 'Male' ? 'selected' : ''}>Male</option></select></label>
        <h4>Appointment</h4>
        <label>Service<select name="service_id">${svcs.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select></label>
        <label>Doctor<select name="doctor_id"></select></label>
        <label>Date<input type="date" name="date" value="${date || today()}"></label>
        <label>Time<select name="time"></select><input name="time_manual" type="time" hidden></label>
        <label class="check full"><input type="checkbox" name="walk_in"> Walk-in / outside schedule (choose any time)</label>
        <label class="full">Reason<textarea name="reason" rows="2"></textarea></label>
        <label class="check full"><input type="checkbox" name="notify" checked> Send the confirmation to the patient's WhatsApp automatically</label>
        <div class="full" id="nbErr"></div></form>`,
      foot: `<button class="btn" data-x>Cancel</button><button class="btn btn-primary" id="nbSave">Book appointment</button>` });
    const f = $('#nbForm');
    const updDocs = () => {
      const sid = +f.service_id.value;
      f.doctor_id.innerHTML = DOCS.filter((d) => d.active && d.service_ids.includes(sid)).map((d) => `<option value="${d.id}">${esc(d.title + ' ' + d.name)}</option>`).join('');
      updTimes();
    };
    const updTimes = async () => {
      if (!f.doctor_id.value) { f.time.innerHTML = '<option value="">No doctor</option>'; return; }
      const slots = await api(`/api/admin/slots?doctor_id=${f.doctor_id.value}&date=${f.date.value}`);
      const free = slots.filter((s) => s.free);
      f.time.innerHTML = free.map((s) => `<option>${s.time}</option>`).join('') || '<option value="">No free slots — tick walk-in</option>';
    };
    f.service_id.onchange = updDocs; f.doctor_id.onchange = updTimes; f.date.onchange = updTimes;
    f.walk_in.onchange = () => { f.time.hidden = f.walk_in.checked; f.time_manual.hidden = !f.walk_in.checked; if (f.walk_in.checked && !f.time_manual.value) f.time_manual.value = new Date().toTimeString().slice(0, 5); };
    f.phone.onblur = async () => {
      if (f.phone.value.replace(/\D/g, '').length < 9) return;
      const list = await api('/api/admin/patients?q=' + encodeURIComponent(f.phone.value.replace(/\D/g, '').slice(-9)));
      if (list[0]) { f.name.value ||= list[0].name; f.dob.value ||= list[0].dob; f.gender.value ||= list[0].gender; $('#nbFound').textContent = `✓ Existing patient ${list[0].patient_no}`; } else $('#nbFound').textContent = 'New patient — will be registered';
    };
    updDocs();
    $('#nbSave').onclick = async () => {
      const d = Object.fromEntries(new FormData(f));
      d.walk_in = f.walk_in.checked; d.notify = f.notify.checked;
      if (d.walk_in) d.time = d.time_manual;
      try {
        const r = await api('/api/admin/appointments', { method: 'POST', body: d });
        const waNote = r.whatsapp === 'off' ? '' : /^(sent|delivered)/.test(r.whatsapp) ? `<div class="ok-box" style="margin-top:12px">${icon('whatsapp', 16)} WhatsApp confirmation sent to +${esc(r.patient_phone)}</div>` : `<div class="err" style="margin-top:12px">WhatsApp confirmation not delivered (${esc(r.whatsapp)}). Copy the message below and send it yourself.</div>`;
        modal({ title: 'Booked ✓', body: `<p>Reference <span class="ref">${r.ref}</span> — ${esc(r.patient_name)}, ${fmtDate(r.date)} at <b>${r.time}</b>.</p>${waNote}<div class="sec-title">Message for the patient</div><div class="msg-preview">${esc(r.message)}</div>`,
          foot: `<button class="btn" id="cpMsg">${icon('copy', 15)} Copy message</button><button class="btn" id="slip2">${icon('print', 15)} Print slip</button><button class="btn btn-primary" data-x>Done</button>` });
        $('#cpMsg').onclick = () => navigator.clipboard?.writeText(r.message).then(() => toast('Copied'));
        $('#slip2').onclick = () => printSlip(r);
        after && after();
      } catch (e) { $('#nbErr').innerHTML = `<div class="err">${esc(e.message)}</div>`; }
    };
  }

  // ======================= PATIENTS =======================
  const PATIENT_FIELDS = [
    { k: 'name', label: 'Full name', required: true }, { k: 'phone', label: 'Phone', required: true },
    { k: 'email', label: 'Email', type: 'email' }, { k: 'dob', label: 'Date of birth', type: 'date' },
    { k: 'gender', label: 'Gender', type: 'select', options: [['', '—'], 'Female', 'Male'] }, { k: 'address', label: 'Address' },
    { k: 'notes', label: 'Notes (staff only)', type: 'textarea', full: true, rows: 3 },
  ];
  async function viewPatients() {
    setHead('Patients', can('patients.manage') ? `<button class="btn btn-primary" id="ptNew">${icon('plus', 16)} Add patient</button>` : '');
    $('#view').innerHTML = `<div class="toolbar"><input class="search" id="ptQ" placeholder="Search name, phone, patient no…"></div><div class="card"><div class="tbl-wrap" id="ptTable"></div></div>`;
    const load = async (q = '') => {
      const rows = await api('/api/admin/patients?q=' + encodeURIComponent(q));
      $('#ptTable').innerHTML = rows.length ? `<table class="tbl"><thead><tr><th>Patient</th><th>Phone</th><th>Gender / DOB</th><th class="num">Visits</th><th>Last visit</th><th>Registered</th></tr></thead><tbody>
        ${rows.map((p) => `<tr class="click" data-pt="${p.id}"><td><b>${esc(p.name)}</b><span class="sub">${esc(p.patient_no)}</span></td><td>${fmtPhone(p.phone)}</td><td>${esc(p.gender || '—')}<span class="sub">${esc(p.dob || '')}</span></td><td class="num">${p.visits}</td><td>${p.last_visit ? fmtDate(p.last_visit) : '—'}</td><td>${dt(p.created_at)}</td></tr>`).join('')}</tbody></table>` : empty('No patients found.', 'users');
    };
    await load();
    let qt; $('#ptQ').oninput = (e) => { clearTimeout(qt); qt = setTimeout(() => load(e.target.value), 250); };
    $('#ptTable').onclick = (e) => { const r = e.target.closest('[data-pt]'); r && openPatient(+r.dataset.pt, () => load($('#ptQ').value)); };
    $('#topActions').onclick = (e) => e.target.closest('#ptNew') && formModal({ title: 'Add patient', fields: PATIENT_FIELDS, onSave: async (d) => { await api('/api/admin/patients', { method: 'POST', body: d }); toast('Patient saved'); load(); } });
  }
  async function openPatient(id, after) {
    const p = await api('/api/admin/patients/' + id);
    const manage = can('patients.manage');
    modal({ title: esc(p.name), wide: true, body: `<div class="grid-eq"><div>${manage ? formHTML(PATIENT_FIELDS, p) : `<div class="dl">${PATIENT_FIELDS.map((f) => `<div><small>${f.label}</small>${esc(p[f.k] || '—')}</div>`).join('')}</div>`}</div>
      <div><div class="sec-title" style="margin-top:0">${esc(p.patient_no)} · ${p.appointments.length} appointment${p.appointments.length === 1 ? '' : 's'}</div>
      ${p.appointments.length ? `<table class="tbl"><tbody>${p.appointments.map((a) => `<tr><td class="time">${fmtDate(a.date)}<span class="sub">${a.time}</span></td><td>${esc(a.service_name || '')}<span class="sub">${esc(docLabel(a))}</span></td><td>${pill(a.status)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">No appointments yet.</p>'}</div></div>`,
      foot: `${manage ? `<button class="btn btn-danger left" id="ptDel">${icon('trash', 15)} Delete</button>` : ''}${can('bookings.manage') ? `<button class="btn" id="ptBook">${icon('calendar', 15)} Book appointment</button>` : ''}${manage ? '<button class="btn btn-primary" id="ptSave">Save</button>' : '<button class="btn" data-x>Close</button>'}` });
    $('#ptBook') && ($('#ptBook').onclick = () => newBooking({ patient: p, after }));
    $('#ptSave') && ($('#ptSave').onclick = async () => { try { await api('/api/admin/patients/' + id, { method: 'PUT', body: readForm($('#mform'), PATIENT_FIELDS) }); toast('Saved'); closeModal(); after(); } catch (e) { $('#mErr').innerHTML = `<div class="err">${esc(e.message)}</div>`; } });
    $('#ptDel') && ($('#ptDel').onclick = async () => { if (await confirmBox(`Delete ${esc(p.name)} and all their appointments? This cannot be undone.`)) { await api('/api/admin/patients/' + id, { method: 'DELETE' }); toast('Patient deleted'); after(); } });
  }

  // ======================= DOCTORS & SCHEDULES =======================
  async function viewDoctors() {
    await loadRefs();
    setHead('Doctors & schedules', can('doctors.manage') ? `<button class="btn btn-primary" id="dNew">${icon('plus', 16)} Add doctor</button>` : '');
    const svcName = (id) => SVCS.find((s) => s.id === id)?.name;
    $('#view').innerHTML = DOCS.length ? `<div class="docs">${DOCS.map((d) => {
      const days = [...new Set(d.schedule.map((s) => s.weekday))].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((w) => DAYS[w].slice(0, 3));
      return `<div class="card dcard ${d.active ? '' : 'inactive'}"><div class="dcard-top"><div class="av-lg" style="${d.photo_url ? `background-image:url('${esc(d.photo_url)}')` : ''}">${d.photo_url ? '' : initials(d.name)}</div>
        <div><h3>${esc(d.title + ' ' + d.name)}</h3><div class="muted">${esc(d.specialty)}${d.active ? '' : ' · <b>Hidden</b>'}</div></div></div>
        <div class="chips">${d.service_ids.map((s) => `<span class="chip">${esc(svcName(s) || '')}</span>`).join('') || '<span class="muted">No services</span>'}</div>
        <div class="muted" style="font-size:13px">${icon('calendar', 14)} ${days.join(', ') || 'No schedule set'}</div>
        <div class="acts">${can('schedules.manage') ? `<button class="btn btn-sm" data-sch="${d.id}">${icon('clock', 15)} Schedule</button>` : ''}${can('doctors.manage') ? `<button class="btn btn-sm" data-ed="${d.id}">${icon('edit', 15)} Edit</button><button class="btn btn-sm btn-danger" data-del="${d.id}" style="flex:0">${icon('trash', 15)}</button>` : ''}</div></div>`;
    }).join('')}</div>` : `<div class="card">${empty('No doctors yet.', 'stethoscope')}</div>`;
    const fields = () => [
      { k: 'title', label: 'Title', default: 'Dr.' }, { k: 'name', label: 'Full name', required: true },
      { k: 'specialty', label: 'Specialty' }, { k: 'years_exp', label: 'Years of experience', type: 'number' },
      { k: 'languages', label: 'Languages', full: true }, { k: 'bio', label: 'Short bio', type: 'textarea', full: true, rows: 3 },
      { k: 'photo_url', label: 'Photo', type: 'image', full: true }, { k: 'phone', label: 'Phone (internal)' }, { k: 'email', label: 'Email (internal)' },
      { k: 'service_ids', label: 'Services this doctor offers', type: 'multi', full: true, options: SVCS.map((s) => [s.id, s.name]) },
      { k: 'sort', label: 'Display order', type: 'number' }, { k: 'active', label: 'Show on website & accept bookings', type: 'checkbox', default: 1 },
    ];
    const edit = (d = {}) => formModal({ title: d.id ? 'Edit doctor' : 'Add doctor', wide: true, fields: fields(), data: d,
      onSave: async (v) => { await api('/api/admin/doctors' + (d.id ? '/' + d.id : ''), { method: d.id ? 'PUT' : 'POST', body: v }); toast('Doctor saved'); viewDoctors(); } });
    $('#topActions').onclick = (e) => e.target.closest('#dNew') && edit();
    $('#view').onclick = async (e) => {
      const ed = e.target.closest('[data-ed]'); if (ed) return edit(DOCS.find((d) => d.id === +ed.dataset.ed));
      const sc = e.target.closest('[data-sch]'); if (sc) return scheduleEditor(DOCS.find((d) => d.id === +sc.dataset.sch));
      const del = e.target.closest('[data-del]');
      if (del) { const d = DOCS.find((x) => x.id === +del.dataset.del); if (await confirmBox(`Delete ${esc(d.title + ' ' + d.name)}? Past appointments are kept but lose the doctor link. Tip: untick “Show on website” to hide instead.`)) { await api('/api/admin/doctors/' + d.id, { method: 'DELETE' }); toast('Deleted'); viewDoctors(); } }
    };
  }

  async function scheduleEditor(d) {
    let blocks = d.schedule.map((b) => ({ ...b }));
    const order = [1, 2, 3, 4, 5, 6, 0];
    const blockRow = (b, i) => `<div class="block" data-i="${i}"><input type="time" data-f="start_time" value="${b.start_time}"> to <input type="time" data-f="end_time" value="${b.end_time}">
      <select data-f="slot_min">${[10, 15, 20, 30, 45, 60].map((m) => `<option value="${m}" ${+b.slot_min === m ? 'selected' : ''}>${m} min slots</option>`).join('')}</select>
      <button type="button" class="icon-btn" data-rm="${i}" title="Remove">${icon('x', 15)}</button></div>`;
    const draw = () => {
      $('#week').innerHTML = order.map((w) => `<div class="wday"><b>${DAYS[w]}</b><div class="blocks">${blocks.map((b, i) => (b.weekday === w ? blockRow(b, i) : '')).join('') || '<span class="muted" style="padding-top:7px">Not working</span>'}
        <button type="button" class="btn btn-sm add-block" data-add="${w}">${icon('plus', 14)} Add hours</button></div></div>`).join('');
    };
    const ex = await api(`/api/admin/doctors/${d.id}/exceptions`);
    const drawEx = (list) => ($('#exList').innerHTML = list.length ? `<table class="tbl"><tbody>${list.map((x) => `<tr><td>${fmtDate(x.date, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}</td><td>${x.type === 'off' ? '<span class="pill s-cancelled">Day off</span>' : `<span class="pill s-checked_in">${x.start_time}–${x.end_time}</span>`}</td><td class="muted">${esc(x.note)}</td><td><button class="icon-btn" data-exdel="${x.id}">${icon('trash', 15)}</button></td></tr>`).join('')}</tbody></table>` : '<p class="muted">No leave or special days.</p>');
    modal({ title: `Schedule — ${esc(d.title + ' ' + d.name)}`, wide: true,
      body: `<div class="tabs" id="schTabs"><button class="on" data-t="w">Weekly hours</button><button data-t="e">Leave & special days</button></div>
        <div id="tW" style="margin-top:16px"><p class="muted" style="margin-top:0">These hours create the bookable slots on the website and WhatsApp. Existing bookings are kept when you change hours.</p><div class="week" id="week"></div></div>
        <div id="tE" hidden style="margin-top:16px">
          <form class="form" id="exForm"><label>From<input type="date" name="date" required value="${today()}"></label><label>To (optional)<input type="date" name="date_to"></label>
          <label>Type<select name="type"><option value="off">Day off / leave (no bookings)</option><option value="custom">Different hours that day</option></select></label>
          <label>Note<input name="note" placeholder="e.g. Conference, public holiday"></label>
          <label class="ex-custom" hidden>Start<input type="time" name="start_time" value="09:00"></label><label class="ex-custom" hidden>End<input type="time" name="end_time" value="13:00"></label>
          <div class="full"><button class="btn btn-primary btn-sm" id="exAdd">${icon('plus', 14)} Add</button> <span id="exMsg" class="muted"></span></div></form>
          <div class="sec-title">Upcoming</div><div id="exList"></div></div>`,
      foot: `<button class="btn" data-x>Close</button><button class="btn btn-primary" id="schSave">Save weekly hours</button>` });
    draw(); drawEx(ex);
    $('#schTabs').onclick = (e) => { const t = e.target.closest('[data-t]'); if (!t) return; $$('#schTabs button').forEach((b) => b.classList.toggle('on', b === t)); $('#tW').hidden = t.dataset.t !== 'w'; $('#tE').hidden = t.dataset.t !== 'e'; $('#schSave').hidden = t.dataset.t !== 'w'; };
    $('#week').onclick = (e) => {
      const add = e.target.closest('[data-add]'); if (add) { const w = +add.dataset.add; const last = blocks.filter((b) => b.weekday === w).pop(); blocks.push({ weekday: w, start_time: last ? last.end_time : '08:00', end_time: last ? '17:00' : '12:00', slot_min: last?.slot_min || 30 }); draw(); }
      const rm = e.target.closest('[data-rm]'); if (rm) { blocks.splice(+rm.dataset.rm, 1); draw(); }
    };
    $('#week').onchange = (e) => { const row = e.target.closest('[data-i]'); if (row) blocks[+row.dataset.i][e.target.dataset.f] = e.target.value; };
    $('#schSave').onclick = async () => {
      try { const r = await api(`/api/admin/doctors/${d.id}/schedule`, { method: 'PUT', body: { blocks } }); toast(`Schedule saved (${r.blocks} blocks)`); closeModal(); viewDoctors(); } catch (e) { toast(e.message, true); }
    };
    const exf = $('#exForm');
    exf.type.onchange = () => $$('.ex-custom').forEach((x) => (x.hidden = exf.type.value !== 'custom'));
    $('#exAdd').onclick = async (e) => {
      e.preventDefault();
      try {
        const r = await api(`/api/admin/doctors/${d.id}/exceptions`, { method: 'POST', body: Object.fromEntries(new FormData(exf)) });
        $('#exMsg').innerHTML = r.affected_bookings ? `<b style="color:var(--bad)">⚠ ${r.affected_bookings} existing booking(s) fall in this period — please reschedule them in Appointments.</b>` : `Added ${r.days} day(s).`;
        drawEx(await api(`/api/admin/doctors/${d.id}/exceptions`));
      } catch (err) { toast(err.message, true); }
    };
    $('#exList').onclick = async (e) => { const b = e.target.closest('[data-exdel]'); if (!b) return; await api('/api/admin/exceptions/' + b.dataset.exdel, { method: 'DELETE' }); drawEx(await api(`/api/admin/doctors/${d.id}/exceptions`)); };
  }

  // ======================= SLIDESHOW =======================
  const SLIDE_KINDS = [['photo', 'Photo'], ['video', 'Video'], ['art', 'Text on colour (placeholder, no photo)']];
  const SLIDE_LINKS = [['#book', 'Open booking'], ['#whatsapp', 'Open WhatsApp chat'], ['#about-us', 'Go to About us'], ['#services', 'Go to Services'], ['#doctors', 'Go to Doctors'], ['#contact', 'Go to Contact']];
  const slideThumb = (s, i) => {
    const th = [['#0b8a4f', '#3cbf7f'], ['#1a6fc0', '#4aa3ec'], ['#0b7a66', '#2fb39a'], ['#145c9e', '#3f94dc'], ['#2f7d3b', '#6cbf58'], ['#0d6f8e', '#36b0cf']][i % 6];
    if (s.kind === 'photo') return `<div class="sthumb" style="background-image:url('${esc(s.media_url)}')"></div>`;
    if (s.kind === 'video') return `<div class="sthumb sthumb-v">${/youtu/.test(s.media_url) ? icon('play', 30) + '<small>YouTube</small>' : `<video src="${esc(s.media_url)}" muted preload="metadata"></video>${icon('play', 30)}`}</div>`;
    return `<div class="sthumb" style="background:linear-gradient(140deg,${th[0]},${th[1]})">${s.icon === 'logo' && META.logo_mark_url ? `<span class="sthumb-logo"><img src="${esc(META.logo_mark_url)}" alt=""></span>` : icon(s.icon === 'logo' ? 'plusSquare' : s.icon || 'plusSquare', 40)}</div>`;
  };
  async function viewSlides() {
    await loadRefs();
    setHead('Front-page slideshow', `<a class="btn" href="/" target="_blank">${icon('home', 16)} Preview website</a><button class="btn" id="slNew">${icon('plus', 16)} Add one slide</button><label class="btn btn-primary" for="slBulk">${icon('image', 16)} Upload photos & videos</label><input type="file" id="slBulk" accept="image/*,video/mp4,video/webm" multiple hidden>`);
    const rows = await api('/api/admin/slides');
    const media = rows.filter((r) => r.kind !== 'art'), placeholders = rows.filter((r) => r.kind === 'art' && r.active);
    $('#view').innerHTML = `<div class="drop" id="slDrop"><span class="drop-ic">${icon('image', 30)}</span><div><b>Add your clinic's photos and videos</b><p class="muted">Drag files here or use <b>Upload photos & videos</b>. Each file becomes a full-width slide on the home page. Photos: JPG, PNG or WEBP. Videos: MP4 or WEBM up to 40 MB, or paste a YouTube link with “Add one slide”. Landscape files at least 1600 px wide look best.</p>
        ${placeholders.length ? `<p class="drop-warn">${icon('sparkle', 15)} ${placeholders.length} coloured placeholder slide${placeholders.length > 1 ? 's are' : ' is'} showing until you add real media. ${media.length ? `<button class="btn btn-sm" id="slHidePh">Hide placeholders</button>` : ''}</p>` : ''}</div>
        <div class="drop-progress" id="slProg" hidden></div></div>
      ${rows.length ? `<div class="slides-list">${rows.map((s, i) => `<div class="card scard ${s.active ? '' : 'inactive'}" data-sl="${s.id}">${slideThumb(s, i)}
        <div class="scard-b"><div class="chips"><span class="chip">${SLIDE_KINDS.find((k) => k[0] === s.kind)[1].split(' (')[0]}</span>${s.active ? '' : '<span class="chip">Hidden</span>'}${s.eyebrow ? `<span class="chip">${esc(s.eyebrow)}</span>` : ''}</div>
        <b>${esc(s.title) || '<span class="muted">No text — media only</span>'}</b><span class="muted">${esc(s.subtitle).slice(0, 110)}</span></div>
        <div class="scard-a"><button class="icon-btn" data-up="${i}" ${i ? '' : 'disabled'} title="Move earlier">${icon('arrowLeft', 15)}</button><button class="icon-btn" data-down="${i}" ${i < rows.length - 1 ? '' : 'disabled'} title="Move later">${icon('arrowRight', 15)}</button>
          <button class="btn btn-sm" data-sedit="${s.id}">${icon('edit', 14)} Edit</button><button class="icon-btn" data-sdel="${s.id}" title="Delete">${icon('trash', 15)}</button></div></div>`).join('')}</div>`
      : `<div class="card">${empty('No slides yet. The home page shows your hero headline until you add one.', 'image')}</div>`}`;
    const fields = () => [
      { k: 'kind', label: 'Slide type', type: 'select', options: SLIDE_KINDS },
      { k: 'eyebrow', label: 'Small label (optional)', help: 'e.g. Dentistry, New, Open on Saturday' },
      { k: 'title', label: 'Headline (optional for photos and videos)', full: true, help: 'Leave empty to show only the photo or video. The last two words are shown in the accent colour.' },
      { k: 'subtitle', label: 'Text', type: 'textarea', full: true, rows: 2 },
      { k: 'media_url', label: 'Photo or video', type: 'media', full: true, help: 'Upload a photo (JPG/PNG/WEBP, max 4 MB) or video (MP4/WEBM, max 40 MB), or paste an image, video or YouTube link.' },
      { k: 'icon', label: 'Icon (designed slides)', type: 'select', options: [['logo', 'Clinic logo symbol'], ...ICON_CHOICES.concat(['plusSquare', 'sparkle', 'calendar', 'whatsapp'])] },
      { k: 'service_id', label: 'Linked service', type: 'select', options: [['', '— none —'], ...SVCS.map((s) => [s.id, s.name])], help: 'Shows its doctors and next free slot; the button books it.' },
      { k: 'button_label', label: 'Button text', help: 'Leave empty for no button' },
      { k: 'button_link', label: 'Button action', type: 'select', options: SLIDE_LINKS },
      { k: 'button_url', label: 'Or a web link for the button (optional)', full: true, help: 'Overrides the action above, e.g. https://…' },
      { k: 'active', label: 'Show on website', type: 'checkbox', default: 1 },
    ];
    const edit = (s = {}) => {
      const data = { ...s, button_url: s.button_link && !s.button_link.startsWith('#') ? s.button_link : '', button_link: s.button_link?.startsWith('#') ? s.button_link : '#book', service_id: s.service_id ?? '' };
      formModal({ title: s.id ? 'Edit slide' : 'Add slide', wide: true, fields: fields(), data,
        onOpen: (box) => {
          const f = $('#mform', box);
          const sync = () => { const art = f.kind.value === 'art'; f.media_url.closest('label').hidden = art; f.icon.closest('label').hidden = !art; };
          f.media_url.closest('label').querySelector('input[type=file]').accept = 'image/*,video/mp4,video/webm';
          f.kind.onchange = sync; sync();
        },
        onSave: async (v) => {
          v.button_link = v.button_url.trim() || v.button_link; delete v.button_url;
          v.sort = s.id ? s.sort : rows.length;
          await api('/api/admin/slides' + (s.id ? '/' + s.id : ''), { method: s.id ? 'PUT' : 'POST', body: v });
          toast('Slide saved — it is live on the website'); viewSlides();
        } });
    };
    $('#topActions').onclick = (e) => e.target.closest('#slNew') && edit({ kind: 'photo', active: 1 });
    const bulk = async (files) => {
      files = [...files].filter((f) => /^(image|video)\//.test(f.type));
      if (!files.length) return toast('Choose photos (JPG, PNG, WEBP) or videos (MP4, WEBM)', true);
      const prog = $('#slProg'); prog.hidden = false;
      let done = 0, sort = rows.length;
      for (const f of files) {
        prog.innerHTML = `${icon('refresh', 16)} Uploading ${esc(f.name)} (${done + 1} of ${files.length})…`;
        try {
          const vid = f.type.startsWith('video/');
          if (f.size > (vid ? 40 : 15) * 1024 * 1024) throw new Error(`${f.name} is too large${vid ? ' (videos max 40 MB — use a YouTube link instead)' : ''}`);
          const data_url = vid ? await readFile(f) : await shrinkImage(f);
          const { url } = await api('/api/admin/upload', { method: 'POST', body: { data_url } });
          await api('/api/admin/slides', { method: 'POST', body: { kind: vid ? 'video' : 'photo', title: '', media_url: url, active: 1, sort: sort++ } });
          done++;
        } catch (err) { toast(err.message, true); }
      }
      prog.hidden = true;
      if (done) {
        // put photos & videos first, coloured placeholders after them
        const all = await api('/api/admin/slides');
        await api('/api/admin/slides/order', { method: 'POST', body: { ids: [...all.filter((r) => r.kind !== 'art'), ...all.filter((r) => r.kind === 'art')].map((r) => r.id) } });
        toast(`${done} slide${done > 1 ? 's' : ''} added — live on the website`);
        const ph = rows.filter((r) => r.kind === 'art' && r.active);
        if (ph.length && await confirmBox(`Hide the ${ph.length} coloured placeholder slide${ph.length > 1 ? 's' : ''} so only your photos and videos show? You can show them again any time.`, 'Hide placeholders')) await hidePlaceholders(ph);
      }
      viewSlides();
    };
    const hidePlaceholders = async (ph) => { for (const r of ph) await api('/api/admin/slides/' + r.id, { method: 'PUT', body: { ...r, active: 0 } }); toast('Placeholders hidden'); };
    $('#slBulk').onchange = (e) => { bulk(e.target.files); e.target.value = ''; };
    const drop = $('#slDrop');
    ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
    ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
    drop.addEventListener('drop', (e) => bulk(e.dataTransfer.files));
    $('#slHidePh') && ($('#slHidePh').onclick = async () => { await hidePlaceholders(placeholders); viewSlides(); });
    $('#view').onclick = async (e) => {
      const ed = e.target.closest('[data-sedit]'); if (ed) return edit(rows.find((x) => x.id === +ed.dataset.sedit));
      const mv = e.target.closest('[data-up],[data-down]');
      if (mv) { const i = +(mv.dataset.up ?? mv.dataset.down); const j = mv.dataset.up !== undefined ? i - 1 : i + 1; const ids = rows.map((r) => r.id); [ids[i], ids[j]] = [ids[j], ids[i]]; await api('/api/admin/slides/order', { method: 'POST', body: { ids } }); return viewSlides(); }
      const del = e.target.closest('[data-sdel]');
      if (del) { const s = rows.find((x) => x.id === +del.dataset.sdel); if (await confirmBox(`Delete the slide “${esc(s.title || 'media only')}”? Tip: untick “Show on website” to hide it instead.`)) { await api('/api/admin/slides/' + s.id, { method: 'DELETE' }); toast('Slide deleted'); viewSlides(); } }
    };
  }

  // ======================= SERVICES =======================
  async function viewServices() {
    setHead('Services', `<button class="btn btn-primary" id="sNew">${icon('plus', 16)} Add service</button>`);
    const rows = await api('/api/admin/services');
    $('#view').innerHTML = `<div class="card"><div class="tbl-wrap">${rows.length ? `<table class="tbl"><thead><tr><th>Service</th><th>Category</th><th class="num">Price</th><th class="num">Duration</th><th class="num">Doctors</th><th>Status</th><th></th></tr></thead><tbody>
      ${rows.map((s) => `<tr class="click ${s.active ? '' : 'inactive'}" data-s="${s.id}"><td><div style="display:flex;gap:10px;align-items:center"><span style="color:var(--brand)">${icon(s.icon, 20)}</span><div><b>${esc(s.name)}</b><span class="sub">${esc(s.description).slice(0, 70)}${s.description.length > 70 ? '…' : ''}</span></div></div></td>
        <td>${esc(s.category)}</td><td class="num">${money(s.price)}</td><td class="num">${s.duration_min} min</td><td class="num">${s.doctors}</td><td>${s.active ? '<span class="pill s-completed">Visible</span>' : '<span class="pill">Hidden</span>'}${s.featured ? ' <span class="pill s-confirmed">Featured</span>' : ''}</td>
        <td><button class="icon-btn" data-sdel="${s.id}">${icon('trash', 15)}</button></td></tr>`).join('')}</tbody></table>` : empty('No services yet.')}</div></div>`;
    const fields = [
      { k: 'name', label: 'Service name', required: true }, { k: 'category', label: 'Category', default: 'Specialist', help: 'e.g. Primary care, Specialist, Diagnostics' },
      { k: 'description', label: 'Description', type: 'textarea', full: true, rows: 3 },
      { k: 'price', label: `Price (${META.currency})`, type: 'number' }, { k: 'duration_min', label: 'Typical duration (minutes)', type: 'number', default: 30 },
      { k: 'icon', label: 'Icon', type: 'select', options: ICON_CHOICES }, { k: 'sort', label: 'Display order', type: 'number' },
      { k: 'active', label: 'Show on website', type: 'checkbox', default: 1 }, { k: 'featured', label: 'Featured', type: 'checkbox' },
    ];
    const edit = (s = {}) => formModal({ title: s.id ? 'Edit service' : 'Add service', fields, data: s, onSave: async (v) => { await api('/api/admin/services' + (s.id ? '/' + s.id : ''), { method: s.id ? 'PUT' : 'POST', body: v }); toast('Service saved'); viewServices(); } });
    $('#topActions').onclick = (e) => e.target.closest('#sNew') && edit();
    $('#view').onclick = async (e) => {
      const del = e.target.closest('[data-sdel]');
      if (del) { e.stopPropagation(); const s = rows.find((x) => x.id === +del.dataset.sdel); if (await confirmBox(`Delete service “${esc(s.name)}”? Tip: untick “Show on website” to hide it instead.`)) { await api('/api/admin/services/' + s.id, { method: 'DELETE' }); toast('Deleted'); viewServices(); } return; }
      const r = e.target.closest('[data-s]'); r && edit(rows.find((x) => x.id === +r.dataset.s));
    };
  }

  // ======================= POSTS =======================
  async function viewPosts() {
    setHead('News & posts', `<button class="btn btn-primary" id="pNew">${icon('plus', 16)} New post</button>`);
    const rows = await api('/api/admin/posts');
    $('#view').innerHTML = `<div class="card"><div class="tbl-wrap">${rows.length ? `<table class="tbl"><thead><tr><th>Title</th><th>Category</th><th>Status</th><th>Updated</th><th></th></tr></thead><tbody>
      ${rows.map((p) => `<tr class="click" data-p="${p.id}"><td><b>${esc(p.title)}</b><span class="sub">${esc(p.excerpt).slice(0, 90)}</span></td><td>${esc(p.category)}</td>
        <td>${p.published ? '<span class="pill s-completed">Published</span>' : '<span class="pill">Draft</span>'}${p.pinned ? ' <span class="pill s-pending">Pinned</span>' : ''}</td><td>${dt(p.updated_at)}</td>
        <td><button class="icon-btn" data-pdel="${p.id}">${icon('trash', 15)}</button></td></tr>`).join('')}</tbody></table>` : empty('No posts yet. Share news, announcements or health tips.', 'news')}</div></div>`;
    const fields = [
      { k: 'title', label: 'Title', required: true, full: true },
      { k: 'category', label: 'Category', type: 'select', options: ['News', 'Announcement', 'Health tip', 'Event', 'Careers'] }, { k: 'slug', label: 'URL slug (optional)' },
      { k: 'excerpt', label: 'Short summary', full: true }, { k: 'body', label: 'Content', type: 'textarea', full: true, rows: 10 },
      { k: 'cover_url', label: 'Cover image', type: 'image', full: true },
      { k: 'published', label: 'Published (visible on website)', type: 'checkbox', default: 1 }, { k: 'pinned', label: 'Pin to top', type: 'checkbox' },
    ];
    const edit = (p = {}) => formModal({ title: p.id ? 'Edit post' : 'New post', wide: true, fields, data: p, onSave: async (v) => { await api('/api/admin/posts' + (p.id ? '/' + p.id : ''), { method: p.id ? 'PUT' : 'POST', body: v }); toast('Post saved'); viewPosts(); } });
    $('#topActions').onclick = (e) => e.target.closest('#pNew') && edit();
    $('#view').onclick = async (e) => {
      const del = e.target.closest('[data-pdel]');
      if (del) { e.stopPropagation(); if (await confirmBox('Delete this post?')) { await api('/api/admin/posts/' + del.dataset.pdel, { method: 'DELETE' }); toast('Deleted'); viewPosts(); } return; }
      const r = e.target.closest('[data-p]'); r && edit(rows.find((x) => x.id === +r.dataset.p));
    };
  }

  // ======================= SETTINGS =======================
  const SETTINGS_GROUPS = [
    ['Hospital information', [
      { k: 'hospital_name', label: 'Hospital name' }, { k: 'tagline', label: 'Tagline' },
      { k: 'phone', label: 'Main phone' }, { k: 'emergency_phone', label: 'Emergency number' },
      { k: 'email', label: 'Email' }, { k: 'whatsapp_number', label: 'WhatsApp number (digits, with country code)', help: 'Used for the “Book on WhatsApp” buttons, e.g. 250788000000' },
      { k: 'address', label: 'Address', full: true }, { k: 'opening_hours', label: 'Opening hours', full: true },
      { k: 'map_embed_url', label: 'Google Maps embed URL (optional)', full: true, help: 'Google Maps → Share → Embed a map → copy the src="…" link' },
      { k: 'logo_url', label: 'Logo (for light backgrounds)', type: 'image', full: true },
      { k: 'logo_light_url', label: 'Logo for dark backgrounds (footer, staff portal)', type: 'image', full: true },
      { k: 'logo_mark_url', label: 'Logo symbol (small icon, chat avatar)', type: 'image', full: true },
    ]],
    ['Homepage & About us', [
      { k: 'hero_title', label: 'Hero headline', full: true }, { k: 'hero_subtitle', label: 'Hero text', type: 'textarea', full: true, rows: 2 },
      { k: 'about_title', label: 'About headline', full: true }, { k: 'about_text', label: 'About text', type: 'textarea', full: true, rows: 3 },
      { k: 'stat_years', label: 'Years of experience' }, { k: 'stat_doctors', label: 'Medical staff' }, { k: 'stat_patients', label: 'Patients treated' }, { k: 'stat_insurances', label: 'Insurance partners' },
      { k: 'about_motto', label: 'Motto (About us)', full: true }, { k: 'mission_text', label: 'Mission', type: 'textarea', full: true, rows: 2 }, { k: 'vision_text', label: 'Vision', type: 'textarea', full: true, rows: 2 },
      { k: 'values_text', label: 'Values', type: 'textarea', full: true, rows: 5, help: 'One value per line, written as: Title | short description' }, { k: 'languages_text', label: 'Languages spoken (comma separated)', full: true },
      { k: 'facebook_url', label: 'Facebook link' }, { k: 'instagram_url', label: 'Instagram link' }, { k: 'linkedin_url', label: 'LinkedIn link' }, { k: 'x_url', label: 'X (Twitter) link' },
    ]],
    ['Booking rules', [
      { k: 'auto_confirm', label: 'Confirm online & WhatsApp bookings automatically', type: 'checkbox', full: true, help: 'If off, new bookings stay “Pending” until reception confirms them.' },
      { k: 'booking_window_days', label: 'How many days ahead patients can book', type: 'number' },
      { k: 'country_code', label: 'Default country code', help: 'Used to normalise local numbers, e.g. 250' },
      { k: 'timezone', label: 'Time zone', help: 'e.g. Africa/Kigali' }, { k: 'currency', label: 'Currency' },
    ]],
    ['Patient messages', [
      { k: 'booking_message', label: 'Booking confirmation message', type: 'textarea', full: true, rows: 9 },
      { k: 'status_message', label: 'Status update message', type: 'textarea', full: true, rows: 4, help: 'Placeholders: {name} {ref} {service} {doctor} {date} {time} {status} {hospital} {phone} {address}' },
    ]],
    ['Branding', [{ k: 'primary_color', label: 'Primary colour', type: 'color' }, { k: 'accent_color', label: 'Accent colour', type: 'color' }]],
  ];
  async function viewSettings(arg) {
    setHead('Website & clinic info', `<a class="btn" href="/" target="_blank">${icon('home', 16)} Preview website</a>`);
    const s = await api('/api/admin/settings');
    let cur = Number(arg) || 0;
    const draw = () => {
      const [title, fields] = SETTINGS_GROUPS[cur];
      $('#view').innerHTML = `<div class="settings"><div class="set-nav">${SETTINGS_GROUPS.map(([t], i) => `<button class="${i === cur ? 'on' : ''}" data-g="${i}">${t}</button>`).join('')}</div>
        <div class="card"><div class="card-h"><h3>${title}</h3><button class="btn btn-primary" id="setSave">Save changes</button></div><div class="card-b">${formHTML(fields, s)}</div></div></div>`;
      wireUploads($('#view'));
      $('#setSave').onclick = async () => {
        const v = readForm($('#mform'), fields);
        try { await api('/api/admin/settings', { method: 'PUT', body: v }); Object.assign(s, v); toast('Saved — the website is updated'); if (v.hospital_name) { META.hospital_name = v.hospital_name; $('#sideHospital').textContent = v.hospital_name; } } catch (e) { toast(e.message, true); }
      };
    };
    draw();
    $('#view').onclick = (e) => { const g = e.target.closest('[data-g]'); if (g) { cur = +g.dataset.g; draw(); } };
  }

  // ======================= WHATSAPP =======================
  let waTab = 'inbox', waPhone = null;
  async function viewWhatsApp() {
    const st = await api('/api/admin/whatsapp/status');
    setHead('WhatsApp');
    $('#view').innerHTML = `
      <div class="kpis" style="grid-template-columns:repeat(4,1fr)">
        <div class="card kpi"><small>Connection</small><b style="font-size:18px;padding:8px 0"><span class="status-dot ${st.connected ? 'on' : ''}">${st.connected ? 'Connected' : 'Not connected'}</span></b><i>${st.connected ? 'Bot is answering patients' : 'Use the Simulator, then connect'}</i></div>
        <div class="card kpi"><small>Received today</small><b>${st.received_today}</b></div>
        <div class="card kpi"><small>Sent today</small><b>${st.sent_today}</b></div>
        <div class="card kpi"><small>Booked via WhatsApp today</small><b>${st.bookings_today}</b></div>
      </div>
      <div class="tabs" id="waTabs">${[['inbox', 'Inbox'], ['sim', 'Test the bot'], ['setup', 'Connection settings']].map(([k, l]) => `<button class="${waTab === k ? 'on' : ''}" data-wt="${k}">${l}</button>`).join('')}</div>
      <div id="waBody"></div>`;
    $('#waTabs').onclick = (e) => { const t = e.target.closest('[data-wt]'); if (t) { waTab = t.dataset.wt; viewWhatsApp(); } };
    if (waTab === 'inbox') await waInbox();
    if (waTab === 'sim') waSim();
    if (waTab === 'setup') await waSetup(st);
  }
  const bubbles = (msgs) => msgs.map((m) => `<div class="bubble ${m.direction}">${esc(m.body).replace(/\*(.+?)\*/g, '<b>$1</b>').replace(/_(.+?)_/g, '<i>$1</i>')}<small class="${m.status.startsWith('failed') ? 'fail' : ''}">${m.direction === 'out' ? esc(m.sender) + ' · ' : ''}${dt(m.at)}${m.status && m.status !== 'sent' ? ' · ' + esc(m.status) : ''}</small></div>`).join('');
  async function waInbox() {
    $('#waBody').innerHTML = `<div class="card wa-grid"><div class="convs" id="convs"></div><div class="thread" id="thread">${empty('Select a conversation', 'whatsapp')}</div></div>`;
    const loadConvs = async () => {
      const c = await api('/api/admin/whatsapp/conversations');
      $('#convs').innerHTML = c.length ? c.map((x) => `<div class="conv ${x.phone === waPhone ? 'on' : ''}" data-ph="${x.phone}"><b><span>${esc(x.patient_name || x.name || '+' + x.phone)}</span><span>${x.handoff ? '<span class="h">Needs reply</span>' : ''}${x.unread && x.phone !== waPhone ? ` <span class="u">${x.unread}</span>` : ''}</span></b><small>${esc((x.last_body || '').slice(0, 60))}</small><small>${dt(x.updated_at)}</small></div>`).join('') : empty('No WhatsApp conversations yet.', 'whatsapp');
    };
    const loadThread = async () => {
      if (!waPhone) return;
      const { session, messages } = await api('/api/admin/whatsapp/conversations/' + waPhone);
      const keepBottom = true;
      $('#thread').innerHTML = `<div class="thread-h"><div><b>${esc(($('#convs .conv.on b span')?.textContent) || session?.name || '+' + waPhone)}</b><div class="muted" style="font-size:12.5px">+${waPhone} · ${session?.handoff ? 'Bot paused — staff replying' : 'Bot is handling this chat'}</div></div>
        <button class="btn btn-sm" id="hand">${session?.handoff ? `${icon('bot', 15)} Hand back to bot` : `${icon('user', 15)} Take over chat`}</button></div>
        <div class="msgs" id="msgs">${bubbles(messages)}</div>
        <form class="compose" id="cmp"><input name="body" placeholder="Type a reply as ${esc(ME.name)}…" autocomplete="off"><button class="btn btn-primary">${icon('send', 15)}</button></form>`;
      if (keepBottom) $('#msgs').scrollTop = 1e9;
      $('#hand').onclick = async () => { await api('/api/admin/whatsapp/handoff', { method: 'POST', body: { phone: waPhone, handoff: !session?.handoff } }); loadThread(); loadConvs(); refreshBadges(); };
      $('#cmp').onsubmit = async (e) => {
        e.preventDefault(); const body = e.target.body.value.trim(); if (!body) return;
        try { const r = await api('/api/admin/whatsapp/send', { method: 'POST', body: { phone: waPhone, body } }); if (r.status !== 'sent') toast('Saved, but not delivered: ' + r.status, true); loadThread(); loadConvs(); } catch (err) { toast(err.message, true); }
      };
    };
    await loadConvs(); await loadThread();
    $('#convs').onclick = (e) => { const c = e.target.closest('[data-ph]'); if (c) { waPhone = c.dataset.ph; loadConvs(); loadThread(); } };
    timer = setInterval(() => { if (document.hidden || document.activeElement?.name === 'body') return; loadConvs().catch(() => {}); refreshBadges(); }, 10000);
  }
  function waSim() {
    const phone = '25078' + String(ME.id).padStart(7, '0');
    $('#waBody').innerHTML = `<div class="grid-eq"><div class="phone-sim"><div class="phone-top"><span class="mark mark-img">${META.logo_mark_url ? `<img src="${esc(META.logo_mark_url)}" alt="">` : ''}</span><div><b>${esc(META.hospital_name)}</b><small>Test chat · ${'+' + phone}</small></div></div>
        <div class="msgs" id="simMsgs"></div>
        <div class="quick-replies">${['Hi', '1', '2', '3', '4', '5', '6', 'Menu'].map((q) => `<button data-q="${q}">${q}</button>`).join('')}</div>
        <form class="compose" id="simForm"><input name="t" placeholder="Type a message" autocomplete="off"><button class="btn btn-primary">${icon('send', 15)}</button></form></div>
      <div class="card"><div class="card-h"><h3>How the WhatsApp assistant works</h3></div><div class="card-b">
        <p>This simulator runs the <b>same bot</b> patients talk to — bookings made here are real appointments (channel: WhatsApp) and use live doctor availability. Messages here are never sent to a phone.</p>
        <ol class="steps-list"><li>Patient sends <b>Hi</b> → main menu.</li><li><b>1</b> → choose service → doctor → day (only days with free slots) → time.</li><li>New patients give their name; returning patients are recognised by phone.</li><li>Confirm → booking reference + your custom confirmation message.</li><li><b>2</b> lists their bookings, <b>5</b> cancels, sending a reference (e.g. DMC-AB12CD) tracks it.</li><li><b>6</b> pauses the bot and flags the chat in the Inbox for reception.</li></ol>
        <p class="muted" style="margin-top:14px">Edit the confirmation text in <a href="#/settings/3" style="color:var(--brand);font-weight:700">Website & clinic info → Patient messages</a>.</p></div></div></div>`;
    const log = [];
    const draw = () => { $('#simMsgs').innerHTML = bubbles(log); $('#simMsgs').scrollTop = 1e9; };
    const send = async (t) => {
      if (!t.trim()) return;
      log.push({ direction: 'in', body: t, sender: '', status: '', at: new Date().toISOString().slice(0, 19).replace('T', ' ') }); draw();
      try { const r = await api('/api/admin/whatsapp/simulate', { method: 'POST', body: { phone, text: t, name: ME.name } }); r.replies.forEach((b) => log.push({ direction: 'out', body: b, sender: 'bot', status: '', at: new Date().toISOString().slice(0, 19).replace('T', ' ') })); draw(); }
      catch (e) { toast(e.message, true); }
    };
    $('#simForm').onsubmit = (e) => { e.preventDefault(); const t = e.target.t.value; e.target.t.value = ''; send(t); };
    $$('[data-q]').forEach((b) => (b.onclick = () => send(b.dataset.q)));
    send('Hi');
  }
  async function waSetup(st) {
    const s = await api('/api/admin/settings');
    const hook = location.origin + st.webhook_path;
    const fields = [
      { k: 'wa_enabled', label: 'Enable WhatsApp assistant (answer patients automatically)', type: 'checkbox', full: true },
      { k: 'wa_phone_number_id', label: 'Phone number ID', help: 'Meta → WhatsApp → API Setup' }, { k: 'wa_token', label: 'Access token (permanent / system user)', help: 'Stored on the server, never shown in full' },
      { k: 'wa_verify_token', label: 'Webhook verify token', help: 'Any secret word — paste the same in Meta' }, { k: 'wa_app_secret', label: 'App secret (recommended)', help: 'Verifies messages really come from Meta' },
      { k: 'wa_notify_status', label: 'Send WhatsApp updates when reception confirms, cancels or reschedules', type: 'checkbox', full: true },
      { type: 'section', label: 'Automatic booking confirmation' },
      { k: 'wa_auto_booking', label: 'Send a WhatsApp confirmation automatically after every booking (website, WhatsApp and reception)', type: 'checkbox', full: true },
      { k: 'wa_template_booking', label: 'Booking template name', help: 'e.g. booking_confirmation — see the template text on the right' },
      { k: 'wa_template_status', label: 'Status update template name (optional)', help: 'e.g. appointment_update' },
      { k: 'wa_template_lang', label: 'Template language code', help: 'en, fr, rw … must match the template in Meta' },
    ];
    $('#waBody').innerHTML = `<div class="grid-eq"><div class="card"><div class="card-h"><h3>Connection</h3><button class="btn btn-primary" id="waSave">Save</button></div><div class="card-b">${formHTML(fields, s)}</div></div>
      <div class="card"><div class="card-h"><h3>Connect your WhatsApp Business number</h3></div><div class="card-b"><ol class="steps-list">
        <li>Go to <b>developers.facebook.com</b> → create an app → add the <b>WhatsApp</b> product, and add your business phone number.</li>
        <li>Copy the <b>Phone number ID</b> and create a <b>permanent access token</b> (Business settings → System users) with <span class="code">whatsapp_business_messaging</span> permission. Paste both here.</li>
        <li>In WhatsApp → Configuration, set the <b>Callback URL</b> to:<br><span class="code">${esc(hook)}</span><br>and the <b>Verify token</b> to <span class="code">${esc(s.wa_verify_token)}</span>. Subscribe to the <b>messages</b> field.</li>
        <li>Copy the <b>App secret</b> (App settings → Basic) into the field here.</li>
        <li>Tick <b>Enable</b> and save. Send “Hi” to your number from any phone to test.</li></ol>
        <p class="muted" style="margin-top:14px">The website must be on a public HTTPS address for Meta to reach the webhook.</p>
        <div class="sec-title">Templates for automatic confirmations</div>
        <p class="muted" style="margin-top:0">WhatsApp only lets the clinic send its own message to a patient who wrote to you in the last 24 hours. Most website bookers have not, so create these two <b>Utility</b> templates in Meta → WhatsApp Manager → Message templates, wait for approval (usually minutes), then enter their names on the left. Until then, confirmations are only delivered to patients who messaged you recently.</p>
        <div class="tpl"><div class="tpl-h"><b>booking_confirmation</b><button class="btn btn-sm" data-copy="tpl1">${icon('copy', 14)} Copy</button></div><pre id="tpl1">Hello {{1}}, your appointment at ${esc(META.hospital_name)} is confirmed ✅

Reference: {{2}}
Service: {{3}}
Doctor: {{4}}
Date: {{5}} at {{6}}

Please arrive 15 minutes early with your ID or insurance card. Reply to this message to change or cancel.</pre></div>
        <div class="tpl"><div class="tpl-h"><b>appointment_update</b><button class="btn btn-sm" data-copy="tpl2">${icon('copy', 14)} Copy</button></div><pre id="tpl2">Hello {{1}}, your appointment {{2}} with {{3}} on {{4}} at {{5}} is now: {{6}}.
${esc(META.hospital_name)}</pre></div></div></div></div>`;
    $$('[data-copy]').forEach((b) => (b.onclick = () => navigator.clipboard?.writeText($('#' + b.dataset.copy).textContent).then(() => toast('Template text copied')).catch(() => toast('Select the text and copy it', true))));
    $('#waSave').onclick = async () => { try { await api('/api/admin/settings', { method: 'PUT', body: readForm($('#mform'), fields) }); toast('WhatsApp settings saved'); viewWhatsApp(); } catch (e) { toast(e.message, true); } };
  }

  // ======================= REPORTS =======================
  let repDate = null;
  async function viewReports() {
    repDate ||= today();
    setHead('Daily reports', `<div class="date-nav"><button data-rd="-1">${icon('arrowLeft', 16)}</button><input type="date" id="repDate" value="${repDate}"><button data-rd="1">${icon('arrowRight', 16)}</button></div>
      <a class="btn btn-primary" href="/report.html?date=${repDate}" target="_blank">${icon('print', 16)} Print report</a>`);
    const r = await api('/api/admin/reports/daily?date=' + repDate);
    const t = r.totals;
    const grp = (title, rows) => `<div class="card"><div class="card-h"><h3>${title}</h3></div><div class="tbl-wrap">${rows.length ? `<table class="tbl"><thead><tr><th></th><th class="num">Total</th><th class="num">Done</th><th class="num">Cancelled</th><th class="num">No-show</th><th class="num">Revenue</th></tr></thead><tbody>${rows.map((x) => `<tr><td><b>${esc(x.name)}</b></td><td class="num">${x.total}</td><td class="num">${x.completed}</td><td class="num">${x.cancelled}</td><td class="num">${x.no_show}</td><td class="num">${money(x.revenue)}</td></tr>`).join('')}</tbody></table>` : empty('No data')}</div></div>`;
    $('#view').innerHTML = `<div class="kpis">
        <div class="card kpi hl"><small>Appointments</small><b>${t.appointments}</b><i>${r.pretty_date}</i></div>
        <div class="card kpi"><small>Completed</small><b>${t.completed}</b></div><div class="card kpi"><small>Still open</small><b>${t.pending + t.confirmed + t.checked_in + t.in_consultation}</b></div>
        <div class="card kpi"><small>Cancelled / no-show</small><b>${t.cancelled + t.no_show}</b></div><div class="card kpi"><small>New patients</small><b>${r.newPatients.length}</b></div>
        <div class="card kpi"><small>Revenue (completed)</small><b style="font-size:24px;padding:5px 0 3px">${money(t.revenue)}</b><i>expected ${money(t.expected)}</i></div></div>
      <div class="grid-eq">${grp('By doctor', r.byDoctor)}${grp('By service', r.byService)}</div>
      <div class="card"><div class="card-h"><h3>All appointments</h3><span class="muted">${r.appointments.length}</span></div><div class="tbl-wrap">${r.appointments.length ? `<table class="tbl"><thead><tr><th>Time</th><th>Ref</th><th>Patient</th><th>Doctor</th><th>Service</th><th>Channel</th><th>Status</th><th class="num">Fee</th></tr></thead><tbody>
        ${r.appointments.map((a) => `<tr><td class="time">${a.time}</td><td><span class="ref">${a.ref}</span></td><td>${esc(a.patient_name)}<span class="sub">${fmtPhone(a.patient_phone)}</span></td><td>${esc(docLabel(a))}</td><td>${esc(a.service_name || '')}</td><td>${chan(a.channel)}</td><td>${pill(a.status)}</td><td class="num">${money(a.fee)}</td></tr>`).join('')}</tbody></table>` : empty('No appointments on this day.', 'calendar')}</div></div>`;
    $$('[data-rd]').forEach((b) => (b.onclick = () => { repDate = addDays(repDate, +b.dataset.rd); viewReports(); }));
    $('#repDate').onchange = (e) => { repDate = e.target.value || today(); viewReports(); };
  }

  // ======================= USERS =======================
  async function viewUsers() {
    setHead('Staff & access', `${window.__DEMO_WA ? '' : `<a class="btn" href="/api/admin/backup" download>${icon('file', 16)} Download database backup</a>`}<button class="btn btn-primary" id="uNew">${icon('plus', 16)} Add staff member</button>`);
    const rows = await api('/api/admin/users');
    const P = META.permissions;
    $('#view').innerHTML = `<div class="perm-note">${icon('shield', 18)} Only the super admin can add staff and decide exactly which information each person can see and change.</div>
      <div class="card"><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Name</th><th>Role</th><th>Access</th><th>Status</th><th>Last sign-in</th><th></th></tr></thead><tbody>
      ${rows.map((u) => `<tr class="click ${u.active ? '' : 'inactive'}" data-u="${u.id}"><td><b>${esc(u.name)}</b><span class="sub">${esc(u.email)}</span></td><td><span class="role role-${u.role}">${u.role === 'superadmin' ? 'Super admin' : u.role}</span></td>
        <td>${u.role === 'superadmin' ? 'Everything' : `${u.permissions.length} of ${Object.keys(P).length} areas`}</td><td>${u.active ? '<span class="pill s-completed">Active</span>' : '<span class="pill s-cancelled">Disabled</span>'}</td><td>${dt(u.last_login)}</td>
        <td>${u.id !== ME.id ? `<button class="icon-btn" data-udel="${u.id}">${icon('trash', 15)}</button>` : ''}</td></tr>`).join('')}</tbody></table></div></div>`;
    const edit = (u = {}) => {
      const isNew = !u.id;
      const perms = u.permissions || META.role_defaults.receptionist;
      modal({ title: isNew ? 'Add staff member' : 'Edit ' + esc(u.name), wide: true, body: `<form class="form" id="uForm">
          <label>Full name<input name="name" required value="${esc(u.name || '')}"></label><label>Email (login)<input name="email" type="email" required value="${esc(u.email || '')}"></label>
          <label>Role<select name="role">${[['receptionist', 'Receptionist'], ['admin', 'Admin'], ['superadmin', 'Super admin']].map(([v, l]) => `<option value="${v}" ${(u.role || 'receptionist') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          <label>${isNew ? 'Temporary password' : 'Reset password (leave empty to keep)'}<input name="password" type="text" ${isNew ? 'required' : ''} minlength="8" placeholder="min. 8 characters" autocomplete="new-password"><span class="help">They will be asked to change it at first sign-in.</span></label>
          <div class="full" id="permBox"><label>What can this person access?</label><div class="checks">${Object.entries(P).map(([k, l]) => `<label class="check"><input type="checkbox" data-perm value="${k}" ${perms.includes(k) ? 'checked' : ''}> ${esc(l)}</label>`).join('')}</div>
            <div style="margin-top:8px;display:flex;gap:6px"><button type="button" class="btn btn-sm" data-preset="receptionist">Receptionist defaults</button><button type="button" class="btn btn-sm" data-preset="admin">Admin defaults</button><button type="button" class="btn btn-sm" data-preset="none">Clear all</button></div></div>
          <label class="check full"><input type="checkbox" name="active" ${u.active === false ? '' : 'checked'}> Account active (can sign in)</label>
          <div class="full" id="uErr"></div></form>`,
        foot: `<button class="btn" data-x>Cancel</button><button class="btn btn-primary" id="uSave">Save</button>` });
      const f = $('#uForm');
      const syncRole = () => ($('#permBox').style.display = f.role.value === 'superadmin' ? 'none' : '');
      const preset = (r) => $$('[data-perm]').forEach((c) => (c.checked = r !== 'none' && META.role_defaults[r].includes(c.value)));
      f.role.onchange = () => { syncRole(); if (f.role.value !== 'superadmin') preset(f.role.value); };
      $$('[data-preset]').forEach((b) => (b.onclick = () => preset(b.dataset.preset)));
      syncRole();
      $('#uSave').onclick = async () => {
        const d = Object.fromEntries(new FormData(f));
        const body = { name: d.name, email: d.email, role: d.role, active: f.active.checked, permissions: $$('[data-perm]:checked').map((c) => c.value) };
        if (d.password) body.password = d.password;
        try { await api('/api/admin/users' + (isNew ? '' : '/' + u.id), { method: isNew ? 'POST' : 'PUT', body }); closeModal(); toast('Saved'); viewUsers(); } catch (e) { $('#uErr').innerHTML = `<div class="err">${esc(e.message)}</div>`; }
      };
    };
    $('#topActions').onclick = (e) => e.target.closest('#uNew') && edit();
    $('#view').onclick = async (e) => {
      const del = e.target.closest('[data-udel]');
      if (del) { e.stopPropagation(); const u = rows.find((x) => x.id === +del.dataset.udel); if (await confirmBox(`Delete ${esc(u.name)}'s account? Tip: you can disable it instead.`)) { try { await api('/api/admin/users/' + u.id, { method: 'DELETE' }); toast('Deleted'); viewUsers(); } catch (err) { toast(err.message, true); } } return; }
      const r = e.target.closest('[data-u]'); r && edit(rows.find((x) => x.id === +r.dataset.u));
    };
  }

  // ======================= AUDIT =======================
  async function viewAudit() {
    setHead('Activity log');
    const rows = await api('/api/admin/audit');
    $('#view').innerHTML = `<div class="card"><div class="tbl-wrap">${rows.length ? `<table class="tbl"><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Details</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${dt(r.at)}</td><td><b>${esc(r.user_name)}</b></td><td><span class="code">${esc(r.action)}</span></td><td>${esc(r.detail)}</td></tr>`).join('')}</tbody></table>` : empty('No activity yet.', 'activity')}</div></div>`;
  }

  const VIEWS = { slides: viewSlides, dashboard: viewDashboard, appointments: viewAppointments, patients: viewPatients, doctors: viewDoctors, services: viewServices, posts: viewPosts, settings: viewSettings, whatsapp: viewWhatsApp, reports: viewReports, users: viewUsers, audit: viewAudit };
  boot().then(() => { if (!ME) showLogin(); });
})();
