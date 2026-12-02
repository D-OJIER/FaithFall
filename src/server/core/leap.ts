// The daily leap job and world creation (including the 2,000-year seeded history).
import { reddit, redis, scheduler } from '@devvit/web/server';
import { EVIL_ONES, LEAPS } from '../../shared/sim/data';
import { headlines, personalLine } from '../../shared/sim/chronicle';
import { makeCtx, runLeap } from '../../shared/sim/engine';
import { generateWorld } from '../../shared/sim/map';
import { omenText, startSeason } from '../../shared/sim/season';
import { civStats, scaled } from '../../shared/sim/rules';
import { livingChampion } from '../../shared/sim/champions';
import { narrateChronicle } from './ai';
import { applyDecrees } from './decrees';
import type { DecreeResult } from './decrees';
import { Rng } from '../../shared/sim/rng';
import type { ActionCard, Artifact, LeapResult, WorldEvent, WorldState } from '../../shared/sim/types';
import type { ChronicleView, ChroniclePostData } from '../../shared/api';
import { K, appendLog, appendStory, getSalt, loadWorld, mutateWorld, numMap, pushInbox, saveArtifacts } from './store';

const SEED_LEAPS = 45;

/** Seeded history uses scores below LIVE_BASE; live leaps are ordered after it. */
const LIVE_BASE = 100_000_000;
const writeHistory = async (w: WorldState, events: WorldEvent[], base: number, header: string) => {
  await appendLog(K.annals, [header, ...events.filter((e) => e.weight >= 3).map((e) => e.text)], base);
  const byCiv = new Map<string, string[]>();
  for (const e of events) for (const civ of e.civs) byCiv.set(civ, [...(byCiv.get(civ) ?? []), `Year ${w.year.toLocaleString('en-US')}. ${e.text}`]);
  for (const [civ, lines] of byCiv) await appendLog(K.book(civ), lines, base);
};

/** Create the shared world and run the offline seeded history with Old Ones only. */
export const initWorld = async (force = false): Promise<WorldState> => {
  const existing = await loadWorld();
  if (existing && !force) return existing;
  const salt = await getSalt();
  let w = generateWorld('shared', salt);
  const trust: Record<string, number> = {};
  const rem: Record<string, number> = {};
  for (const id of Object.keys(w.ascendants)) trust[id] = 50;
  const allArts: Artifact[] = [];
  for (const civ of Object.values(w.civs)) await appendLog(K.book(civ.id), [`Year 0. ${civ.name[0]!.toUpperCase()}${civ.name.slice(1)} was founded.`], 0);
  for (let i = 0; i < SEED_LEAPS; i++) {
    const r = runLeap({ world: w, trust, remembrance: rem, actions: [], seed: `seed:${salt}:${i}`, quiet: true });
    for (const [k, v] of Object.entries(r.trustDelta)) trust[k] = (trust[k] ?? 0) + v;
    for (const [k, v] of Object.entries(r.remDelta)) rem[k] = (rem[k] ?? 0) + v;
    allArts.push(...r.newArtifacts);
    w = r.world;
    await writeHistory(w, r.events, w.leap * 1000, `— ${r.title} —`);
  }
  // History before the players arrived is "leap 0" of the live world.
  w.leap = 0;
  w.recentLeaps = [];
  await saveArtifacts(allArts);
  const t: Record<string, string> = {};
  for (const [k, v] of Object.entries(trust)) t[k] = String(Math.round(v));
  await redis.hSet(K.trust, t);
  const rm: Record<string, string> = {};
  for (const [k, v] of Object.entries(rem)) rm[k] = String(Math.round(v));
  if (Object.keys(rm).length) await redis.hSet(K.rem, rm);
  await redis.set(K.world, JSON.stringify(w));
  await appendLog(K.annals, [`— The Age of Ascendants begins in Year ${w.year.toLocaleString('en-US')} —`], LIVE_BASE);
  const first: ChronicleView = {
    leap: 0, year: w.year, years: 0, leapName: 'A Season', title: `Year ${w.year.toLocaleString('en-US')}: The Old Ones Wait`,
    headlines: ['Two thousand years of history lie buried in the ruins.', 'The Old Ones rule the known world.', 'The Dark Continent sleeps in fog to the east.'],
    personal: null, scripture: null, omens: [],
  };
  await redis.set(K.chronicle(0), JSON.stringify(first));
  return w;
};

