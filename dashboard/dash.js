/* onlinefdr dashboard (Kevin 2 Dec 2026): password, then an emailed code, then the numbers.
   Kevin 2 Dec 2026: the pass is kept in this browser (localStorage) and lasts until Sign out.
   The browser that signs in is marked as Kevin's and is not counted from then on. */
(function () {
  var EP = '/.netlify/functions/stats';
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var pass = function () { try { return localStorage.getItem('ofdr-dash') || ''; } catch (x) { return ''; } };
  var setPass = function (p) { try { if (p) localStorage.setItem('ofdr-dash', p); else localStorage.removeItem('ofdr-dash'); } catch (x) {} };
  var vid = function () { try { return localStorage.getItem('ofdr_vid') || ''; } catch (x) { return ''; } };
  var api = function (o) {
    return fetch(EP, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(o) })
      .then(function (r) { return r.json().catch(function () { return { error: 'The server sent back something unexpected.' }; }); })
      .catch(function () { return { error: 'Could not reach the server. Check your connection.' }; });
  };
  var pw = '';

  /* ---------- sign-in ---------- */
  $('gate-form').addEventListener('submit', function (e) {
    e.preventDefault(); pw = $('pw').value; $('gate-err').textContent = '';
    var btn = e.target.querySelector('button'); btn.disabled = true;
    api({ action: 'start', password: pw }).then(function (j) {
      btn.disabled = false;
      if (j.error) { $('gate-err').textContent = j.error; return; }
      $('code-sub').textContent = 'We emailed a six-digit code to ' + (j.sentTo || 'you') + '. It works for 10 minutes.';
      $('gate-form').hidden = true; $('code-form').hidden = false; $('code').focus();
    });
  });
  $('code-form').addEventListener('submit', function (e) {
    e.preventDefault(); $('code-err').textContent = '';
    var btn = e.target.querySelector('button'); btn.disabled = true;
    api({ action: 'confirm', password: pw, code: $('code').value }).then(function (j) {
      btn.disabled = false;
      if (j.error) { $('code-err').textContent = j.error; return; }
      setPass(j.pass); pw = ''; $('pw').value = ''; $('code').value = ''; open();
    });
  });
  $('code-back').addEventListener('click', function (e) { e.preventDefault(); $('code-form').hidden = true; $('gate-form').hidden = false; $('pw').focus(); });
  $('out').addEventListener('click', function () { setPass(''); location.reload(); });
  $('refresh').addEventListener('click', function () { load(); });
  $('period').addEventListener('change', function () { load(); });

  function open() { try { localStorage.setItem('ofdr_me', '1'); } catch (x) {} $('gate').hidden = true; $('app').hidden = false; load(); }
  function signedOut() { setPass(''); $('app').hidden = true; $('gate').hidden = false; $('gate-form').hidden = false; $('code-form').hidden = true; $('gate-err').textContent = 'Your sign-in has expired. Sign in again.'; }

  /* ---------- formatting ---------- */
  var n = function (v) { return (Number(v) || 0).toLocaleString('en-AU'); };
  var money = function (v) { return v == null || isNaN(v) ? '—' : '$' + Number(v).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
  var per = function (a, b) { return b ? money(a / b) : '—'; };
  var pct = function (a, b) { return b ? Math.round(100 * a / b) + '%' : '—'; };
  var dur = function (s) { s = Math.round(Number(s) || 0); if (!s) return '—'; if (s < 60) return s + 's'; var m = Math.floor(s / 60); return m < 60 ? m + 'm ' + (s % 60) + 's' : Math.floor(m / 60) + 'h ' + (m % 60) + 'm'; };
  var when = function (t) { return new Date(t).toLocaleString('en-AU', { timeZone: 'Australia/Melbourne', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); };
  var wkLabel = function (k) { var d = new Date(k + 'T00:00:00Z'); return d.toLocaleDateString('en-AU', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }); };
  var SRC = { ads: 'Google Ads', gs: 'Google search', os: 'Other search engine', ai: 'AI chat (ChatGPT etc.)', fb: 'Facebook', ig: 'Instagram', li: 'LinkedIn', dir: 'Direct or unknown' };
  var srcName = function (s) { return SRC[s] || (s && s.indexOf('w:') === 0 ? s.slice(2) : s || 'Direct or unknown'); };
  var DEV = { m: 'Phone', t: 'Tablet', d: 'Computer' };
  var KIND = { book: 'Opened a booking link', call: 'Tapped the phone number', form: 'Sent a form', email: 'Tapped the email address' };
  var kindName = function (k) { if (k.indexOf('form:') === 0) { var f = k.slice(5); return 'Sent the ' + ({ 'start-lead': 'Start page', 'callback-request': 'callback' }[f] || f) + ' form'; } return KIND[k] || k; };
  var MT = { e: 'exact', p: 'phrase', b: 'broad' };
  var table = function (head, rows, empty) {
    if (!rows.length) return '<p class="none">' + (empty || 'Nothing yet.') + '</p>';
    return '<table><thead><tr>' + head.map(function (h) { return '<th' + (h.charAt(0) === '#' ? ' class="n">' + h.slice(1) : '>' + h) + '</th>'; }).join('') + '</tr></thead><tbody>' + rows.join('') + '</tbody></table>';
  };

  var D = null, OPEN = {};
  function load() {
    $('asat').textContent = 'Loading…';
    api({ action: 'data', pass: pass(), days: +$('period').value, vid: vid() }).then(function (j) {
      if (j.error === 'signin') return signedOut();
      if (j.error) { $('asat').textContent = j.error; return; }
      if (j.pass) setPass(j.pass);
      D = j; draw();
    });
  }

  function draw() {
    var j = D, T = j.tot;
    $('asat').textContent = 'Updated ' + when(j.at);
    /* Kevin 2 Dec 2026: form emails failing shows here in red until the next one sends */
    var M = j.mail, mw = $('mailwarn');
    if (M && M.failed > 0) {
      mw.hidden = false;
      mw.innerHTML = '<b>Form emails are not being sent</b>' + n(M.failed) + ' form submission' + (M.failed === 1 ? '' : 's') + ' since ' + when(M.lastFail) +
        ' did not reach your inbox. They are still saved in Netlify (Forms). Last error: ' + esc(M.err || 'unknown') + '. Usual cause: GMAIL_APP_PASSWORD missing or wrong in Netlify.';
    } else mw.hidden = true;
    /* SMS reminders: red if a text failed in the last day, or the Google script has stopped checking in */
    var SM = j.sms, sw = $('smswarn'), day = 864e5, nowMs = Date.now();
    if (SM && SM.lastFail && nowMs - SM.lastFail < day && SM.lastFail > SM.lastSent) {
      sw.hidden = false;
      sw.innerHTML = '<b>SMS reminders are failing</b>The last text could not be sent (' + when(SM.lastFail) + '). Last error: ' + esc(SM.err || 'unknown') +
        '. Check Crazytel (Email-to-SMS) and your Crazytel balance.';
    } else if (SM && SM.lastRun && nowMs - SM.lastRun > 30 * 60e3) {
      sw.hidden = false;
      sw.innerHTML = '<b>SMS reminders have stopped</b>The Google script last checked your calendar ' + when(SM.lastRun) +
        '. Open script.google.com (hello@onlinefdr.com.au), project "Discovery call SMS reminders", and run install.';
    } else sw.hidden = true;
    /* tiles */
    var adLeadPeople = T.adLeadVisitors || 0;
    $('tiles').innerHTML = [
      ['Visitors', n(T.visitors), ''], ['Page views', n(T.views), ''], ['People who became a lead', n(T.leadVisitors) + ' <small style="font-size:13px;color:#5B6770">(' + pct(T.leadVisitors, T.visitors) + ')</small>', ''],
      ['From Google Ads', n(T.adVisitors), 'ad'], ['Ad spend', money(j.spendTotal), 'ad'], ['Cost per ad visitor', per(j.spendTotal, T.adVisitors), 'ad'],
      ['Ad visitors who became a lead', n(adLeadPeople), 'ad'], ['Cost per lead from ads', per(j.spendTotal, adLeadPeople), 'ad'],
      ['SMS reminders sent', SM ? n(SM.sent) + (SM.failed ? ' <small style="font-size:13px;color:#B3261E;letter-spacing:0;font-weight:600">(' + n(SM.failed) + '&nbsp;failed)</small>' : '') : '&ndash;', ''],
      ['Upcoming calls with SMS reminders', SM ? n(SM.upcoming) : '&ndash;', '']
    ].map(function (x) { return '<div class="t ' + x[2] + '"><div class="v">' + x[1] + '</div><div class="l">' + x[0] + '</div></div>'; }).join('');

    /* weeks */
    var wk = Object.keys(j.weeks).sort().reverse();
    $('weeks').innerHTML = table(['Week starting', '#Ad spend', '#Ad visitors', '#Leads from ads', '#Cost per ad lead', '#All visitors', '#All leads', '#Page views'], wk.map(function (k) {
      var w = j.weeks[k];
      return '<tr><td>' + wkLabel(k) + '</td><td class="n"><input class="spend" data-w="' + k + '" inputmode="decimal" value="' + (w.spend != null ? Number(w.spend).toFixed(2) : '') + '" placeholder="$0.00" aria-label="Ad spend for week starting ' + wkLabel(k) + '"></td>' +
        '<td class="n">' + n(w.adVisitors) + '</td><td class="n">' + n(w.adLeads) + '</td><td class="n">' + per(w.spend || 0, w.adLeads) + '</td><td class="n">' + n(w.visitors) + '</td><td class="n">' + n(w.leads) + '</td><td class="n">' + n(w.views) + '</td></tr>';
    }), 'No visits in this period yet.') + addWeekHtml();
    bindSpend();

    /* keywords */
    var kw = Object.keys(j.kws).sort(function (a, b) { return j.kws[b].visitors - j.kws[a].visitors; });
    $('kw').innerHTML = table(['Keyword', '#Visitors', '#Became a lead', '#Leads'], kw.map(function (k) {
      var K = j.kws[k]; return '<tr><td>' + esc(k) + (K.mt ? ' <span class="pill">' + (MT[K.mt] || K.mt) + '</span>' : '') + '</td><td class="n">' + n(K.visitors) + '</td><td class="n">' + n(K.leadVisitors) + '</td><td class="n">' + n(K.leads) + '</td></tr>';
    }), 'No ad visitors in this period yet.');

    /* leads by kind */
    var kinds = Object.keys(T.byKind).sort(function (a, b) { return T.byKind[b] - T.byKind[a]; });
    $('leads').innerHTML = table(['What they did', '#Everyone', '#From ads'], kinds.map(function (k) {
      return '<tr><td>' + esc(KIND[k] || k) + '</td><td class="n">' + n(T.byKind[k]) + '</td><td class="n">' + n(T.adByKind[k] || 0) + '</td></tr>';
    }), 'No leads in this period yet.');

    /* sources */
    var ss = Object.keys(j.sources).sort(function (a, b) { return j.sources[b].visitors - j.sources[a].visitors; }), smax = ss.length ? j.sources[ss[0]].visitors : 1;
    $('src').innerHTML = table(['Source', '#Visitors', '#Became a lead'], ss.map(function (s) {
      var S = j.sources[s]; return '<tr><td>' + esc(srcName(s)) + '<div class="bar" style="width:' + Math.max(2, 100 * S.visitors / smax) + '%"></div></td><td class="n">' + n(S.visitors) + '</td><td class="n">' + n(S.leadVisitors) + ' <small>(' + pct(S.leadVisitors, S.visitors) + ')</small></td></tr>';
    }), 'No visitors in this period yet.');

    /* devices */
    $('dev').innerHTML = table(['Device', '#Visitors', '#Leads'], ['m', 'd', 't'].filter(function (d) { return j.devices[d]; }).map(function (d) {
      return '<tr><td>' + DEV[d] + '</td><td class="n">' + n(j.devices[d].visitors) + ' <small>(' + pct(j.devices[d].visitors, T.visitors) + ')</small></td><td class="n">' + n(j.devices[d].leads) + '</td></tr>';
    }), 'No visitors in this period yet.');

    /* pages */
    var ps = Object.keys(j.pages).sort(function (a, b) { return j.pages[b].views - j.pages[a].views; });
    $('pages').innerHTML = table(['Page', '#Views', '#People', '#Average time', '#Scrolled (average)', '#Landed here', '#From an ad', '#Leads on this page'], ps.map(function (p) {
      var P = j.pages[p];
      return '<tr><td><a class="path" href="' + esc(p) + '" target="_blank" rel="noopener">' + esc(p) + '</a></td><td class="n">' + n(P.views) + '</td><td class="n">' + n(P.visitors) + '</td><td class="n">' + dur(P.timed ? P.secs / P.timed : 0) +
        '</td><td class="n">' + (P.timed ? Math.round(P.sc / P.timed) + '%' : '—') + '</td><td class="n">' + n(P.land) + '</td><td class="n">' + n(P.adLand) + '</td><td class="n">' + n(P.leads) + '</td></tr>';
    }), 'No page views in this period yet.');

    /* each visitor */
    $('who').innerHTML = table(['Last seen', 'Came from', 'Device', '#Visits', '#Pages', '#Time on site', 'Leads'], j.recent.map(function (r, i) {
      var key = r.first + ':' + i, open = OPEN[key];
      var from = r.src === 'ads' ? '<span class="pill ad">Google Ads</span> ' + esc(r.kw || '') : esc(srcName(r.src));
      var leads = r.leads.length ? r.leads.map(function (l) { return '<span class="pill lead">' + esc((KIND[l[0]] || kindName(l[0])).replace(/^(Opened a |Tapped the |Sent (a|the) )/, '')) + '</span>'; }).join('') : '';
      var row = '<tr class="click' + (open ? ' open' : '') + '" data-k="' + esc(key) + '"><td>' + when(r.last) + '</td><td>' + from + '</td><td>' + (DEV[r.dev] || '') + '</td><td class="n">' + n(r.visits) + '</td><td class="n">' + n(r.pages.length) + '</td><td class="n">' + dur(r.secs) + '</td><td>' + leads + '</td></tr>';
      if (!open) return row;
      var ev = r.pages.map(function (p) { return { t: p[1], h: '<span class="path">' + esc(p[0]) + '</span> &middot; ' + dur(p[2]) + (p[3] ? ' &middot; scrolled ' + p[3] + '%' : '') }; })
        .concat(r.leads.map(function (l) { return { t: l[2], h: '<b style="color:#2F7A4F">' + esc(kindName(l[0])) + '</b> on <span class="path">' + esc(l[1]) + '</span>' }; }))
        .sort(function (a, b) { return a.t - b.t; });
      return row + '<tr class="open"><td colspan="7"><div class="detail">First seen ' + when(r.first) + ev.map(function (e) { return '<div>' + when(e.t) + ' &middot; ' + e.h + '</div>'; }).join('') + '</div></td></tr>';
    }), 'No visitors in this period yet.');
    Array.prototype.forEach.call(document.querySelectorAll('tr.click'), function (tr) {
      tr.addEventListener('click', function () { var k = tr.getAttribute('data-k'); OPEN[k] = !OPEN[k]; draw(); });
    });
  }

  /* weekly ad spend: typed in from Google Ads, saved when the box is left */
  function addWeekHtml() {
    return '<p class="sub" style="margin-top:10px">Spend for a week with no visits yet: <input class="spend" id="nw-date" type="date" style="width:150px"> <input class="spend" id="nw-amt" inputmode="decimal" placeholder="$0.00"> <button class="b" id="nw-save" type="button">Save</button></p>';
  }
  function monday(d) { var x = new Date(d + 'T00:00:00Z'), w = (x.getUTCDay() + 6) % 7; x.setUTCDate(x.getUTCDate() - w); return x.toISOString().slice(0, 10); }
  function saveSpend(week, v, inp) {
    v = String(v || '').replace(/[$,\s]/g, '');
    if (v !== '' && isNaN(Number(v))) { if (inp) inp.style.borderColor = '#B3261E'; return; }
    api({ action: 'spend', pass: pass(), week: week, amount: v }).then(function (j) {
      if (j.error === 'signin') return signedOut();
      if (j.ok) { if (j.pass) setPass(j.pass); load(); }
    });
  }
  function bindSpend() {
    Array.prototype.forEach.call(document.querySelectorAll('input.spend[data-w]'), function (inp) {
      var start = inp.value;
      inp.addEventListener('change', function () { if (inp.value !== start) saveSpend(inp.getAttribute('data-w'), inp.value, inp); });
    });
    var sv = $('nw-save'); if (sv) sv.addEventListener('click', function () { var d = $('nw-date').value; if (!d) return; saveSpend(monday(d), $('nw-amt').value, $('nw-amt')); });
  }

  if (pass()) open();
})();
