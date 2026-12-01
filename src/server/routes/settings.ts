import { Hono } from 'hono';
import type { SettingsValidationRequest, SettingsValidationResponse } from '@devvit/web/shared';

// Validation for `npx devvit settings set ...` (Reddit asks the app before saving a value).
export const settingsRoutes = new Hono();

settingsRoutes.post('/validate-ai-key', async (c) => {
  const { value } = await c.req.json<SettingsValidationRequest<string>>();
  const key = (value ?? '').trim();
  if (!key) return c.json<SettingsValidationResponse>({ success: true }); // empty = AI switched off
  if (!/^sk-or-[A-Za-z0-9_-]{10,}$/.test(key)) {
    return c.json<SettingsValidationResponse>({ success: false, error: 'That does not look like an OpenRouter key (it should start with sk-or-).' });
  }
  return c.json<SettingsValidationResponse>({ success: true });
});

settingsRoutes.post('/validate-ai-models', async (c) => {
  const { value } = await c.req.json<SettingsValidationRequest<string>>();
  const ids = (value ?? '').split(',').map((m) => m.trim()).filter(Boolean);
  const paid = ids.filter((m) => !/:free$/.test(m));
  if (paid.length) {
    return c.json<SettingsValidationResponse>({ success: false, error: `Only free models are allowed (ids ending in :free). Not allowed: ${paid.join(', ')}` });
  }
  return c.json<SettingsValidationResponse>({ success: true });
});
