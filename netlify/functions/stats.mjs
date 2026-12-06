/* onlinefdr.com.au - our own counter and the /dashboard behind it (Kevin, 2 Dec 2026). Replaces Google Analytics.

   WHAT IT HOLDS, AND WHAT IT DOES NOT
   One row per browser (store "stats", key v/<id>), keyed by a random id made in that browser that exists nowhere
   else. A row holds when it was first and last seen, how it first arrived (Google ad and keyword, Google search,
   another site, direct), the kind of device, each page viewed (path, when, seconds visible, how far scrolled) and
   each lead action (phone, booking link, email link, form sent, with the page it happened on). No name, no phone
   number, no email address, no form answers, no IP address. Nothing is sent to Google. Rows are kept 365 days.

   SIGN-IN: the same as GetCoPlan and The Last Step. DASHBOARD_PASSWORD, then a six-digit code emailed to
   ADMIN_EMAIL (or DESTINATION_EMAIL if ADMIN_EMAIL is not set) through the site's Gmail sender. A pass lasts
   30 minutes and is renewed while the dashboard is in use. Changing DASHBOARD_PASSWORD cancels every pass. */
import crypto from 'node:crypto';
import { getStore } from '@netlify/blobs';
import nodemailer from 'nodemailer';

const TTL = 365 * 864e5, PASS_MIN = 365 * 24 * 60 /* Kevin 2 Dec 2026: no 30-minute timeout */, CODE_MIN = 10, MAXVIEWS = 300, MAXLEADS = 100;
const BOT = /bot|crawl|spider|slurp|adsbot|mediapartners|google-inspectiontool|googleother|apis-google|feedfetcher|headlesschrome|lighthouse|pagespeed|preview|facebookexternalhit|curl|wget|python|node-fetch/i;
const S = () => getStore({ name: 'stats', consistency: 'strong' });
const now = () => Date.now();
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const goodId = (x) => typeof x === 'string' && /^[a-f0-9]{32}$/.test(x);
const goodPv = (x) => typeof x === 'string' && /^[a-f0-9]{12}$/.test(x);
const clean = (x, n) => String(x == null ? '' : x).replace(/[\r\n<>"'`]/g, ' ').trim().slice(0, n);
const cleanPath = (p) => { const s = String(p || '/').split('?')[0].split('#')[0].slice(0, 120); return /^\/[\w\-./%]*$/.test(s) ? s : '/'; };
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const slow = () => new Promise((r) => setTimeout(r, 400));
const num = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(Number(v) || 0)));

/* ---------- counting ---------- */
async function hit(req, b) {
  if (!goodId(b.vid)) return json({ ok: true });
  const bot = BOT.test(req.headers.get('user-agent') || '');
  const store = S(), key = 'v/' + b.vid, t = now();
  if (b.ev === 'me') { try { await store.setJSON('x/' + b.vid, { at: t }); await store.delete(key); } catch {} return json({ ok: true }); }
  try { if (await store.get('x/' + b.vid)) return json({ ok: true }); } catch {}
  let r = null; try { r = await store.get(key, { type: 'json' }); } catch { r = null; }
  /* robots are not counted; checked when a browser is first seen (a page-leave message can carry a different signature) */
  if (!r) { if (bot || b.ev !== 'pv') return json({ ok: true }); r = { first: t, visits: 0, pv: [], leads: [] }; }
  r.pv = r.pv || []; r.leads = r.leads || [];
  const setTiming = (o) => {
    if (!o || !goodPv(o.id)) return;
    const v = r.pv.find((x) => x.id === o.id); if (!v) return;
    v.s = Math.max(v.s || 0, num(o.s, 0, 3 * 3600)); v.sc = Math.max(v.sc || 0, num(o.sc, 0, 100));
  };
  if (b.ev === 'pv' && goodPv(b.id)) {
    setTiming(b.prev);
    /* a new visit is any page after 30 quiet minutes */
    if (!r.lastHit || t - r.lastHit > 30 * 60e3) { r.visits = (r.visits || 0) + 1; r.vt = (r.vt || []).concat(t).slice(-60); }
    if (!r.pv.some((x) => x.id === b.id)) r.pv.push({ id: b.id, p: cleanPath(b.p), t, s: 0, sc: 0, ad: b.ad ? 1 : undefined });
    if (r.pv.length > MAXVIEWS) r.pv = r.pv.slice(-MAXVIEWS);
    /* how they first came: the first ad click counts, and an ad later on is kept too */
    if (b.ad) {
      if (!r.ad) { r.ad = t; r.kw = clean(b.kw, 60).toLowerCase(); r.mt = clean(b.mt, 1); }
      r.adv = (r.adv || []).concat(t).slice(-40);
    }
    if (!r.src && r.pv.length === 1 && typeof b.src === 'string' && /^(fb|ig|li|gs|os|ai|dir|w:[a-z0-9.-]{1,40})$/.test(b.src)) r.src = b.src;
    if (!r.dev && /^[mtd]$/.test(b.dev || '')) r.dev = b.dev;
    r.lastHit = t;
  } else if (b.ev === 'pe') {
    setTiming(b);
  } else if (b.ev === 'lead') {
    const k = /^(call|email|book|form:[a-z0-9-]{1,30})$/i.test(b.k || '') ? String(b.k).toLowerCase() : '';
    if (k) {
      /* the same action on the same page within 10 seconds counts once */
      const p = cleanPath(b.p);
      if (!r.leads.some((l) => l.k === k && l.p === p && t - l.t < 10e3)) r.leads.push({ k, p, t });
      if (r.leads.length > MAXLEADS) r.leads = r.leads.slice(-MAXLEADS);
    }
  } else return json({ ok: true });
  r.last = t;
  await store.setJSON(key, r);
  return json({ ok: true });
}

