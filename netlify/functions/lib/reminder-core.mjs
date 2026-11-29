import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getDatabase } from 'firebase-admin/database';
import { getMessaging } from 'firebase-admin/messaging';
import { WINDOW_MS, ID_RE, safeId, trim, toMin, localParts, personalDue, doneSetFrom, backlogItems, backlogMessage } from './reminder-logic.mjs';

const EXPECTED_PROJECT = 'inter-planner';
const DEFAULT_DB_URL = 'https://inter-planner-default-rtdb.asia-southeast1.firebasedatabase.app';
const ROOT = 'ca_inter_planner_reminder_users';
const DATA = uid => `users/${uid}/ca_inter_planner_data`;

// Accepts the key however it was pasted (real line breaks, literal \n, spaces instead of line breaks, surrounding quotes)
// and rebuilds a clean PEM so the key always parses.
export function normalizePrivateKey(raw) {
  let k = String(raw || '').trim();
  if ((k.startsWith('"') && k.endsWith('"')) || (k.startsWith("'") && k.endsWith("'"))) k = k.slice(1, -1);
  k = k.replace(/\\n/g, '\n').replace(/\r/g, '');
  const m = k.match(/-----BEGIN ([A-Z ]*PRIVATE KEY)-----([\s\S]*?)-----END \1-----/);
  if (!m) throw new Error('FIREBASE_PRIVATE_KEY is missing or does not contain the -----BEGIN PRIVATE KEY----- / -----END PRIVATE KEY----- lines.');
  const body = m[2].replace(/[^A-Za-z0-9+/=]/g, '');
  return `-----BEGIN ${m[1]}-----\n${(body.match(/.{1,64}/g) || []).join('\n')}\n-----END ${m[1]}-----\n`;
}

