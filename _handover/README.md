# onlinefdr.com.au: how it fits together

Last updated 6 December 2026. This note replaces the old master handover workbook
(last version: onlinefdr-master-handover-20261006.xlsx, now retired).
The website code in this repository is the record of what's live; this note explains how
the moving parts connect, so anyone fixing something later knows where to look.

This folder is not served on the website (netlify.toml returns 404 for /_handover/).
The repository itself is public, so nothing secret goes in here.

---

## 1. Deploys

- Every push to `main` on GitHub (onlinefdr/onlinefdr) deploys to Netlify straight away.
- Kevin's Netlify plan has a limited number of deploys, so batch changes into one push.
- A commit message containing `[skip ci]` is saved to GitHub without deploying.
- Secrets live in Netlify > Project configuration > Environment variables, never in this repo:
  `DASHBOARD_PASSWORD`, `ADMIN_EMAIL`, `GMAIL_USER`, `GMAIL_APP_PASSWORD`, `DESTINATION_EMAIL`,
  `GITHUB_STATS_TOKEN`.

## 2. Visit tracking and the dashboard (since 2 Dec 2026)

- Google Analytics was removed. Every page loads `/t.js`, our own visit counter.
- Visits go to `netlify/functions/stats.mjs`, stored in Netlify Blobs (store `stats`).
- Dashboard: onlinefdr.com.au/dashboard. Sign-in is the same as GetCoPlan and The Last Step:
  the password `DASHBOARD_PASSWORD`, then a 6-digit code emailed to `ADMIN_EMAIL`.
  The sign-in lasts 365 days.
- The browser Kevin signs in on is never counted as a visitor.
- Red banners on the dashboard: form emails failing (section 3), SMS reminders failing or stopped (section 5).

## 3. Forms

- All Netlify forms are emailed by `netlify/functions/submission-created.js` (Gmail SMTP,
  `GMAIL_USER` + `GMAIL_APP_PASSWORD`).
- If sending fails, the dashboard shows a red banner. The usual cause is the Gmail app password
  being missing or wrong. Netlify's own form notification is the backup alert.

## 4. Google Ads (set up 2 Dec 2026, starts January 2027)

- Kevin manages the account himself; the agency's access was removed.
- One campaign: people searching for *online* family dispute resolution. Manual CPC (never
  "Maximise clicks"), phrase match, $20/day, ages 25 to 54 plus Unknown.
- Ads go to onlinefdr.com.au/start. The final URL suffix adds the keyword and match type,
  which the dashboard reports.

## 5. SMS reminders for free discovery calls (live since 6 Dec 2026)

### What happens
Anyone who books a "FREE 30 Min. Discovery Call" gets up to four texts from 0452 010 800:
1. Confirmation when they book.
2. 24 hours before (only if they booked more than about a day ahead).
3. 1 hour before.
4. "Starting now", with "call instead 0452010800" if the Meet link gives trouble.

Texts 1 to 3 include the Google Meet link and a Reschedule link (onlinefdr.com.au/c/CODE).
Text 4 has the Meet link only. Each text is 2 SMS segments (10c).

### The pieces
| Piece | Where | What it does |
|---|---|---|
| Booking page | Google Calendar, hello@onlinefdr.com.au, "FREE 30 Min. Discovery Call" | Bookable 6 hours to 3 days ahead. Required question: "Which state or territory do you live in? (VIC, NSW, QLD, WA, SA, TAS, NT or ACT)" |
| Script | script.google.com, hello@onlinefdr.com.au, project "Discovery call SMS reminders" | Runs every minute. Reads bookings, sends texts, cancels bookings people asked to reschedule. Source copy: `_handover/sms-reminders-Code.gs` |
| Texts | Crazytel, Email-to-SMS | The script emails `04XXXXXXXX@2.crazysms.com.au` with the text as the email subject. Crazytel sends it from 0452 010 800. hello@onlinefdr.com.au is the authorised sender |
| Reschedule page | `netlify/functions/c.mjs` (onlinefdr.com.au/c/CODE) | Shows the booking. "Cancel and pick a new time" leaves a request; the script cancels the booking within a minute (Google emails the person) and the page sends them to the booking page |
| Go-between | `netlify/functions/sms.mjs` | The script calls it every minute: gets reschedule requests, saves the upcoming bookings and their codes, reports texts sent and failed. Stored in Netlify Blobs, store `sms` |

### Things that look odd but are deliberate
- **Times are in the person's own state.** The script reads their answer to the state question
  (the line after the question in the calendar event). If it can't read it, the text says
  "Melbourne time", which is still correct.
- **Crazytel's older subject-line address (`@2.crazysms.com.au`) is used on purpose.** The newer
  `gateway+…@sms.crazytel.com.au` address breaks long lines mid-sentence, and its `+subject`
  option stamps "[04…+subject]" on the front of every text.
- **The reschedule page lives on the website, not on Google.** Google's own web pages for
  scripts fail for anyone signed into more than one Google account (common on phones), and the
  page turned away outside visitors in testing (6 Dec 2026).
- **The shared key.** The script made its own key on first run (script property `smsKey`) and
  registered it with `sms.mjs`, which stores it in Blobs `sms` / `key`. To reset it, delete both
  and the script registers a new one on its next run.
- **Bookings made before the script was switched on** get reminders but no "you're booked" text.

### If something goes wrong
- **Texts failing:** Kevin gets an email (at most every 6 hours) and the dashboard turns red.
  Check the Crazytel balance and Email-to-SMS settings. If Crazytel ever retires the
  `@2.crazysms.com.au` address, change `sendRaw` in the script.
- **Script stopped** (dashboard says it hasn't checked in for 30 minutes): open the script
  project and run `install`.
- **To switch the reminders off:** run `uninstall` in the script project.
- **To test without texting clients:** set `TEST_MODE: true` in the script. Every text then goes
  to `TEST_PHONE`, marked [TEST]. `sendTestTexts` sends one of each text to Kevin's phone.
- **Changing the wording:** edit `TEXTS` in the script, and update the copy in this folder.
  Kevin approves every wording change, shown in full.