/** Next 14:00 UTC after `now`. */
export const nextLeapAt = (now = Date.now()) => {
  const d = new Date(now);
  const t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 14, 0, 0);
  return t > now ? t : t + 86_400_000;
};

export const topScripture = async (w: WorldState): Promise<{ text: string; by: string; ascId: string } | null> => {
  const top = await redis.zRange(K.scripture, 0, 0, { by: 'rank', reverse: true });
  const id = top[0]?.member;
  const asc = id ? w.ascendants[id] : undefined;
  if (!asc?.scripture) return null;
  return { text: asc.scripture, by: asc.name, ascId: asc.id };
};

export const runDailyLeap = async (opts: { post: boolean; leap?: number } = { post: true }): Promise<LeapResult | null> => {
  // Close player writes first, so nothing commits between reading the world and the leap's commit.
  const peek = await loadWorld();
  if (!peek) return null;
  if (opts.leap !== undefined && peek.leap >= opts.leap) {
    console.log(`leap ${opts.leap} already done`);
    return null;
  }
  const n = peek.leap + 1;
  // Short lock: if the platform kills this run, the watchdog below can try again.
  const got = await redis.set(K.lock(n), String(Date.now()), { nx: true, expiration: new Date(Date.now() + 15 * 60_000) });
  if (!got) {
    console.log(`leap ${n} already running or done`);
    return null;
  }
  await redis.set(K.leaping, '1', { expiration: new Date(Date.now() + 5 * 60_000) });
  // Watchdog: a retry for this same leap number, which does nothing if the leap succeeds.
  try {
    await scheduler.runJob({ name: 'leap-retry', data: { leap: n }, runAt: new Date(Date.now() + 20 * 60_000) });
  } catch (e) {
    console.warn('could not schedule the leap watchdog', e);
  }
  // Let any player write that started just before the lock finish, then read the world.
  await new Promise((r) => setTimeout(r, 300));
  const beforeRaw = await redis.get(K.world);
  if (!beforeRaw) return null;
  const before = JSON.parse(beforeRaw) as WorldState;
  if (before.leap + 1 !== n) {
    await redis.del(K.leaping);
    return null;
  }
  try {
    const salt = await getSalt();
    const [trust, rem, rawActions, prophecies] = await Promise.all([
      numMap(K.trust), numMap(K.rem), redis.hGetAll(K.actions(n)), redis.hGetAll(K.prophecy(n)),
    ]);
    const actions: ActionCard[] = [];
    for (const v of Object.values(rawActions)) actions.push(...(JSON.parse(v) as ActionCard[]));
    const s = before.season;
    let pledged = 0;
    let contributors: [string, number][] = [];
    let slayer: string | null = null;
    if (s) {
      pledged = Number((await redis.get(K.pledge(s.id))) ?? 0);
      contributors = (await redis.zRange(K.contrib(s.id), 0, 4, { by: 'rank', reverse: true })).map((m) => [m.member, m.score]);
      slayer = (await redis.get(K.slayer(s.id))) ?? null;
    }
    // The time-skip: decrees left at the end of the day are interpreted (AI in batches, rules as the
    // fallback) and applied to the world just before the simulation runs.
    const decreeTexts = await redis.hGetAll(K.decrees(n));
    const work: WorldState = structuredClone(before);
    const dctx = makeCtx(work, `${before.id}:${n}:${salt}:decrees`, trust, rem);
    dctx.leapNo = n;
    let decreeResults: Record<string, DecreeResult> = {};
    if (Object.keys(decreeTexts).length) {
      try {
        decreeResults = await applyDecrees(dctx, decreeTexts);
      } catch (e) {
        console.error('decrees failed; the leap goes on without them', e);
      }
    }
    const result = runLeap({
      world: work, trust: dctx.trust, remembrance: dctx.rem, actions, seed: `${before.id}:${n}:${salt}`, pledged, slayer, contributors,
    });
    for (const [k, v] of Object.entries(dctx.trustDelta)) result.trustDelta[k] = (result.trustDelta[k] ?? 0) + v;
    for (const [k, v] of Object.entries(dctx.remDelta)) result.remDelta[k] = (result.remDelta[k] ?? 0) + v;
    result.events.unshift(...dctx.events);
    result.newArtifacts.unshift(...dctx.newArtifacts);
    result.inbox.push(...dctx.inbox);
    const w = result.world;
    // Headlines made by players between leaps (Great Relics, discoveries, Defilers, arrivals).
    const extra = await redis.zRange(K.extra(n), 0, 20, { by: 'rank', reverse: true });
    for (const e of extra) result.events.push({ kind: `extra${e.score}`, weight: e.score, text: e.member, ascs: [], civs: [] });

    // Prophecies resolve by the odds.
    const payout = LEAPS.find((l) => l.name === result.leapName)?.payout ?? 10;
    const prophecyOutcome: Record<string, boolean> = {};
    for (const [ascId, guess] of Object.entries(prophecies)) {
      const right = guess === result.leapName;
      prophecyOutcome[ascId] = right;
      if (right) {
        const seer = livingChampion(w, ascId)?.traits.includes('seer') ? 2 : 1;
        const won = scaled(w, ascId, payout) * seer;
        result.trustDelta[ascId] = (result.trustDelta[ascId] ?? 0) + won;
        result.inbox.push({ asc: ascId, text: `Your prophecy came true: ${result.leapName}. +${won} Trust${seer > 1 ? ' (doubled by your Seer)' : ''}.` });
      } else {
        result.inbox.push({ asc: ascId, text: `Your prophecy (${guess}) did not come to pass. It was ${result.leapName}.` });
      }
    }

    const scripture = await topScripture(w);
    const heads = headlines(result.events);
    const omens = omenText(w, w.season?.day ?? 0);
    // Optional AI narration of the day; the templates stand if it is off or fails.
    // Narration is optional: never let it fail the leap. Usernames are never sent to the AI.
    let told: Awaited<ReturnType<typeof narrateChronicle>> = null;
    try {
      told = await narrateChronicle(headlines(result.events, 8).map((h) => h.replace(/\bu\/[\w-]+/g, 'an Ascendant')), result.leapName, result.years);
    } catch (e) {
      console.warn('narration failed; using the templates', e);
    }
    const title = told ? `Year ${w.year.toLocaleString('en-US')}: ${told.title} (${result.leapName}, ${result.years} years)` : result.title;
    const chronicle: ChronicleView = {
      leap: n, year: w.year, years: result.years, leapName: result.leapName, title,
      headlines: told ? told.headlines : heads.length ? heads : ['The world turned quietly.'], personal: null,
      scripture: scripture ? { text: scripture.text, by: scripture.by } : null, omens,
    };
    // Per-player before/after of this leap, for the daily summary on the post.
    const summary: Record<string, string> = {};
    for (const asc of Object.values(w.ascendants)) {
      if (asc.isBot) continue;
      const b = civStats(before, asc.id);
      const a = civStats(w, asc.id);
      summary[asc.id] = JSON.stringify({ peopleBefore: Math.round(b.people * 10) / 10, peopleAfter: Math.round(a.people * 10) / 10, landsBefore: b.regions, landsAfter: a.regions, fell: before.ascendants[asc.id]?.status !== 'fading' && w.ascendants[asc.id]?.status === 'fading' });
    }
    const personal: Record<string, string> = {};
    for (const asc of Object.values(w.ascendants)) {
      if (asc.isBot) continue;
      const d = decreeResults[asc.id];
      // The decree's own story is shown in its own box; this line is only what happened to the people.
      personal[asc.id] = personalLine(result.events, asc.id, w);
      void d;
    }

    // Commit everything at once, guarded against a concurrent writer.
    const tx = await redis.watch(K.world);
    // Refuse to overwrite any change made to the world since it was read (the retry will redo the leap).
    if ((await redis.get(K.world)) !== beforeRaw) throw new Error('world changed during leap');
    await tx.multi();
    await tx.set(K.world, JSON.stringify(w));
    for (const [k, v] of Object.entries(result.trustDelta)) if (Math.round(v)) await tx.hIncrBy(K.trust, k, Math.round(v));
    for (const [k, v] of Object.entries(result.remDelta)) if (Math.round(v)) await tx.hIncrBy(K.rem, k, Math.round(v));
    if (result.newArtifacts.length) {
      const map: Record<string, string> = {};
      for (const a of result.newArtifacts) map[a.id] = JSON.stringify(a);
      await tx.hSet(K.artifacts, map);
    }
    await tx.set(K.chronicle(n), JSON.stringify(chronicle));
    if (Object.keys(personal).length) await tx.hSet(K.personal(n), personal);
    if (Object.keys(summary).length) await tx.hSet(K.summary(n), summary);
    if (Object.keys(decreeResults).length) {
      const map: Record<string, string> = {};
      for (const [k, v] of Object.entries(decreeResults)) map[k] = JSON.stringify(v);
      await tx.hSet(K.decreeResults(n), map);
    }
    if (pledged && s) await tx.incrBy(K.pledge(s.id), -pledged);
    const res = await tx.exec();
    if (res === null) throw new Error('leap commit conflict');

    // Non-critical follow-ups (logs, notifications, shards to reliquaries).
    await writeHistory(w, result.events, LIVE_BASE + n * 1000, `— ${title} —`);
    for (const m of result.inbox) await pushInbox(m.asc, m.text);
    // Each player's own history: what this leap meant for them.
    for (const asc of Object.values(w.ascendants)) {
      if (asc.isBot || !asc.userId) continue;
      const d = decreeResults[asc.id];
      const lines = [`Year ${w.year.toLocaleString('en-US')} · ${result.leapName} (${result.years} years) · ${title.replace(/^Year [^:]*:\s*/, '').replace(/\s*\([^)]*\)$/, '')}`];
      if (d) lines.push(`Your wish: “${d.decree}”. ${d.story} ${d.outcome}`);
      lines.push(personalLine(result.events, asc.id, w));
      await appendStory(asc.id, lines);
    }
    for (const a of result.newArtifacts) if (a.foundBy) await redis.zAdd(K.reliquary(a.foundBy), { score: Date.now(), member: a.id });
    for (const [ascId, right] of Object.entries(prophecyOutcome)) {
      const userId = w.ascendants[ascId]?.userId;
      if (!userId) continue;
      const raw = await redis.get(K.player(userId));
      if (!raw) continue;
      const p = JSON.parse(raw) as { prophecyStreak: number };
      p.prophecyStreak = right ? p.prophecyStreak + 1 : 0;
      await redis.set(K.player(userId), JSON.stringify(p));
    }
    await redis.expire(K.actions(n), 7 * 86400);
    await redis.expire(K.prophecy(n), 7 * 86400);
    await redis.del(K.extra(n));
    for (const k of [K.decrees(n), K.ready(n), K.decreeResults(n), K.summary(n)]) await redis.expire(k, 14 * 86400);
    if (opts.post) await publishChronicle(w, chronicle);
    return result;
  } catch (e) {
    // Self-healing: if the world did not advance, release the lock and try again shortly.
    const now = await loadWorld();
    if (now && now.leap < n) {
      await redis.del(K.lock(n));
      const tries = await redis.incrBy(`ff:leap-retries:${n}`, 1);
      if (tries <= 5) {
        try {
          await scheduler.runJob({ name: 'leap-retry', data: { leap: n }, runAt: new Date(Date.now() + 120_000) });
          console.error(`leap ${n} failed (attempt ${tries}); retrying in 2 minutes`, e);
        } catch (se) {
          console.error('could not schedule leap retry', se);
        }
      } else console.error(`leap ${n} failed ${tries} times; giving up until the next scheduled leap`, e);
    }
    throw e;
  } finally {
    await redis.del(K.leaping);
  }
};