function credentialConfig() {
  let projectId, clientEmail, privateKey;
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (raw) { const j = JSON.parse(raw); projectId = j.project_id; clientEmail = j.client_email; privateKey = j.private_key; }
  else { projectId = process.env.FIREBASE_PROJECT_ID || EXPECTED_PROJECT; clientEmail = (process.env.FIREBASE_CLIENT_EMAIL || '').trim().replace(/^["']|["']$/g, ''); privateKey = normalizePrivateKey(process.env.FIREBASE_PRIVATE_KEY); }
  if (!clientEmail || !privateKey) throw new Error('Missing FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY environment variables.');
  if (projectId !== EXPECTED_PROJECT) throw new Error(`Service account must belong to Firebase project ${EXPECTED_PROJECT}.`);
  return { projectId, clientEmail, privateKey };
}
function firebaseApp() {
  if (getApps().length) return getApps()[0];
  return initializeApp({ credential: cert(credentialConfig()), databaseURL: process.env.FIREBASE_DATABASE_URL || DEFAULT_DB_URL });
}

// Sends one reminder to every registered device. A "claim" is written first so two overlapping runs never send twice.
async function deliver(uid, s, ev, url, db, messaging) {
  const tokens = Object.entries(s.tokens || {}).filter(([, on]) => on === true).map(([t]) => t);
  if (!tokens.length) return 0;
  const ref = db.ref(`${ROOT}/${uid}/sent/${ev.id}`);
  const claim = await ref.transaction(cur => (cur ? undefined : Date.now()));
  if (!claim.committed) return 0;
  let ok = 0; const bad = [];
  try {
    for (let i = 0; i < tokens.length; i += 500) {
      const batch = tokens.slice(i, i + 500);
      const res = await messaging.sendEachForMulticast({
        tokens: batch,
        data: { title: trim(ev.title || 'CA Inter planner', 100), body: trim(ev.body || 'A planner slot is starting now.', 1000), url: ev.type === 'backlog' ? url + '#backlog' : url, eventId: ev.id, type: ev.type || 'lecture' },
        webpush: { headers: { Urgency: 'high', TTL: '1800' } }
      });
      ok += res.successCount;
      res.responses.forEach((r, k) => { if (!r.success && ['messaging/invalid-registration-token', 'messaging/registration-token-not-registered'].includes(r.error?.code)) bad.push(batch[k]); });
    }
    if (bad.length) { const upd = {}; bad.forEach(t => { upd[`tokens/${t}`] = null; }); await db.ref(`${ROOT}/${uid}`).update(upd); }
    if (!ok) throw new Error(`Firebase rejected every device for ${ev.id}`);
  } catch (error) { await ref.remove(); throw error; }
  return ok;
}

async function processUser(uid, s, now, db, messaging, stats) {
  try {
    if (!s || s.enabled !== true || !/^https:\/\//.test(s.siteUrl || '')) return;
    let local; try { local = localParts(now, typeof s.timeZone === 'string' ? s.timeZone : 'UTC'); } catch { local = localParts(now, 'UTC'); }
    const sent = s.sent && typeof s.sent === 'object' ? s.sent : {};
    const due = [];

    // 1. Lecture reminders (built by the planner for the next 400 days)
    for (const [id, ev] of Object.entries(s.events || {})) {
      if (!ID_RE.test(id) || !ev || typeof ev !== 'object' || sent[id]) continue;
      const age = now.getTime() - Date.parse(ev.at);
      if (Number.isFinite(age) && age >= 0 && age <= WINDOW_MS) due.push({ id, type: ev.type || 'lecture', title: ev.title, body: ev.body });
    }
    // 2. "Send test notification" button
    const t = s.testRequest;
    if (t && t.id && ID_RE.test('test_' + t.id) && !sent['test_' + t.id]) {
      const age = now.getTime() - Date.parse(t.at);
      if (age >= 0 && age <= WINDOW_MS) due.push({ id: 'test_' + t.id, type: 'test', title: 'Test reminder', body: 'Background push works — you can close the planner now.' });
    }
    // 3. Personal study slots (read straight from the saved planner)
    const slots = (await db.ref(`${DATA(uid)}/customSlots`).once('value')).val();
    for (const slot of Object.values(slots || {})) {
      const ymd = personalDue(slot, local); if (!ymd) continue;
      const id = safeId(`personal_${slot.id}_${ymd}`); if (sent[id]) continue;
      due.push({ id, type: 'personal', title: 'Personal study time', body: `${trim(slot.title || slot.type || 'Personal study', 300)} starts now.` });
    }
    // 4. Daily backlog reminder
    const bp = s.backlog || {};
    if (bp.enabled !== false && s.schedule) {
      const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(bp.time || '') ? bp.time : '20:00', id = `backlog_${local.date}`;
      if (local.minutes >= toMin(time) && !sent[id]) {
        const done = (await db.ref(`${DATA(uid)}/done`).once('value')).val();
        const pending = backlogItems(s.schedule, doneSetFrom(done), local.date);
        if (pending.length) due.push({ id, type: 'backlog', ...backlogMessage(pending, local.date) });
        else await db.ref(`${ROOT}/${uid}/sent/${id}`).set(Date.now());
      }
    }

    stats.due += due.length;
    for (const ev of due) {
      try { if (await deliver(uid, s, ev, s.siteUrl, db, messaging)) stats.sent++; }
      catch (error) { stats.errors.push(`${uid}/${ev.id}: ${error.message}`); }
    }
    // tidy: forget delivery records older than 7 days
    const old = Object.entries(sent).filter(([, v]) => typeof v === 'number' && v < now.getTime() - 7 * 864e5);
    if (old.length) { const upd = {}; old.forEach(([k]) => { upd[`sent/${k}`] = null; }); await db.ref(`${ROOT}/${uid}`).update(upd); }
  } catch (error) { stats.errors.push(`${uid}: ${error.message}`); }
}

export async function runReminders(now = new Date()) {
  const app = firebaseApp(), db = getDatabase(app), messaging = getMessaging(app);
  const snap = await db.ref(ROOT).orderByChild('enabled').equalTo(true).once('value');
  const stats = { at: now.toISOString(), users: 0, due: 0, sent: 0, errors: [] }, jobs = [];
  snap.forEach(u => { stats.users++; jobs.push(processUser(u.key, u.val(), now, db, messaging, stats)); });
  await Promise.all(jobs);
  return stats;
}
