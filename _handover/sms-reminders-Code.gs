/**
 * onlinefdr.com.au: SMS reminders for free discovery calls (Kevin, 2 Dec 2026)
 *
 * Runs inside Kevin's Google account (hello@onlinefdr.com.au) every minute.
 * It looks in the calendar for bookings titled "FREE 30 Min. Discovery Call (Name)",
 * reads the mobile number the person typed on the booking form, and sends up to four texts (5c each):
 *   1. a confirmation soon after they book
 *   2. a reminder 24 hours before
 *   3. a reminder 1 hour before
 *   4. "starting now" at the start time
 * Every text carries the Google Meet link, and texts 1-3 a "change" link: onlinefdr.com.au/c/CODE.
 * Every minute this script tells the website which bookings have a code (and when they are), and collects any
 * reschedule requests made there. It cancels those bookings (Google emails them the cancellation) within a minute.
 * The website and this script share a key: the script makes it (property smsKey) and registers it on its first run.
 *
 * HOW TEXTS ARE SENT: Crazytel Email-to-SMS. The script emails 04XXXXXXXX@2.crazysms.com.au with the text as the subject
 * from this Google account, and Crazytel sends the email's text as an SMS from 0452 010 800
 * (set on Crazytel's Email-to-SMS page, which also authorises this email address).
 *
 * SAFE BY DESIGN
 * - Reads the calendar fresh every run, so a cancelled call gets nothing further and a moved call
 *   gets its reminders at the new time.
 * - Each text is sent once (remembered in this script's properties).
 * - TEST_MODE sends every text to Kevin's own phone instead, marked [TEST], until he switches it off.
 * - Bookings made before the script was switched on get reminders, but no "you're booked" text.
 * - If sending fails, Kevin gets an email straight away, and the dashboard shows it.
 */

var CONFIG = {
  TEST_MODE: false,                        // true = every text goes to TEST_PHONE only. Switch to false to go live.
  TEST_PHONE: '0452010800',                // Kevin's own mobile, for testing
  TITLE_START: 'FREE 30 Min. Discovery Call',
  TIME_ZONE: 'Australia/Melbourne',       // used when the person's state can't be read
  TIME_LABEL: 'Melbourne time',
  STATE_QUESTION: 'Which state or territory do you live in?',
  BOOK_URL: 'https://calendar.google.com/calendar/appointments/schedules/AcZssZ3yP7iK21uRutgQ7XYKB1hkP5p2BBpFSZIAbBlF7K2NB_ttdHyc_hYZimJ6CFXo78tEUjws867Y',
  CHANGE_BASE: 'onlinefdr.com.au/c/',     // reschedule page on the website (netlify/functions/c.mjs)
  ALERT_EMAIL: 'hello@onlinefdr.com.au',   // where failure alerts go
  MAX_PER_RUN: 30,                         // safety cap
  SYNC_URL: 'https://onlinefdr.com.au/.netlify/functions/sms'      // reschedule links and dashboard counts
};

/* ---------------- the four texts (over 160 characters goes as 2 SMS, still one message on their phone) ---------------- */
var TEXTS = {
  confirm: function (b) {
    return 'Hi ' + b.first + ', your free discovery call with onlinefdr.com.au is booked for ' + b.day + ' at ' + b.time +
      ' ' + b.label + '. Join: ' + b.meet + ' Reschedule: ' + b.change;
  },
  day: function (b) {
    return 'Hi ' + b.first + ', reminder: your free discovery call with onlinefdr.com.au is ' + b.when + ' at ' + b.time +
      ' ' + b.label + '. Join: ' + b.meet + ' Reschedule: ' + b.change;
  },
  hour: function (b) {
    return 'Hi ' + b.first + ', your free discovery call with onlinefdr.com.au starts in 1 hour, at ' + b.time +
      ' ' + b.label + '. Join: ' + b.meet + ' Reschedule: ' + b.change;
  },
  now: function (b) {
    return 'Hi ' + b.first + ', your free discovery call with onlinefdr.com.au is starting now. Join: ' + b.meet +
      '. If for any reason you have trouble joining the meeting link, call instead. 0452010800';
  }
};

