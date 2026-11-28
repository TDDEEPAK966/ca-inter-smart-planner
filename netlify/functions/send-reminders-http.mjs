// Optional fallback: call https://YOUR-SITE/.netlify/functions/send-reminders-http?key=CRON_SECRET
// from a free external cron service (for example cron-job.org) every minute.
import { runReminders } from './lib/reminder-core.mjs';

export default async (req) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || new URL(req.url).searchParams.get('key') !== secret) return new Response('Unauthorized', { status: 401 });
  const stats = await runReminders();
  return new Response(JSON.stringify(stats), { headers: { 'content-type': 'application/json' } });
};
