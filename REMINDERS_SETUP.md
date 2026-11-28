# Reminder setup (Netlify sender)

Reminders are now sent by a Netlify scheduled function that runs **every minute**
(the old GitHub Actions job ran every 5 minutes and could be delayed past its 8-minute delivery window).

## 1. Put the files in your project (keep these paths)
```
index.html
netlify.toml                       (merge the [functions] block if you already have one)
fcm/messaging-sw.js                (replaces the old messaging-sw.js)
netlify/functions/package.json
netlify/functions/send-reminders.mjs
netlify/functions/send-reminders-http.mjs
netlify/functions/lib/reminder-core.mjs
netlify/functions/lib/reminder-logic.mjs
```
You can delete `.github/workflows/send-ca-planner-reminders.yml` and `scripts/reminders/`.
(If you leave them, nothing is sent twice — each reminder is claimed before it is sent — but they are no longer needed.)

## 2. Firebase service account → Netlify variables
1. Firebase console → Project settings → Service accounts → **Generate new private key**. A JSON file downloads.
2. Netlify → Site configuration → Environment variables → add:
   - `FIREBASE_CLIENT_EMAIL` = the `client_email` value
   - `FIREBASE_PRIVATE_KEY` = the `private_key` value (the whole text from `-----BEGIN PRIVATE KEY-----` to `-----END PRIVATE KEY-----`)
   - Scope: **Functions** (and Runtime)
3. Never put this key in index.html or commit it to GitHub.

## 3. Deploy and check
- Deploy the site. Netlify → **Logs → Functions → send-reminders** should show a run every minute with a line like
  `{"users":1,"due":0,"sent":0,"errors":[]}`.
- If your plan does not run the schedule every minute, use the fallback: add a variable `CRON_SECRET` (any long random text) and have a free
  external cron service (e.g. cron-job.org) open
  `https://YOUR-SITE/.netlify/functions/send-reminders-http?key=YOUR_CRON_SECRET` every minute.

## 4. Turn on reminders on each phone
1. Open the planner (https), sign in with Google, tap **⚙ Reminder settings → Turn reminders on** and allow notifications.
2. Tap **Send test notification**, then **close the planner**. A notification should arrive within about a minute.
3. On Android also check: Chrome → Site settings → Notifications → allowed, and no battery restriction on Chrome.

## What is sent
- Lecture start (lecture slot time), personal study slots (once / weekly / monthly), and a daily **backlog** reminder
  (default 8:00 PM, changeable in Reminder settings) listing pending lectures and how far behind the oldest is.
- Reminders arrive up to 15 minutes late at most if the sender was briefly unavailable; after that they are skipped.
