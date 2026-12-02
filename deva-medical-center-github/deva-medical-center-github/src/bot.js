// WhatsApp booking assistant — a small state machine that books against live doctor availability.
const { db, getSetting, allSettings } = require('./db');
const core = require('./core');
const wa = require('./whatsapp');

const GREETINGS = ['hi', 'hello', 'hey', 'menu', 'start', 'muraho', 'bonjour', 'salut', 'habari', 'main menu', '0', 'home'];

function getSession(phone) {
  let s = db.prepare('SELECT * FROM wa_sessions WHERE phone=?').get(phone);
  if (!s) {
    db.prepare('INSERT INTO wa_sessions(phone) VALUES(?)').run(phone);
    s = db.prepare('SELECT * FROM wa_sessions WHERE phone=?').get(phone);
  }
  return { ...s, data: JSON.parse(s.data || '{}') };
}
function save(phone, state, data = {}) {
  db.prepare(`UPDATE wa_sessions SET state=?, data=?, updated_at=datetime('now') WHERE phone=?`).run(state, JSON.stringify(data), phone);
}
const num = (t) => { const m = String(t).trim().match(/^(\d{1,2})\b/); return m ? Number(m[1]) : NaN; };
const docName = (d) => `${d.title || ''} ${d.name}`.trim();
const money = (v) => (v ? `${Number(v).toLocaleString('en-US')} ${getSetting('currency')}` : 'Price on request');

function menuText(greet = true) {
  const s = allSettings();
  return `${greet ? `👋 Welcome to *${s.hospital_name}*!\n` : ''}How can I help you today? Reply with a number:

1️⃣ Book an appointment
2️⃣ My bookings / track a booking
3️⃣ Services & opening hours
4️⃣ Doctors' schedules
5️⃣ Cancel a booking
6️⃣ Talk to reception

🚑 Emergency? Call *${s.emergency_phone}* or come straight to our emergency unit.`;
}

function bookableServices() {
  return db.prepare(`SELECT s.* FROM services s WHERE s.active=1 AND EXISTS
    (SELECT 1 FROM doctor_services ds JOIN doctors d ON d.id=ds.doctor_id WHERE ds.service_id=s.id AND d.active=1)
    ORDER BY s.sort, s.name`).all();
}
const doctorsFor = (serviceId) => db.prepare(`SELECT d.* FROM doctors d JOIN doctor_services ds ON ds.doctor_id=d.id
  WHERE ds.service_id=? AND d.active=1 ORDER BY d.sort, d.name`).all(serviceId);

function nextFree(doctorId, days = 14) {
  return core.availableDays(doctorId, core.todayStr(), days).find((d) => d.free > 0);
}

function askDay(phone, data) {
  const doctor = db.prepare('SELECT * FROM doctors WHERE id=?').get(data.doctor_id);
  const days = core.availableDays(doctor.id, core.todayStr(), Math.min(21, Number(getSetting('booking_window_days')) || 21))
    .filter((d) => d.free > 0).slice(0, 7);
  if (!days.length) {
    save(phone, 'menu');
    return [`😔 ${docName(doctor)} has no free slots in the coming weeks. Reply *1* to choose another doctor or *6* to talk to reception.`];
  }
  save(phone, 'day', { ...data, days: days.map((d) => d.date) });
  return [`📅 *${docName(doctor)}* — choose a day:\n\n` +
    days.map((d, i) => `${i + 1}. ${core.prettyDate(d.date)} · ${d.free} slot${d.free > 1 ? 's' : ''} free`).join('\n') +
    `\n\nReply with a number, or *0* for the main menu.`];
}

function askTime(phone, data, prefix = '') {
  const slots = core.getSlots(data.doctor_id, data.date).slice(0, 18);
  if (!slots.length) return askDay(phone, data);
  save(phone, 'time', { ...data, slots });
  return [`${prefix}🕐 Free times on *${core.prettyDate(data.date)}*:\n\n` +
    slots.map((t, i) => `${i + 1}. ${t}`).join('\n') + `\n\nReply with a number.`];
}

function summary(data) {
  const svc = db.prepare('SELECT name, price FROM services WHERE id=?').get(data.service_id);
  const doc = db.prepare('SELECT * FROM doctors WHERE id=?').get(data.doctor_id);
  return `Please confirm your appointment:\n\n👤 ${data.name}\n🩺 ${svc.name} (${money(svc.price)})\n👩‍⚕️ ${docName(doc)}\n📅 ${core.prettyDate(data.date)} at *${data.time}*\n\n1️⃣ Confirm booking\n2️⃣ Choose another time\n3️⃣ Cancel`;
}