/* ---------- dashboard sign-in (as GetCoPlan and The Last Step) ---------- */
const pwOk = (pw) => { const w = process.env.DASHBOARD_PASSWORD; return !!w && typeof pw === 'string' && same(sha(pw), sha(w)); };
const passKey = () => crypto.createHash('sha256').update('ofdr-dash|' + process.env.DASHBOARD_PASSWORD).digest();
const makePass = () => { const m = 'p1.' + (now() + PASS_MIN * 60e3); return m + '.' + crypto.createHmac('sha256', passKey()).update(m).digest('hex'); };
const passOk = (p) => {
  if (!process.env.DASHBOARD_PASSWORD || typeof p !== 'string') return false;
  const m = /^p1\.(\d{13})\.([a-f0-9]{64})$/.exec(p); if (!m || +m[1] < now()) return false;
  return same(m[2], crypto.createHmac('sha256', passKey()).update('p1.' + m[1]).digest('hex'));
};
async function mail(to, subject, text) {
  if (!process.env.GMAIL_USER || !process.env.GMAIL_APP_PASSWORD) return false;
  try {
    const tr = nodemailer.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user: process.env.GMAIL_USER, pass: process.env.GMAIL_APP_PASSWORD } });
    await tr.sendMail({ from: '"onlinefdr dashboard" <' + process.env.GMAIL_USER + '>', to, subject, text });
    return true;
  } catch (e) { console.log('[mail] ' + e.message); return false; }
}
async function dashStart(b) {
  if (!process.env.DASHBOARD_PASSWORD) return json({ error: 'The dashboard is not switched on yet: DASHBOARD_PASSWORD is not set in Netlify.' }, 503);
  if (!pwOk(b.password)) { await slow(); return json({ error: 'Wrong password.' }, 401); }
  const to = process.env.ADMIN_EMAIL || process.env.DESTINATION_EMAIL;
  if (!to) return json({ error: 'ADMIN_EMAIL is not set in Netlify, so there is nowhere to send the code.' }, 503);
  const c = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
  await S().setJSON('adm/code', { h: sha('ofdr-dash-code|' + c), exp: now() + CODE_MIN * 60e3, tries: 0 });
  const ok = await mail(to, 'Dashboard code: ' + c, 'Your code to open the onlinefdr.com.au dashboard is ' + c + '\n\nIt works for ' + CODE_MIN + ' minutes.\n\nIf you did not just try to open the dashboard, someone else has the dashboard password. Change DASHBOARD_PASSWORD in Netlify straight away.\n\nonlinefdr.com.au');
  if (!ok) return json({ error: 'The code email could not be sent. Try again in a minute.', dev: process.env.OFDR_DEV_SHOWCODE ? c : undefined }, 502);
  const [u, d] = to.split('@');
  return json({ ok: true, sentTo: u.slice(0, 2) + '…@' + d });
}
async function dashConfirm(b) {
  if (!pwOk(b.password)) { await slow(); return json({ error: 'Wrong password.' }, 401); }
  const store = S(), r = await store.get('adm/code', { type: 'json' });
  if (!r || r.exp < now()) return json({ error: 'That code has expired. Go back and send a new one.' }, 401);
  const c = String(b.code || '').replace(/\D/g, '');
  if (c.length !== 6 || !same(sha('ofdr-dash-code|' + c), r.h)) {
    r.tries = (r.tries || 0) + 1;
    if (r.tries >= 5) { await store.delete('adm/code'); return json({ error: 'Too many wrong codes. Go back and send a new one.' }, 401); }
    await store.setJSON('adm/code', r); await slow();
    return json({ error: "That code isn't right." }, 401);
  }
  await store.delete('adm/code');
  return json({ ok: true, pass: makePass(), minutes: PASS_MIN });
}

