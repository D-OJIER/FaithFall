import { Hono } from 'hono';
import type { UiResponse } from '@devvit/web/shared';
import { context, redis } from '@devvit/web/server';
import { initWorld } from '../core/leap';
import { K, wipeAll } from '../core/store';

export const forms = new Hono();

forms.post('/reset-confirm', async (c) => {
  const { confirm } = await c.req.json<{ confirm?: string }>();
  if (confirm?.trim() !== 'RESET') return c.json<UiResponse>({ showToast: 'Reset cancelled.' });
  // A full cleanup (fresh randomness, no stale leap or season data); players start over from the Starry Draw.
  await wipeAll(context.userId ? [context.userId] : []);
  await initWorld(true);
  return c.json<UiResponse>({ showToast: 'A new world has been made, with 2,000 years of history.' });
});

forms.post('/ai-settings', async (c) => {
  const { key, models } = await c.req.json<{ key?: string; models?: string }>();
  const k = (key ?? '').trim();
  if (k.toUpperCase() === 'OFF') {
    await redis.del(K.aiKey);
  } else if (k) {
    if (!/^sk-or-[A-Za-z0-9_-]{10,}$/.test(k)) return c.json<UiResponse>({ showToast: 'That does not look like an OpenRouter key (sk-or-…). Nothing was saved.' });
    await redis.set(K.aiKey, k);
  }
  const ids = (models ?? '').split(',').map((m) => m.trim()).filter(Boolean);
  const paid = ids.filter((m) => !/:free$/.test(m));
  if (paid.length) return c.json<UiResponse>({ showToast: `Only :free models are allowed. Not saved: ${paid.join(', ')}` });
  if (ids.length) await redis.set(K.aiModels, ids.join(','));
  else await redis.del(K.aiModels);
  await redis.del(K.aiModelsCache);
  const on = !!(await redis.get(K.aiKey));
  return c.json<UiResponse>({ showToast: on ? `AI on: ${ids.length ? `${ids.length} chosen free model(s)` : 'free models found automatically'}.` : 'AI off: rule-based fallbacks will be used.' });
});

forms.post('/wipe-confirm', async (c) => {
  const { confirm } = await c.req.json<{ confirm?: string }>();
  if (confirm?.trim() !== 'WIPE') return c.json<UiResponse>({ showToast: 'Wipe cancelled.' });
  const r = await wipeAll(context.userId ? [context.userId] : []);
  const w = await initWorld(true);
  return c.json<UiResponse>({ showToast: `Wiped ${r.users} players and ${r.leaps} leaps. A fresh world waits in Year ${w.year}. Create a new game post.` });
});
