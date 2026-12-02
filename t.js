/* onlinefdr.com.au - our own visit counter (Kevin, 2 Dec 2026). Replaces Google Analytics.

   WHAT IT SENDS: a random id made in this browser (stored only in this browser), the page path, how long the
   page was open and visible, how far down it was scrolled, the kind of device, how the visitor first arrived
   (Google ad and its keyword, Google search, another site, direct), and when a phone number, booking link,
   email link or form is used. Never a name, phone number, email address, form answer or IP address.
   Nothing goes to Google or any other company: it goes only to our own function (/.netlify/functions/stats).

   A browser that has signed in to /dashboard is marked as Kevin's and is not counted. */
(function () {
  if (window.__ofdrT) return; window.__ofdrT = 1;
  var EP = '/.netlify/functions/stats', path = location.pathname;
  if (/^\/dashboard/.test(path)) return;
  var ls = null; try { ls = window.localStorage; ls.setItem('_t', '1'); ls.removeItem('_t'); } catch (e) { ls = null; }
  var get = function (k) { try { return ls ? ls.getItem(k) : null; } catch (e) { return null; } };
  var set = function (k, v) { try { if (ls) ls.setItem(k, v); } catch (e) {} };
  if (get('ofdr_me')) return;
  var hex = function (n) {
    var a = new Uint8Array(n), s = '';
    try { crypto.getRandomValues(a); } catch (e) { for (var j = 0; j < n; j++) a[j] = Math.floor(Math.random() * 256); }
    for (var i = 0; i < n; i++) s += ('0' + a[i].toString(16)).slice(-2);
    return s;
  };
  var vid = get('ofdr_vid'); if (!/^[a-f0-9]{32}$/.test(vid || '')) { vid = hex(16); set('ofdr_vid', vid); }
  var pvid = hex(6);

  /* how this visit arrived */
  var q = new URLSearchParams(location.search), ad = !!(q.get('gclid') || q.get('gbraid') || q.get('wbraid') || q.get('src') === 'gads');
  var src = '';
  if (!ad) {
    var us = (q.get('utm_source') || '').toLowerCase(), r = '';
    try { r = document.referrer ? new URL(document.referrer).hostname.replace(/^www\./, '') : ''; } catch (e) {}
    if (r === location.hostname.replace(/^www\./, '')) src = '';
    else if (/facebook|fb\b/.test(us) || /facebook\.com$|fb\.com$|fb\.me$/.test(r)) src = 'fb';
    else if (/instagram/.test(us) || /instagram\.com$/.test(r)) src = 'ig';
    else if (/linkedin/.test(us) || /linkedin\.com$|lnkd\.in$/.test(r)) src = 'li';
    else if (/^google\./.test(r) || /\.google\./.test(r)) src = 'gs';
    else if (/bing\.com$|duckduckgo\.com$|yahoo\.com$|ecosia\.org$|search\.brave\.com$/.test(r)) src = 'os';
    else if (/chatgpt\.com$|openai\.com$|perplexity\.ai$|claude\.ai$|gemini\.google\.com$|copilot\.microsoft\.com$/.test(r)) src = 'ai';
    else if (r) src = 'w:' + r.slice(0, 40);
    else src = 'dir';
  }
  var w = Math.min(screen.width || 0, window.innerWidth || 9999), ua = navigator.userAgent || '';
  var dev = /iPad|Tablet/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua)) ? 't' : (/Mobi|iPhone|Android/i.test(ua) || w < 700 ? 'm' : 'd');

  /* time visible on this page, and how far down it was scrolled */
  var vis = 0, since = document.visibilityState === 'visible' ? Date.now() : 0, maxSc = 0;
  var secs = function () { return Math.round((vis + (since ? Date.now() - since : 0)) / 1000); };
  var scroll = function () {
    var h = Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0) - window.innerHeight;
    var p = h > 0 ? Math.round(100 * (window.scrollY || window.pageYOffset || 0) / h) : 100;
    if (p > maxSc) maxSc = Math.min(100, p);
  };
  window.addEventListener('scroll', scroll, { passive: true });

  var send = function (o, beacon) {
    o.vid = vid;
    var s = JSON.stringify(o);
    try { if (beacon && navigator.sendBeacon && navigator.sendBeacon(EP, new Blob([s], { type: 'text/plain' }))) return; } catch (e) {}
    try { fetch(EP, { method: 'POST', body: s, keepalive: true, headers: { 'Content-Type': 'text/plain' } }); } catch (e) {}
  };

  /* the last page's timing is also kept here and sent with this page, in case its own last message was lost */
  var prev = null; try { prev = JSON.parse(get('ofdr_prev') || 'null'); } catch (e) {}
  var view = { ev: 'pv', id: pvid, p: path.slice(0, 120), dev: dev, ad: ad ? 1 : 0, kw: ad ? (q.get('kw') || '').slice(0, 60) : '', mt: ad ? (q.get('mt') || '').slice(0, 1) : '', src: src };
  if (prev && /^[a-f0-9]{12}$/.test(prev.id || '')) view.prev = prev;
  send(view);

  var flushed = 0;
  var flush = function () {
    scroll();
    var o = { id: pvid, s: secs(), sc: maxSc };
    set('ofdr_prev', JSON.stringify(o));
    if (Date.now() - flushed < 1000) return; flushed = Date.now();
    o.ev = 'pe'; send(o, true);
  };
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') { if (since) { vis += Date.now() - since; since = 0; } flush(); }
    else if (!since) since = Date.now();
  });
  window.addEventListener('pagehide', flush);

  /* leads: calls, booking links, email links, forms */
  var lead = function (k) { send({ ev: 'lead', k: k, id: pvid, p: path.slice(0, 120) }, true); };
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null; if (!a) return;
    var h = a.getAttribute('href') || '';
    if (/^tel:/i.test(h)) lead('call');
    else if (/^mailto:/i.test(h)) lead('email');
    else if (/calendar\.app\.google|calendar\.google\.com\/calendar\/appointments|^\/(book-coaching|confidential-intake-\d+mins)/i.test(h)) lead('book');
  }, true);
  document.addEventListener('submit', function (e) {
    var f = e.target, n = f && (f.getAttribute('name') || f.id) || 'form';
    lead('form:' + String(n).replace(/[^a-z0-9-]/gi, '').slice(0, 30));
  }, true);
})();