/* ---------- ad spend, typed in by Kevin each week (Monday's date) ---------- */
async function dashSpend(b) {
  if (!passOk(b.pass)) return json({ error: 'signin' }, 401);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(b.week || ''))) return json({ error: 'week' }, 400);
  const store = S(), sp = (await store.get('spend', { type: 'json' })) || {};
  const amt = Math.round(Number(b.amount) * 100) / 100;
  if (b.amount === '' || b.amount == null || !(amt >= 0)) delete sp[b.week]; else sp[b.week] = amt;
  await store.setJSON('spend', sp);
  return json({ ok: true, spend: sp, pass: makePass() });
}

/* ---------- the numbers ---------- */
const MEL = 'Australia/Melbourne';
const dayKey = (t) => new Date(t).toLocaleDateString('en-CA', { timeZone: MEL });
const weekKey = (t) => { const d = new Date(dayKey(t) + 'T00:00:00Z'), w = (d.getUTCDay() + 6) % 7; d.setUTCDate(d.getUTCDate() - w); return d.toISOString().slice(0, 10); };
const leadKind = (k) => (k.startsWith('form:') ? 'form' : k);

async function readAll(store, prefix) {
  const { blobs } = await store.list({ prefix }), out = [];
  for (let i = 0; i < blobs.length; i += 25) {
    const part = await Promise.all(blobs.slice(i, i + 25).map(async (bl) => { try { return [bl.key, await store.get(bl.key, { type: 'json' })]; } catch { return [bl.key, null]; } }));
    out.push(...part);
  }
  return out;
}

