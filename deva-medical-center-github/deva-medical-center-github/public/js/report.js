(async () => {
  const qs = new URLSearchParams(location.search);
  const input = document.getElementById('d');
  input.onchange = () => { location.search = '?date=' + input.value; };
  const res = await fetch('/api/admin/reports/daily?date=' + (qs.get('date') || ''), { credentials: 'same-origin' });
  if (res.status === 401) { location.href = '/admin'; return; }
  const r = await res.json();
  if (!res.ok) { document.getElementById('page').textContent = r.error || 'Could not load report'; return; }
  input.value = r.date;
  document.title = `Daily report ${r.date} — ${r.hospital.name}`;
  const m = (v) => `${Number(v || 0).toLocaleString('en-US')} ${r.currency}`;
  const t = r.totals;
  const doc = (a) => (a.doctor_name ? `${a.doctor_title} ${a.doctor_name}` : '—');
  const generated = new Date(r.generated_at).toLocaleString('en-GB');
  document.getElementById('gen').textContent = `Generated ${generated} by ${r.generated_by}`;
  const grp = (rows) => {
    if (!rows.length) return '<div class="empty">No data</div>';
    const sum = (k) => rows.reduce((s, x) => s + x[k], 0);
    return `<table><thead><tr><th></th><th class="num">Total</th><th class="num">Completed</th><th class="num">Open</th><th class="num">Cancelled</th><th class="num">No-show</th><th class="num">Revenue</th></tr></thead><tbody>
      ${rows.map((x) => `<tr><td>${esc(x.name)}</td><td class="num">${x.total}</td><td class="num">${x.completed}</td><td class="num">${x.active}</td><td class="num">${x.cancelled}</td><td class="num">${x.no_show}</td><td class="num">${m(x.revenue)}</td></tr>`).join('')}
      <tr class="tot"><td>Total</td><td class="num">${sum('total')}</td><td class="num">${sum('completed')}</td><td class="num">${sum('active')}</td><td class="num">${sum('cancelled')}</td><td class="num">${sum('no_show')}</td><td class="num">${m(sum('revenue'))}</td></tr></tbody></table>`;
  };
  document.getElementById('page').innerHTML = `
    <header>
      <div class="hosp">${r.hospital.logo_url ? `<img class="rlogo" src="${esc(r.hospital.logo_url)}" alt="${esc(r.hospital.name)}">` : ''}${r.hospital.logo_url ? '' : '<div class="logo"><svg width="24" height="24" viewBox="0 0 24 24"><path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z" fill="#fff"/></svg></div>'}
        <div>${r.hospital.logo_url ? '' : `<h1>${esc(r.hospital.name)}</h1>`}<div class="sub">${[r.hospital.address, r.hospital.phone, r.hospital.email].filter(Boolean).map(esc).join(' · ')}</div></div></div>
      <div class="title"><h2>Daily activity report</h2><b>${esc(r.pretty_date)}</b><div class="sub">Generated ${esc(generated)} by ${esc(r.generated_by)}</div></div>
    </header>
    <div class="kpis">
      <div class="kpi"><small>Appointments</small><b>${t.appointments}</b></div>
      <div class="kpi"><small>Completed</small><b>${t.completed}</b></div>
      <div class="kpi"><small>Open</small><b>${t.pending + t.confirmed + t.checked_in + t.in_consultation}</b></div>
      <div class="kpi"><small>Cancelled</small><b>${t.cancelled}</b></div>
      <div class="kpi"><small>No-show</small><b>${t.no_show}</b></div>
      <div class="kpi"><small>New patients</small><b>${r.newPatients.length}</b></div>
    </div>
    <div class="two">
      <div class="kpi"><small>Revenue (completed visits)</small><b>${m(t.revenue)}</b></div>
      <div class="kpi"><small>Expected (all active bookings)</small><b>${m(t.expected)}</b></div>
    </div>
    <h3>By doctor</h3>${grp(r.byDoctor)}
    <h3>By service</h3>${grp(r.byService)}<div><h3>By booking channel</h3>${grp(r.byChannel.map((x) => ({ ...x, name: { web: 'Website', whatsapp: 'WhatsApp', reception: 'Reception' }[x.name] || x.name })))}</div>
    <h3>Appointment list (${r.appointments.length})</h3>
    ${r.appointments.length ? `<table><thead><tr><th>#</th><th>Time</th><th>Ref</th><th>Patient</th><th>Phone</th><th>Doctor</th><th>Service</th><th>Status</th><th class="num">Fee</th></tr></thead><tbody>
      ${r.appointments.map((a, i) => `<tr><td>${i + 1}</td><td><b>${a.time}</b></td><td>${a.ref}</td><td>${esc(a.patient_name)}<br><span class="sub">${esc(a.patient_no || '')}</span></td><td>+${esc(a.patient_phone)}</td><td>${esc(doc(a))}</td><td>${esc(a.service_name || '')}</td><td class="st st-${a.status}">${esc(r.statuses[a.status])}</td><td class="num">${m(a.fee)}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">No appointments on this day.</div>'}
    <h3>New patients registered (${r.newPatients.length})</h3>
    ${r.newPatients.length ? `<table><thead><tr><th>Patient no.</th><th>Name</th><th>Phone</th><th>Gender</th><th>Date of birth</th></tr></thead><tbody>${r.newPatients.map((p) => `<tr><td>${esc(p.patient_no)}</td><td>${esc(p.name)}</td><td>+${esc(p.phone)}</td><td>${esc(p.gender || '—')}</td><td>${esc(p.dob || '—')}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">None.</div>'}
    <div class="sign"><div>Prepared by (reception)</div><div>Checked by (admin)</div><div>Approved by</div></div>
    <footer><span>${esc(r.hospital.name)} — confidential patient information</span><span>Report date ${r.date}</span></footer>`;
  if (qs.get('print') === '1') setTimeout(print, 300);
})();
