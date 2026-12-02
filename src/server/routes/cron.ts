import { Hono } from 'hono';
import { runDailyLeap } from '../core/leap';
import { purgeDeletedUsers } from '../core/game';

export const cron = new Hono();

// One-off retry scheduled by a failed leap (see runDailyLeap).
cron.post('/leap-retry', async (c) => {
  try {
    // Only retry the leap it was scheduled for; if that leap already happened, do nothing.
    const body = await c.req.json<{ data?: { leap?: number } }>().catch(() => ({ data: undefined }));
    const leap = typeof body.data?.leap === 'number' ? body.data.leap : undefined;
    if (leap === undefined) return c.json({});
    const r = await runDailyLeap({ post: true, leap });
    console.log(r ? `leap retry ${r.world.leap}: ${r.years} years` : 'leap retry skipped');
  } catch (e) {
    console.error('leap retry failed', e);
  }
  return c.json({});
});

// Scheduled once a day at 14:00 UTC (devvit.json). Safe to retry: the leap is locked per number.
cron.post('/daily-leap', async (c) => {
  try {
    const r = await runDailyLeap({ post: true });
    console.log(r ? `leap ${r.world.leap}: ${r.years} years` : 'leap skipped');
  } catch (e) {
    console.error('daily leap failed', e);
  }
  try {
    const n = await purgeDeletedUsers();
    if (n) console.log(`purged data of ${n} deleted accounts`);
  } catch (e) {
    console.error('purge failed', e);
  }
  return c.json({});
});
