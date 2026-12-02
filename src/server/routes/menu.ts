import { Hono } from 'hono';
import type { UiResponse } from '@devvit/web/shared';
import { context, redis } from '@devvit/web/server';
import { beginSeason, initWorld, publishChronicle, runDailyLeap } from '../core/leap';
import { K, loadWorld } from '../core/store';
import { loadChronicle } from '../core/view';

export const menu = new Hono();

menu.post('/post-create', async (c) => {
  try {
    const w = await initWorld();
    const chron = await loadChronicle(w, null);
    const post = chron ? await publishChronicle(w, chron) : null;
    if (!post) return c.json<UiResponse>({ showToast: 'Failed to create the post' }, 400);
    return c.json<UiResponse>({ navigateTo: `https://reddit.com/r/${context.subredditName}/comments/${post.id}` });
  } catch (error) {
    console.error(`Error creating post: ${error}`);
    return c.json<UiResponse>({ showToast: 'Failed to create post' }, 400);
  }
});

menu.post('/leap-now', async (c) => {
  try {
    const r = await runDailyLeap({ post: true });
    return c.json<UiResponse>({ showToast: r ? `History leapt ${r.years} years (${r.leapName}).` : 'A leap is already running.' });
  } catch (e) {
    console.error('leap failed', e);
    return c.json<UiResponse>({ showToast: 'The leap failed. Check the logs.' });
  }
});

menu.post('/start-season', async (c) => {
  try {
    return c.json<UiResponse>({ showToast: await beginSeason() });
  } catch (e) {
    console.error(e);
    return c.json<UiResponse>({ showToast: 'Could not start a season.' });
  }
});

menu.post('/reset-world', async (c) => {
  const w = await loadWorld();
  return c.json<UiResponse>({
    showForm: {
      name: 'resetForm',
      form: {
        title: 'Reset the Faithfall world',
        description: `This erases the world (now Year ${w?.year ?? 0}) and seeds 2,000 new years of history. Players keep their accounts but must ascend again.`,
        acceptLabel: 'Reset',
        fields: [{ name: 'confirm', label: 'Type RESET to confirm', type: 'string', required: true }],
      },
    },
  });
});

menu.post('/ai-settings', async (c) => {
  const [key, models] = await Promise.all([redis.get(K.aiKey), redis.get(K.aiModels)]);
  return c.json<UiResponse>({
    showForm: {
      name: 'aiForm',
      form: {
        title: 'Faithfall AI (OpenRouter, free models only)',
        description: `AI is used only at time-skips and the tutorial's first decree. Status: ${key ? 'a key is set' : 'no key (rule-based fallbacks are used)'}.`,
        acceptLabel: 'Save',
        fields: [
          { name: 'key', label: 'OpenRouter API key', type: 'string', helpText: 'Starts with sk-or-. Leave empty to keep the current key; type OFF to remove it. Only moderators see this form, and the saved key is never shown again.' },
          { name: 'models', label: 'Free models (optional)', type: 'string', defaultValue: models ?? '', helpText: 'Comma-separated ids ending in :free, best first. Empty = discover the current free models automatically.' },
        ],
      },
    },
  });
});

menu.post('/wipe', async (c) => c.json<UiResponse>({
  showForm: {
    name: 'wipeForm',
    form: {
      title: 'Wipe ALL Faithfall data (testing)',
      description: 'Deletes every player, tutorial, champion, Book, Chronicle, decree and score, then seeds a fresh world. The AI key is kept. Old Chronicle posts stay on Reddit but show stale data. This cannot be undone.',
      acceptLabel: 'Wipe everything',
      fields: [{ name: 'confirm', label: 'Type WIPE to confirm', type: 'string', required: true }],
    },
  },
}));