/* ---------------- run every minute ---------------- */
function runReminders() {
  var props = PropertiesService.getScriptProperties();
  var now = new Date();
  var installedAt = Number(props.getProperty('installedAt') || 0);
  if (!installedAt) { installedAt = now.getTime(); props.setProperty('installedAt', String(installedAt)); }

  // 1. reschedule requests made on the website: cancel those bookings first, so they get no more texts
  var done = [], pend = sync({ op: 'pending' });
  ((pend && pend.cancel) || []).forEach(function (code) {
    var raw = props.getProperty('c|' + code);
    if (raw) {
      try { Calendar.Events.remove('primary', JSON.parse(raw).id, { sendUpdates: 'all' }); log('cancelled', 'reschedule', { first: code, phone: '----' }); }
      catch (e) { if (!/not found|deleted/i.test(String(e))) return; }   // try again next minute
    }
    done.push(code);
  });

  // 2. work out what's due
  var events = CalendarApp.getDefaultCalendar().getEvents(now, new Date(now.getTime() + 60 * 864e5));
  var sent = 0, failures = [], jobs = [], live = [];
  for (var i = 0; i < events.length; i++) {
    var ev = events[i];
    if (String(ev.getTitle()).indexOf(CONFIG.TITLE_START) !== 0) continue;
    var b = readBooking(ev);
    if (!b) continue;
    var code = changeCode(props, ev);
    b.meet = meetLink(ev);
    b.change = CONFIG.CHANGE_BASE + code;
    var start = ev.getStartTime().getTime(), mins = (start - now.getTime()) / 60000;
    var key = ev.getId() + '|' + start;   // a moved booking gets fresh reminders
    var booked = ev.getDateCreated().getTime();
    if (mins > 0) live.push({ code: code, when: b.full, end: ev.getEndTime().getTime() });

    // confirmation: only for bookings made after the script was switched on, and not if the call is under an hour away
    if (booked >= installedAt && mins > 60) jobs.push([b, 'confirm', key]);
    // 24 hours before: only if they booked more than about a day ahead (otherwise the confirmation covers it)
    if (mins <= 24 * 60 && mins > 60 && start - booked > 25 * 3600e3) jobs.push([b, 'day', key]);
    // 1 hour before
    if (mins <= 60 && mins > 1) jobs.push([b, 'hour', key]);
    // starting now: from 1 minute before until 10 minutes after the start (in case a run is late)
    if (mins <= 1 && mins > -10) jobs.push([b, 'now', key]);
  }

  // 3. tell the website which bookings can be rescheduled (before any text with a link goes out)
  sync({ op: 'sync', bookings: live, done: done });

  // 4. send
  for (var n = 0; n < jobs.length && sent < CONFIG.MAX_PER_RUN; n++) {
    var jb = jobs[n], k = 's|' + jb[1] + '|' + jb[2];
    if (props.getProperty(k)) continue;
    var r = sendSms(jb[0], jb[1]);
    if (r.ok) { props.setProperty(k, String(now.getTime())); sent++; log('sent', jb[1], jb[0]); }
    else { failures.push(jb[1] + ' for ' + jb[0].first + ': ' + r.err); log('FAILED', jb[1], jb[0], r.err); }
  }
  if (failures.length) alertKevin(failures);
  report(sent, failures);
  tidy(props, now);
}

