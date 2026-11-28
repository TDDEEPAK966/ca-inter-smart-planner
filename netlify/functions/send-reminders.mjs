// Scheduled function: runs every minute and pushes any reminders that are due.
import { runReminders } from './lib/reminder-core.mjs';

export default async () => {
  const stats = await runReminders();
  console.log(JSON.stringify(stats));
  if (stats.errors.length) console.error('Reminder errors:', stats.errors.join(' | '));
};

export const config = { schedule: '* * * * *' };
