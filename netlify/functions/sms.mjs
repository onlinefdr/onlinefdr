// Go-between for discovery call SMS reminders.
// The Google script ("Discovery call SMS reminders", in hello@onlinefdr.com.au) calls this every minute:
//   op 'pending' → returns reschedule requests made at onlinefdr.com.au/c/CODE, so the script can cancel them
//   op 'sync'    → saves the upcoming bookings that have a reschedule code, and clears requests it has handled
//   op 'report'  → adds that run's sent / failed text counts, shown on onlinefdr.com.au/dashboard
// Both sides share a key. The script makes its own and registers it on its first call; after that the
// website only accepts that key (stored in Netlify Blobs 'sms' / 'key'). To reset, delete that blob.
import { getStore } from '@netlify/blobs';

const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const clean = c => String(c || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 12);

export default async (req) => {
  if (req.method !== 'POST') return json({ ok: false }, 405);
  let body;
  try { body = await req.json(); } catch { return json({ ok: false }, 400); }
  const store = getStore('sms');
  const sent = String(body.key || '');
  if (sent.length < 32) return json({ ok: false }, 403);
  let key = await store.get('key');
  if (!key && body.op === 'register') { await store.set('key', sent); return json({ ok: true, registered: true }); }
  if (!key || sent !== key) return json({ ok: false }, 403);
  if (body.op === 'register') return json({ ok: true });

  if (body.op === 'pending') {
    const { blobs } = await store.list({ prefix: 'x/' });
    return json({ ok: true, cancel: blobs.map(b => b.key.slice(2)) });
  }

  if (body.op === 'sync') {
    const map = {};
    for (const b of Array.isArray(body.bookings) ? body.bookings : []) {
      const code = clean(b.code);
      if (code) map[code] = { when: String(b.when || '').slice(0, 80), end: Number(b.end) || 0 };
    }
    await store.setJSON('bookings', { at: Date.now(), map });
    for (const c of Array.isArray(body.done) ? body.done : []) {
      const code = clean(c);
      if (code) { await store.delete('x/' + code); await store.setJSON('gone/' + code, { at: Date.now() }); }
    }
    return json({ ok: true, count: Object.keys(map).length });
  }

  if (body.op === 'report') {   // texts sent / failed this run, for the dashboard
    const st = (await store.get('status', { type: 'json' })) || { days: {} };
    const day = new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Melbourne' });
    const d = st.days[day] || (st.days[day] = { sent: 0, failed: 0 });
    d.sent += Math.max(0, Number(body.sent) || 0);
    d.failed += Math.max(0, Number(body.failed) || 0);
    if (body.sent > 0) st.lastSent = Date.now();
    if (body.failed > 0) { st.lastFail = Date.now(); st.err = String(body.err || '').slice(0, 200); }
    for (const k of Object.keys(st.days).sort().slice(0, -400)) delete st.days[k];   // keep about a year
    await store.setJSON('status', st);
    return json({ ok: true });
  }

  return json({ ok: false }, 400);
};