/* name, mobile, day and time from the booking */
function readBooking(ev) {
  var m = /\(([^)]+)\)\s*$/.exec(ev.getTitle());
  var name = m ? m[1].trim() : '';
  var first = (name.split(/[\s-]+/)[0] || '').replace(/[^A-Za-z']/g, '').slice(0, 12) || 'there';
  var phone = findMobile(ev.getDescription() || '');
  if (!phone) return null;   // no Australian mobile given: nothing to send
  var st = findState(ev.getDescription() || ''), tz = st ? st.tz : CONFIG.TIME_ZONE;
  var s = ev.getStartTime(), today = Utilities.formatDate(new Date(), tz, 'yyyyMMdd'),
      tomorrow = Utilities.formatDate(new Date(Date.now() + 864e5), tz, 'yyyyMMdd'), callDay = Utilities.formatDate(s, tz, 'yyyyMMdd');
  return {
    when: callDay === today ? 'today' : callDay === tomorrow ? 'tomorrow' : 'on ' + Utilities.formatDate(s, tz, 'EEE d MMM'),
    first: first,
    phone: phone,
    label: st ? st.abbr + ' time' : CONFIG.TIME_LABEL,
    day: Utilities.formatDate(s, tz, 'EEE d MMM'),
    full: Utilities.formatDate(s, tz, 'EEEE d MMMM') + ' at ' + Utilities.formatDate(s, tz, 'h:mma').toLowerCase() + ' ' + (st ? st.abbr + ' time' : CONFIG.TIME_LABEL),
    time: Utilities.formatDate(s, tz, 'h:mma').toLowerCase()
  };
}

/* the person's state, from their answer to the booking form question, so times are in their own time zone */
var STATES = [
  { abbr: 'WA',  tz: 'Australia/Perth',     re: /\b(wa|w\.a\.?|western\s+australia|perth)\b/i },
  { abbr: 'NT',  tz: 'Australia/Darwin',    re: /\b(nt|n\.t\.?|northern\s+territory|darwin|alice\s+springs)\b/i },
  { abbr: 'SA',  tz: 'Australia/Adelaide',  re: /\b(sa|s\.a\.?|south\s+australia|adelaide)\b/i },
  { abbr: 'QLD', tz: 'Australia/Brisbane',  re: /\b(qld|queensland|brisbane|gold\s+coast|sunshine\s+coast|townsville|cairns)\b/i },
  { abbr: 'NSW', tz: 'Australia/Sydney',    re: /\b(nsw|n\.s\.w\.?|new\s+south\s+wales|sydney|newcastle|wollongong)\b/i },
  { abbr: 'ACT', tz: 'Australia/Sydney',    re: /\b(act|a\.c\.t\.?|australian\s+capital\s+territory|canberra)\b/i },
  { abbr: 'TAS', tz: 'Australia/Hobart',    re: /\b(tas|tassie|tasmania|hobart|launceston)\b/i },
  { abbr: 'VIC', tz: 'Australia/Melbourne', re: /\b(vic|victoria|melbourne|geelong|ballarat|bendigo)\b/i }
];
function findState(text) {
  var t = String(text), i = t.indexOf(CONFIG.STATE_QUESTION);
  if (i < 0) return null;
  var nl = t.indexOf('\n', i);                       // the answer starts on the line after the question,
  var answer = nl < 0 ? '' : t.slice(nl + 1, nl + 81).split(/\n\s*\n/)[0];   // so the hint in the question is never read
  for (var k = 0; k < STATES.length; k++) if (STATES[k].re.test(answer)) return STATES[k];
  return null;   // unreadable or not answered: Melbourne time, labelled as such
}

/* the Google Meet link of the booking, without https:// */
function meetLink(ev) {
  try {
    var link = Calendar.Events.get('primary', ev.getId().split('@')[0]).hangoutLink;
    if (link) return link.replace(/^https?:\/\//, '');
  } catch (e) {}
  var m = /meet\.google\.com\/[a-z\-]+/.exec(ev.getDescription() || '');
  return m ? m[0] : 'see your invite email';
}

/* each booking's short change code, made once and kept until 2 days after the call */
function changeCode(props, ev) {
  var id = ev.getId().split('@')[0], code = props.getProperty('e|' + id);
  if (code) return code;
  var abc = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  do { code = ''; for (var i = 0; i < 6; i++) code += abc.charAt(Math.floor(Math.random() * abc.length)); }
  while (props.getProperty('c|' + code));
  props.setProperty('c|' + code, JSON.stringify({ id: id, end: ev.getEndTime().getTime() }));
  props.setProperty('e|' + id, code);
  return code;
}

/* talks to the website (onlinefdr.com.au/.netlify/functions/sms). Returns null if it can't. */
function sync(body) {
  var props = PropertiesService.getScriptProperties(), key = props.getProperty('smsKey');
  if (!key) {   // first run: make a key and register it with the website
    key = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
    var reg = UrlFetchApp.fetch(CONFIG.SYNC_URL, { method: 'post', contentType: 'application/json', payload: JSON.stringify({ op: 'register', key: key }), muteHttpExceptions: true });
    if (reg.getResponseCode() !== 200) { console.log('register failed: ' + reg.getResponseCode()); return null; }
    props.setProperty('smsKey', key);
  }
  body.key = key;
  try {
    var r = UrlFetchApp.fetch(CONFIG.SYNC_URL, { method: 'post', contentType: 'application/json', payload: JSON.stringify(body), muteHttpExceptions: true });
    if (r.getResponseCode() !== 200) { console.log('sync ' + body.op + ' failed: ' + r.getResponseCode()); return null; }
    return JSON.parse(r.getContentText());
  } catch (e) { console.log('sync ' + body.op + ' failed: ' + e); return null; }
}

/* the first Australian mobile number in the booking details, as 04XXXXXXXX */
function findMobile(text) {
  var cands = String(text).match(/(\+?61|0)[\s\-()]*4(?:[\s\-()]*\d){8}/g) || [];
  for (var i = 0; i < cands.length; i++) {
    var d = cands[i].replace(/[^\d]/g, '');
    if (d.indexOf('61') === 0) d = '0' + d.slice(2);
    if (/^04\d{8}$/.test(d)) return d;
  }
  return null;
}

function sendSms(b, kind) {
  var text = TEXTS[kind](b);
  var to = b.phone;
  if (CONFIG.TEST_MODE) { text = '[TEST for ' + b.phone.slice(0, 4) + '...' + b.phone.slice(-3) + '] ' + text; to = CONFIG.TEST_PHONE; }
  try {
    sendRaw(to, text);
    return { ok: true };
  } catch (e) {
    return { ok: false, err: String(e && e.message || e).slice(0, 200) };
  }
}

/* sends one text through Crazytel's subject-line gateway (04XXXXXXXX@2.crazysms.com.au).
   The subject line is sent exactly as written; the body gateway breaks long lines. */
function sendRaw(to, text) {
  GmailApp.sendEmail(to + '@2.crazysms.com.au', text, ' ');
}

function alertKevin(failures) {
  var props = PropertiesService.getScriptProperties(), last = Number(props.getProperty('lastAlert') || 0);
  if (Date.now() - last < 6 * 3600e3) return;   // at most one alert email every 6 hours
  props.setProperty('lastAlert', String(Date.now()));
  try {
    GmailApp.sendEmail(CONFIG.ALERT_EMAIL, 'SMS reminders: ' + failures.length + ' text(s) could not be sent',
      'These discovery call texts were not sent:\n\n' + failures.join('\n') +
      '\n\nThe script will try again in a minute. If this keeps happening, check Crazytel Email-to-SMS settings.');
  } catch (e) {}
}

/* tells the onlinefdr dashboard how many texts went out or failed (counts only, no names or numbers) */
function report(sent, failures) {
  if (sent || failures.length) sync({ op: 'report', sent: sent, failed: failures.length, err: failures[0] || '' });
}

function log(status, kind, b, err) {
  console.log(status + ' ' + kind + ' ' + b.first + ' ' + b.phone.slice(0, 4) + '...' + b.phone.slice(-3) + (err ? ' ' + err : ''));
}

/* forget sent-markers for calls more than 2 days in the past */
function tidy(props, now) {
  var all = props.getProperties();
  Object.keys(all).forEach(function (k) {
    var m = /^s\|\w+\|.*\|(\d+)$/.exec(k);
    if (m && Number(m[1]) < now.getTime() - 2 * 864e5) props.deleteProperty(k);
    if (k.indexOf('c|') === 0) {
      var c = JSON.parse(all[k]);
      if (c.end < now.getTime() - 2 * 864e5) { props.deleteProperty(k); props.deleteProperty('e|' + c.id); }
    }
  });
}

/* ---------------- one-off helpers Kevin (or Claude) runs from the editor ---------------- */

/* switch on: runs every minute from now */
function install() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'runReminders') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('runReminders').timeBased().everyMinutes(1).create();
  PropertiesService.getScriptProperties().setProperty('installedAt', String(Date.now()));
  runReminders();
}

/* switch off */
function uninstall() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'runReminders') ScriptApp.deleteTrigger(t); });
}

/* sends one test text of each kind to Kevin's own phone, whatever TEST_MODE says */
function sendTestTexts() {
  var s = new Date(Date.now() + 2 * 864e5);
  var b = { first: 'Kevin', when: 'tomorrow', label: 'VIC time', meet: 'meet.google.com/abc-defg-hij', change: CONFIG.CHANGE_BASE + 'TEST12', phone: CONFIG.TEST_PHONE, day: Utilities.formatDate(s, CONFIG.TIME_ZONE, 'EEE d MMM'), time: Utilities.formatDate(s, CONFIG.TIME_ZONE, 'h:mma').toLowerCase() };
  ['confirm', 'day', 'hour', 'now'].forEach(function (k) {
    sendRaw(CONFIG.TEST_PHONE, TEXTS[k](b));
  });
}