function myBookings(phone) {
  return db.prepare(`${core.APPT_SELECT} WHERE p.phone=? AND a.date>=? AND a.status IN ('pending','confirmed','checked_in','in_consultation')
    ORDER BY a.date, a.time`).all(phone, core.todayStr());
}

function trackRef(phone, ref) {
  const a = core.getAppointmentByRef(ref);
  if (!a || a.patient_phone !== phone) return [`I couldn't find booking *${ref.toUpperCase()}* for this WhatsApp number. Please check the code, or reply *6* to talk to reception.`];
  return [`📋 *${a.ref}*\n${a.service_name} with ${docName({ title: a.doctor_title, name: a.doctor_name })}\n📅 ${core.prettyDate(a.date)} at ${a.time}\nStatus: *${core.STATUS_LABELS[a.status]}*\n\nReply *0* for the main menu.`];
}

async function reply(phone, state, text, ctx) {
  const t = text.trim();
  const n = num(t);
  const s = getSession(phone);
  const data = s.data;

  switch (state) {
    case 'menu': {
      if (n === 1) {
        const svcs = bookableServices();
        save(phone, 'svc', { services: svcs.map((x) => x.id) });
        return [`🩺 Which service do you need?\n\n${svcs.map((x, i) => `${i + 1}. ${x.name}`).join('\n')}\n\nReply with a number, or *0* for the main menu.`];
      }
      if (n === 2) {
        const list = myBookings(phone);
        save(phone, 'track', {});
        if (!list.length) return ['You have no upcoming bookings with this number.\n\nIf you have a reference code (e.g. *DMC-AB12CD*), send it here. Reply *1* from the main menu to book. Reply *0* for the main menu.'];
        return [`📋 Your upcoming bookings:\n\n${list.map((a) => `• *${a.ref}* — ${a.service_name}, ${docName({ title: a.doctor_title, name: a.doctor_name })}\n   ${core.prettyDate(a.date)} at ${a.time} · _${core.STATUS_LABELS[a.status]}_`).join('\n\n')}\n\nReply *5* to cancel one, *1* to book another, or *0* for the menu.`];
      }
      if (n === 3) {
        const st = allSettings();
        const svcs = db.prepare('SELECT name, price FROM services WHERE active=1 ORDER BY sort, name').all();
        return [`🏥 *${st.hospital_name}*\n📍 ${st.address}\n🕒 ${st.opening_hours}\n📞 ${st.phone}\n\n*Our services*\n${svcs.map((x) => `• ${x.name} — ${money(x.price)}`).join('\n')}\n\nReply *1* to book or *0* for the main menu.`];
      }
      if (n === 4) {
        const docs = db.prepare('SELECT * FROM doctors WHERE active=1 ORDER BY sort, name').all();
        save(phone, 'sched_doc', { doctors: docs.map((d) => d.id) });
        return [`👩‍⚕️ Choose a doctor to see their schedule:\n\n${docs.map((d, i) => `${i + 1}. ${docName(d)} — ${d.specialty}`).join('\n')}\n\nReply with a number.`];
      }
      if (n === 5) {
        const list = myBookings(phone).filter((a) => ['pending', 'confirmed'].includes(a.status));
        if (!list.length) return ['You have no upcoming bookings that can be cancelled. Reply *0* for the main menu.'];
        save(phone, 'cancel_pick', { ids: list.map((a) => a.id) });
        return [`Which booking do you want to cancel?\n\n${list.map((a, i) => `${i + 1}. *${a.ref}* — ${a.service_name}, ${core.prettyDate(a.date)} at ${a.time}`).join('\n')}\n\nReply with a number, or *0* to keep them.`];
      }
      if (n === 6) {
        db.prepare('UPDATE wa_sessions SET handoff=1 WHERE phone=?').run(phone);
        save(phone, 'human', {});
        const st = allSettings();
        return [`🙋 Thank you — a receptionist will reply in this chat shortly.\n\nOpening hours: ${st.opening_hours}\nFor emergencies call *${st.emergency_phone}*.\n\nSend *MENU* anytime to return to the automatic assistant.`];
      }
      return [ctx.greeted ? menuText(true) : `Sorry, I didn't understand that. 🙏\n\n${menuText(false)}`];
    }

    case 'svc': {
      const id = data.services?.[n - 1];
      if (!id) return ['Please reply with one of the numbers above, or *0* for the main menu.'];
      const docs = doctorsFor(id);
      const svc = db.prepare('SELECT * FROM services WHERE id=?').get(id);
      if (docs.length === 1) return askDay(phone, { service_id: id, doctor_id: docs[0].id });
      save(phone, 'doc', { service_id: id, doctors: docs.map((d) => d.id) });
      return [`*${svc.name}* · ${money(svc.price)}\nChoose a doctor:\n\n${docs.map((d, i) => {
        const nf = nextFree(d.id);
        return `${i + 1}. ${docName(d)}\n   ${nf ? `Next free: ${core.prettyDate(nf.date)}` : 'No free slots soon'}`;
      }).join('\n')}\n\nReply with a number.`];
    }

    case 'doc': {
      const id = data.doctors?.[n - 1];
      if (!id) return ['Please reply with one of the doctor numbers above, or *0* for the main menu.'];
      return askDay(phone, { service_id: data.service_id, doctor_id: id });
    }

    case 'day': {
      const date = data.days?.[n - 1];
      if (!date) return ['Please reply with one of the day numbers above.'];
      return askTime(phone, { ...data, date });
    }

    case 'time': {
      const time = data.slots?.[n - 1];
      if (!time) return ['Please reply with one of the time numbers above.'];
      const patient = db.prepare('SELECT * FROM patients WHERE phone=?').get(phone);
      const next = { service_id: data.service_id, doctor_id: data.doctor_id, date: data.date, time };
      if (patient) { save(phone, 'confirm', { ...next, name: patient.name }); return [summary({ ...next, name: patient.name })]; }
      save(phone, 'name', next);
      return [`Great — ${time} it is. What is the patient's *full name*?`];
    }

    case 'name': {
      if (t.length < 3 || /^\d+$/.test(t)) return ['Please type the patient\'s full name (e.g. *Marie Uwase*).'];
      const next = { ...data, name: t.slice(0, 80) };
      save(phone, 'confirm', next);
      return [summary(next)];
    }

    case 'confirm': {
      if (n === 1) {
        try {
          const appt = core.createBooking({
            service_id: data.service_id, doctor_id: data.doctor_id, date: data.date, time: data.time,
            patient: { name: data.name, phone }, channel: 'whatsapp', byUser: 'WhatsApp',
          });
          save(phone, 'menu', {});
          return [core.bookingMessage(appt), 'Reply *0* anytime for the main menu.'];
        } catch (e) {
          if (e.status === 409) return askTime(phone, data, '⚠️ That time was just taken. ');
          throw e;
        }
      }
      if (n === 2) return askTime(phone, data);
      if (n === 3) { save(phone, 'menu', {}); return ['Booking cancelled. ' + menuText(false)]; }
      return ['Reply *1* to confirm, *2* for another time, or *3* to cancel.'];
    }

    case 'track': {
      if (n >= 1 && n <= 6) { save(phone, 'menu', { seen: 1 }); return reply(phone, 'menu', text, ctx); }
      return [`Send your reference code (e.g. *DMC-AB12CD*), or reply *0* for the main menu.`];
    }

    case 'cancel_pick': {
      const id = data.ids?.[n - 1];
      if (!id) return ['Please reply with one of the numbers above, or *0* to go back.'];
      const a = core.getAppointment(id);
      save(phone, 'cancel_confirm', { id });
      return [`Cancel *${a.ref}* — ${a.service_name} on ${core.prettyDate(a.date)} at ${a.time}?\n\n1️⃣ Yes, cancel it\n2️⃣ No, keep it`];
    }

    case 'cancel_confirm': {
      if (n === 1) {
        const a = core.getAppointment(data.id);
        if (a && a.patient_phone === phone) core.changeStatus(a.id, 'cancelled', { note: 'Cancelled by patient on WhatsApp', byUser: 'WhatsApp' });
        save(phone, 'menu', {});
        return [`✅ Booking *${a.ref}* has been cancelled. The slot is now free for others.\n\nReply *1* from the menu if you'd like to book a new time, or *0* for the menu.`];
      }
      save(phone, 'menu', {});
      return ['👍 Your booking is kept. Reply *0* for the main menu.'];
    }

    case 'sched_doc': {
      const id = data.doctors?.[n - 1];
      if (!id) return ['Please reply with one of the doctor numbers above.'];
      const d = db.prepare('SELECT * FROM doctors WHERE id=?').get(id);
      const rows = db.prepare('SELECT * FROM schedules WHERE doctor_id=? ORDER BY weekday, start_time').all(id);
      const byDay = {};
      rows.forEach((r) => (byDay[r.weekday] = [...(byDay[r.weekday] || []), `${r.start_time}–${r.end_time}`]));
      const order = [1, 2, 3, 4, 5, 6, 0];
      const lines = order.filter((w) => byDay[w]).map((w) => `• ${core.DAY_NAMES[w]}: ${byDay[w].join(', ')}`);
      const nf = nextFree(id);
      save(phone, 'sched_after', { doctor_id: id });
      return [`🗓️ *${docName(d)}* — ${d.specialty}\n\n${lines.join('\n') || 'No regular hours set.'}\n\n${nf ? `Next free slot: *${core.prettyDate(nf.date)}*` : 'No free slots in the next two weeks.'}\n\n1️⃣ Book with ${docName(d)}\n0️⃣ Main menu`];
    }

    case 'sched_after': {
      if (n !== 1) return ['Reply *1* to book, or *0* for the main menu.'];
      const svcs = db.prepare('SELECT s.* FROM services s JOIN doctor_services ds ON ds.service_id=s.id WHERE ds.doctor_id=? AND s.active=1 ORDER BY s.sort').all(data.doctor_id);
      if (!svcs.length) return ['This doctor has no bookable services right now. Reply *6* to talk to reception.'];
      if (svcs.length === 1) return askDay(phone, { service_id: svcs[0].id, doctor_id: data.doctor_id });
      save(phone, 'svc_for_doc', { doctor_id: data.doctor_id, services: svcs.map((x) => x.id) });
      return [`Which service?\n\n${svcs.map((x, i) => `${i + 1}. ${x.name}`).join('\n')}`];
    }

    case 'svc_for_doc': {
      const id = data.services?.[n - 1];
      if (!id) return ['Please reply with one of the numbers above.'];
      return askDay(phone, { service_id: id, doctor_id: data.doctor_id });
    }

    default:
      save(phone, 'menu', {});
      return [menuText(true)];
  }
}