async function report(daysIn) {
  const days = Math.max(0, Math.min(400, Number(daysIn) || 0)), t = now(), from = days ? t - days * 864e5 : 0;
  const store = S(), rows = [];
  for (const [k, r] of await readAll(store, 'v/')) {
    if (!r || !r.first) continue;
    if ((r.last || r.first) < t - TTL) { try { await store.delete(k); } catch {} continue; }
    rows.push(r);
  }
  const spend = (await store.get('spend', { type: 'json' })) || {};
  const srcOf = (r) => (r.ad ? 'ads' : r.src || 'dir');
  const tot = { visitors: 0, adVisitors: 0, views: 0, leads: 0, adLeads: 0, leadVisitors: 0, adLeadVisitors: 0, secs: 0, byKind: {}, adByKind: {} };
  const pages = {}, sources = {}, devices = {}, weeks = {}, kws = {}, landing = {}, recent = [];
  const W = (k) => weeks[k] || (weeks[k] = { visitors: 0, adVisitors: 0, views: 0, leads: 0, adLeads: 0 });
  for (const r of rows) {
    const pv = (r.pv || []).filter((v) => v.t >= from), leads = (r.leads || []).filter((l) => l.t >= from);
    if (!pv.length && !leads.length) continue;
    const isAd = !!r.ad, src = srcOf(r);
    tot.visitors++; if (isAd) tot.adVisitors++;
    tot.views += pv.length; tot.leads += leads.length; if (isAd) tot.adLeads += leads.length;
    if (leads.length) { tot.leadVisitors++; if (isAd) tot.adLeadVisitors++; }
    sources[src] = sources[src] || { visitors: 0, leads: 0, leadVisitors: 0 }; sources[src].visitors++; sources[src].leads += leads.length; if (leads.length) sources[src].leadVisitors++;
    const dv = r.dev || 'd'; devices[dv] = devices[dv] || { visitors: 0, leads: 0 }; devices[dv].visitors++; devices[dv].leads += leads.length;
    for (const l of leads) { const lk = leadKind(l.k); tot.byKind[lk] = (tot.byKind[lk] || 0) + 1; if (isAd) tot.adByKind[lk] = (tot.adByKind[lk] || 0) + 1; }
    /* pages: views, people, time visible, scroll; and which page each visit landed on */
    const seen = new Set();
    pv.forEach((v, i) => {
      const P = pages[v.p] || (pages[v.p] = { views: 0, visitors: 0, secs: 0, timed: 0, sc: 0, land: 0, adLand: 0, leads: 0 });
      P.views++; if (!seen.has(v.p)) { P.visitors++; seen.add(v.p); }
      if (v.s > 0) { P.secs += v.s; P.timed++; P.sc += v.sc || 0; tot.secs += v.s; }
      const prevT = i ? pv[i - 1].t : 0;
      if (!i || v.t - prevT > 30 * 60e3) { P.land++; if (v.ad) P.adLand++; landing[v.p] = (landing[v.p] || 0) + 1; }
    });
    for (const l of leads) { if (pages[l.p]) pages[l.p].leads++; }
    /* weeks (Monday start, Melbourne time): a person counts once in each week they visited */
    const wk = new Set(pv.map((v) => weekKey(v.t)));
    for (const k of wk) { const w = W(k); w.visitors++; if (isAd) w.adVisitors++; }
    for (const v of pv) W(weekKey(v.t)).views++;
    for (const l of leads) { const w = W(weekKey(l.t)); w.leads++; if (isAd) w.adLeads++; }
    if (isAd) { const kw = r.kw || '(not given)'; const K = kws[kw] || (kws[kw] = { visitors: 0, leads: 0, leadVisitors: 0, mt: r.mt || '' }); K.visitors++; K.leads += leads.length; if (leads.length) K.leadVisitors++; }
    recent.push({ first: r.first, last: Math.max(...pv.map((v) => v.t), ...leads.map((l) => l.t)), src, kw: r.kw || '', dev: dv, visits: r.visits || 1,
      secs: pv.reduce((a, v) => a + (v.s || 0), 0), pages: pv.map((v) => [v.p, v.t, v.s || 0, v.sc || 0]), leads: leads.map((l) => [l.k, l.p, l.t]) });
  }
  for (const w of Object.keys(spend)) if (!days || new Date(w + 'T00:00:00Z').getTime() + 7 * 864e5 >= from) W(w).spend = spend[w];
  recent.sort((a, b) => b.last - a.last);
  const spendTotal = Object.keys(weeks).reduce((a, k) => a + (weeks[k].spend || 0), 0);
  return { at: t, days, tot, spendTotal, pages, sources, devices, weeks, kws, landing, recent: recent.slice(0, 150), spend };
}

async function dashData(b) {
  if (!passOk(b.pass)) return json({ error: 'signin' }, 401);
  const out = await report(b.days);
  try { out.mail = await S().get('mail/status', { type: 'json' }); } catch { out.mail = null; }   // form emails: failing or not
  try {   // SMS reminders (Google script → sms.mjs): texts sent per day, failures, and when the script last checked in
    const sms = getStore({ name: 'sms', consistency: 'strong' });
    const st = (await sms.get('status', { type: 'json' })) || { days: {} };
    const bk = await sms.get('bookings', { type: 'json' });
    const from = b.days > 0 ? new Date(now() - (b.days - 1) * 864e5).toLocaleDateString('en-CA', { timeZone: 'Australia/Melbourne' }) : '';
    let sent = 0, failed = 0;
    for (const [d, v] of Object.entries(st.days || {})) if (d >= from) { sent += v.sent || 0; failed += v.failed || 0; }
    out.sms = { sent, failed, lastSent: st.lastSent || 0, lastFail: st.lastFail || 0, err: st.err || '', lastRun: bk ? bk.at : 0, upcoming: bk ? Object.keys(bk.map || {}).length : 0 };
  } catch { out.sms = null; }
  /* the browser that signed in is Kevin's: it stops being counted, and its row goes */
  if (goodId(b.vid)) { try { await S().setJSON('x/' + b.vid, { at: now() }); await S().delete('v/' + b.vid); } catch {} }
  out.pass = makePass();
  return json(out);
}

export default async (req) => {
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  let b = null; try { b = JSON.parse(await req.text()); } catch { b = null; }
  if (!b || typeof b !== 'object') return json({ ok: true });
  try {
    switch (b.action) {
      case 'start': return await dashStart(b);
      case 'confirm': return await dashConfirm(b);
      case 'data': return await dashData(b);
      case 'spend': return await dashSpend(b);
      default: return await hit(req, b);
    }
  } catch (e) {
    console.log('[stats] ' + (e && e.message));
    return b.action ? json({ error: 'Something went wrong on the server. Try again in a minute.' }, 500) : json({ ok: true });
  }
};