export const publishChronicle = async (w: WorldState, c: ChronicleView) => {
  const s = w.season;
  const evil = s && s.lairFound && !s.outcome ? EVIL_ONES[s.evilOne] : undefined;
  const postData: ChroniclePostData = {
    leap: c.leap, year: c.year, leapName: c.leapName, years: c.years,
    headlines: c.headlines.slice(0, 3).map((h) => (h.length > 140 ? h.slice(0, 137) + '…' : h)),
    evil: evil && s ? { name: evil.name, hp: Math.max(0, s.hp), maxHp: s.maxHp } : null,
    omen: c.omens.length ? c.omens[c.omens.length - 1]!.slice(0, 140) : null,
  };
  try {
    const post = await reddit.submitCustomPost({
      title: c.title.slice(0, 280),
      entry: 'default',
      postData,
      textFallback: { text: `${c.title}\n\n${c.headlines.map((h) => `- ${h}`).join('\n')}\n\nOpen this post on new Reddit or the app to play Faithfall.` },
    });
    await redis.zAdd(K.posts, { score: c.leap, member: post.id });
    return post;
  } catch (e) {
    console.error('failed to publish chronicle post', e);
    return null;
  }
};

export const beginSeason = async (): Promise<string> => {
  const salt = await getSalt();
  return mutateWorld((w) => {
    if (w.season && !w.season.outcome) return 'A season is already running.';
    const s = startSeason(w, new Rng(`season:${salt}:${w.leap}`));
    return `Season ${s.number} has begun. The Corruption has taken root in secret.`;
  });
};
