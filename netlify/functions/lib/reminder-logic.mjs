// Pure helper logic (no Firebase imports) so it can be tested on its own.
export const WINDOW_MS = 15 * 60 * 1000;           // how late a slot reminder may still be delivered
export const ID_RE = /^[A-Za-z0-9_-]{1,120}$/;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export const safeId = value => String(value).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 120);
export const trim = (value, n) => String(value ?? '').slice(0, n);
export const toMin = hhmm => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };

export function localParts(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date);
  const v = Object.fromEntries(parts.map(p => [p.type, p.value]));
  const time = `${v.hour}:${v.minute}`;
  return { date: `${v.year}-${v.month}-${v.day}`, time, minutes: toMin(time) };
}

const shiftDay = (ymd, days) => new Date(Date.parse(ymd + 'T00:00:00Z') + days * 864e5).toISOString().slice(0, 10);

export function occursOn(slot, ymd) {
  if (ymd === slot.date) return true;
  if (ymd < slot.date) return false;
  const a = new Date(ymd + 'T00:00:00Z'), b = new Date(slot.date + 'T00:00:00Z');
  if (slot.repeat === 'weekly') return a.getUTCDay() === b.getUTCDay();
  if (slot.repeat === 'monthly') return a.getUTCDate() === b.getUTCDate();
  return false;
}

export function isCompleted(slot, ymd) {
  return slot.repeat && slot.repeat !== 'once' ? !!(slot.completedDates && slot.completedDates[ymd]) : !!slot.done;
}

// Returns the occurrence date (YYYY-MM-DD) if this personal slot is due right now, otherwise null.
export function personalDue(slot, local) {
  if (!slot || slot.reminderEnabled === false || !HHMM.test(slot.startTime || '') || typeof slot.id !== 'string' || !ID_RE.test(slot.id) || typeof slot.date !== 'string') return null;
  const nowMin = Date.parse(`${local.date}T${local.time}:00Z`) / 60000;
  for (let offset = 0; offset <= 1; offset++) {
    const ymd = shiftDay(local.date, -offset);
    if (!occursOn(slot, ymd) || isCompleted(slot, ymd)) continue;
    const diff = nowMin - Date.parse(`${ymd}T${slot.startTime}:00Z`) / 60000;
    if (diff >= 0 && diff <= WINDOW_MS / 60000) return ymd;
  }
  return null;
}

// Firebase may return an array or an object for the "done" map.
export function doneSetFrom(done) {
  const set = new Set();
  Object.entries(done || {}).forEach(([k, v]) => { if (v) set.add(String(k)); });
  return set;
}

// schedule = { lectureId: "YYYY-MM-DD|Subject" }  ->  pending lectures dated before today and not done
export function backlogItems(schedule, doneSet, today) {
  const out = [];
  Object.entries(schedule || {}).forEach(([id, raw]) => {
    const [date, ...rest] = String(raw).split('|');
    if (/^\d{4}-\d{2}-\d{2}$/.test(date) && date < today && !doneSet.has(String(id))) out.push({ id, date, subject: rest.join('|') });
  });
  return out;
}

export function backlogMessage(items, today) {
  const by = {}; let oldest = 0;
  items.forEach(x => { by[x.subject] = (by[x.subject] || 0) + 1; oldest = Math.max(oldest, Math.round((Date.parse(today + 'T00:00:00Z') - Date.parse(x.date + 'T00:00:00Z')) / 864e5)); });
  const parts = Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([s, n]) => `${s}: ${n}`);
  const n = items.length;
  return { title: 'Backlog reminder', body: `${n} lecture${n === 1 ? '' : 's'} pending · oldest is ${oldest} day${oldest === 1 ? '' : 's'} behind` + (parts.length ? '\n' + parts.join(' · ') : '') };
}