/**
 * Entry point for every incoming WhatsApp message (real webhook or the staff simulator).
 */
async function processIncoming(rawPhone, text, { name = '', simulate = false } = {}) {
  const phone = core.normalizePhone(rawPhone);
  text = String(text || '').slice(0, 1000);
  wa.logMessage(phone, 'in', text, 'patient');
  db.prepare(`UPDATE wa_sessions SET unread=unread+1, name=COALESCE(NULLIF(?,''),name) WHERE phone=?`).run(name, phone);

  const s = getSession(phone);
  const lower = text.trim().toLowerCase();
  const isGreeting = GREETINGS.includes(lower);

  let replies;
  try {
    if (isGreeting) {
      db.prepare('UPDATE wa_sessions SET handoff=0 WHERE phone=?').run(phone);
      save(phone, 'menu', {});
      replies = [menuText(true)];
    } else if (s.handoff) {
      replies = []; // a human is handling this conversation
    } else if (/^dmc-?[a-z0-9]{6}$/i.test(lower.replace(/\s/g, ''))) {
      const ref = lower.replace(/\s/g, '').toUpperCase().replace(/^DMC-?/, 'DMC-');
      replies = trackRef(phone, ref);
    } else if (lower === 'cancel' || lower === 'stop') {
      save(phone, 'menu', {});
      replies = ['No problem. ' + menuText(false)];
    } else {
      replies = await reply(phone, s.state === 'human' ? 'menu' : s.state || 'menu', text, { greeted: s.state === 'menu' && !s.data.seen });
      if (s.state === 'menu' && !s.data.seen) {
        const cur = getSession(phone);
        if (cur.state === 'menu') save(phone, 'menu', { ...cur.data, seen: 1 });
      }
    }
  } catch (e) {
    console.error('Bot error', e);
    replies = ['Sorry, something went wrong on our side. Please reply *MENU* to start again or *6* to talk to reception.'];
  }

  for (const r of replies) await wa.sendText(phone, r, { simulate });
  return { phone, replies };
}

module.exports = { processIncoming };
