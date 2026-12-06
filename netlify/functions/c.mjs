// onlinefdr.com.au/c/CODE — the "Reschedule" link in discovery call SMS reminders.
// The Google script ("Discovery call SMS reminders") tells the website every minute which bookings have a code
// (see sms.mjs). Tapping "Cancel" here leaves a request that the script picks up within a minute: it cancels
// the booking in Kevin's calendar and Google emails the person the cancellation.
// GET shows the booking; the button POSTs back here to cancel it (link previews only ever GET).
import { getStore } from '@netlify/blobs';

const BOOK = 'https://calendar.google.com/calendar/appointments/schedules/AcZssZ3yP7iK21uRutgQ7XYKB1hkP5p2BBpFSZIAbBlF7K2NB_ttdHyc_hYZimJ6CFXo78tEUjws867Y';

export const config = { path: '/c/:code' };

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// the booking behind a code, if it can still be rescheduled
async function lookup(code) {
  try {
    const store = getStore('sms');
    if (await store.get('x/' + code) || await store.get('gone/' + code)) return { ok: false };
    const data = await store.get('bookings', { type: 'json' });
    const bk = data && data.map && data.map[code];
    if (!bk || bk.end < Date.now()) return { ok: false };
    return { ok: true, when: bk.when };
  } catch (e) {
    return { ok: false, error: true };
  }
}

function page(body) {
  return new Response(`<!DOCTYPE html>
<html lang="en-AU">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Reschedule your discovery call | onlinefdr.com.au</title>
<style>
  body{margin:0;background:#faf7f2;color:#2b2724;font:17px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
  .wrap{max-width:460px;margin:0 auto;padding:40px 22px}
  .brand{font-weight:700;color:#b5532f;letter-spacing:.02em;margin-bottom:28px;text-decoration:none;display:inline-block}
  h1{font-size:1.5rem;line-height:1.25;margin:0 0 14px}
  p{margin:0 0 18px}
  .when{font-weight:700}
  .btn{display:block;width:100%;box-sizing:border-box;padding:15px 18px;border:0;border-radius:10px;font:inherit;font-weight:700;text-align:center;text-decoration:none;cursor:pointer}
  .main{background:#b5532f;color:#fff}
  .quiet{background:transparent;color:#6b625b;margin-top:10px;font-weight:400}
  form{margin:0}
</style>
</head>
<body><div class="wrap"><a class="brand" href="/">onlinefdr.com.au</a>
${body}
</div></body></html>`, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}

const gone = () => page(`<h1>This booking can't be changed here</h1>
<p>It may already have been changed or cancelled, or the call time has passed.</p>
<a class="btn main" href="${BOOK}">Book a free discovery call</a>`);

const failed = () => page(`<h1>Something went wrong</h1>
<p>Your booking was not changed. Please use the link in your invite email, or call 1800 313 015.</p>`);

export default async (req, context) => {
  const url = new URL(req.url);
  const code = String(context.params?.code || url.pathname.split('/').pop() || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 12);
  if (!code) return gone();

  if (req.method === 'POST') {
    const r = await lookup(code);
    if (r.ok) {
      try { await getStore('sms').setJSON('x/' + code, { at: Date.now() }); }
      catch (e) { return failed(); }
    }
    if (r.ok) return page(`<h1>Your call is cancelled</h1>
<p>Now pick a new time. You'll get a new invite by email.</p>
<a class="btn main" href="${BOOK}">Pick a new time</a>`);
    return r.error ? failed() : gone();
  }

  if (url.searchParams.get('keep') === '1') {
    const r = await lookup(code);
    if (!r.ok) return r.error ? failed() : gone();
    return page(`<h1>No change made</h1>
<p>Your call is still booked for <span class="when">${esc(r.when)}</span>. See you then.</p>`);
  }

  const r = await lookup(code);
  if (!r.ok) return r.error ? failed() : gone();
  return page(`<h1>Reschedule your discovery call</h1>
<p>Your call is booked for <span class="when">${esc(r.when)}</span>.</p>
<p>Tap below to cancel it, then pick a new time that suits you.</p>
<form method="post" action="/c/${code}"><button class="btn main" type="submit">Cancel and pick a new time</button></form>
<a class="btn quiet" href="/c/${code}?keep=1">Keep my booking</a>`);
};
