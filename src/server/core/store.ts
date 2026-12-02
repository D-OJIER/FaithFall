// Redis storage for the shared world. Only the daily leap advances history;
// player sessions read state and write their own records, using optimistic transactions
// for the few actions that must touch the world (Ascension, Claim, Homecoming).
import { redis } from '@devvit/web/server';
import type { Artifact, WorldState } from '../../shared/sim/types';
import type { PlayerRecord } from '../../shared/api';

export const K = {
  world: 'ff:world',
  salt: 'ff:salt',
  leaping: 'ff:leaping',
  trust: 'ff:trust',
  rem: 'ff:rem',
  artifacts: 'ff:artifacts',
  player: (userId: string) => `ff:player:${userId}`,
  cradle: (userId: string) => `ff:cradle:${userId}`,
  actions: (leap: number) => `ff:actions:${leap}`,
  prophecy: (leap: number) => `ff:prophecy:${leap}`,
  lock: (leap: number) => `ff:lock:leap:${leap}`,
  chronicle: (leap: number) => `ff:chronicle:${leap}`,
  personal: (leap: number) => `ff:personal:${leap}`,
  annals: 'ff:annals',
  book: (civId: string) => `ff:book:${civId}`,
  inbox: (ascId: string) => `ff:inbox:${ascId}`,
  reliquary: (ascId: string) => `ff:reliquary:${ascId}`,
  scripture: 'ff:scripture',
  votes: (leap: number) => `ff:votes:${leap}`,
  pledge: (seasonId: string) => `ff:pledge:${seasonId}`,
  contrib: (seasonId: string) => `ff:contrib:${seasonId}`,
  slayer: (seasonId: string) => `ff:slayer:${seasonId}`,
  posts: 'ff:posts',
  extra: (leap: number) => `ff:extra:${leap}`, // headlines from digs/discoveries for the next Chronicle
  players: 'ff:players', // zset of userIds by join time
  purgeCursor: 'ff:purge-cursor',
  summary: (leap: number) => `ff:summary:${leap}`, // ascId -> people/lands before and after the leap
  story: (ascId: string) => `ff:story:${ascId}`, // a player's own history, oldest first
  users: 'ff:users', // zset of every userId that ever started (for the testing wipe)
  aiKey: 'ff:ai:key', // OpenRouter key set by a moderator in the app (private app storage)
  aiModels: 'ff:ai:models', // comma-separated :free model ids set by a moderator
  aiModelsCache: 'ff:ai:free-models',
  decrees: (leap: number) => `ff:decrees:${leap}`, // ascId -> decree text, read at the time-skip
  ready: (leap: number) => `ff:ready:${leap}`, // ascIds that ended their day
  decreeResults: (leap: number) => `ff:decree-results:${leap}`, // ascId -> DecreeResult JSON
};

export const loadWorld = async (): Promise<WorldState | null> => {
  const raw = await redis.get(K.world);
  return raw ? (JSON.parse(raw) as WorldState) : null;
};

export const getSalt = async (): Promise<string> => {
  const s = await redis.get(K.salt);
  if (s) return s;
  const fresh = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
  await redis.set(K.salt, fresh, { nx: true });
  return (await redis.get(K.salt)) ?? fresh;
};

export const numMap = async (key: string): Promise<Record<string, number>> => {
  const raw = await redis.hGetAll(key);
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw)) out[k] = Number(v) || 0;
  return out;
};

export const getNum = async (key: string, field: string) => Number((await redis.hGet(key, field)) ?? 0) || 0;

/** Spend Trust atomically; returns false (and refunds) if the balance would go negative. */
export const spendTrust = async (ascId: string, amount: number): Promise<boolean> => {
  const amt = Math.round(amount);
  if (amt <= 0) return true;
  const after = await redis.hIncrBy(K.trust, ascId, -amt);
  if (after < 0) {
    await redis.hIncrBy(K.trust, ascId, amt);
    return false;
  }
  return true;
};

export class GameError extends Error {}

export const assertNotLeaping = async () => {
  if (await redis.exists(K.leaping)) throw new GameError('History is leaping forward. Try again in a minute.');
};

type TxOps = Awaited<ReturnType<typeof redis.watch>>;

/** Optimistic read-modify-write of the world blob. `fn` may queue extra ops on the transaction. */
export const mutateWorld = async <T>(fn: (w: WorldState) => T | { result: T; ops?: (tx: TxOps) => Promise<void> }): Promise<T> => {
  for (let attempt = 0; attempt < 5; attempt++) {
    await assertNotLeaping();
    const tx = await redis.watch(K.world);
    const raw = await redis.get(K.world);
    if (!raw) throw new GameError('The world has not been created yet.');
    const w = JSON.parse(raw) as WorldState;
    const out = fn(w);
    const wrapped = out && typeof out === 'object' && 'result' in (out as object)
      ? (out as { result: T; ops?: (tx: TxOps) => Promise<void> })
      : { result: out as T };
    await tx.multi();
    await tx.set(K.world, JSON.stringify(w));
    if (wrapped.ops) await wrapped.ops(tx);
    try {
      const res = await tx.exec();
      if (res !== null && res !== undefined) return wrapped.result;
    } catch (e) {
      console.warn('world transaction conflict, retrying', e);
    }
  }
  throw new GameError('The world is busy. Please try again.');
};

export const saveArtifacts = async (arts: Artifact[]) => {
  if (!arts.length) return;
  const map: Record<string, string> = {};
  for (const a of arts) map[a.id] = JSON.stringify(a);
  await redis.hSet(K.artifacts, map);
};

export const getArtifacts = async (ids: string[]): Promise<Artifact[]> => {
  if (!ids.length) return [];
  const raw = await redis.hMGet(K.artifacts, ids);
  return raw.filter((r): r is string => !!r).map((r) => JSON.parse(r) as Artifact);
};

export const loadPlayer = async (userId: string): Promise<PlayerRecord | null> => {
  const raw = await redis.get(K.player(userId));
  return raw ? (JSON.parse(raw) as PlayerRecord) : null;
};

export const savePlayer = async (userId: string, p: PlayerRecord) => {
  await redis.set(K.player(userId), JSON.stringify(p));
};

let seqCounter = 0;
/** Append lines to an append-only log (sorted set with an increasing score). */
export const appendLog = async (key: string, lines: string[], base: number) => {
  if (!lines.length) return;
  await redis.zAdd(key, ...lines.map((text, i) => ({ score: base + i / 1000, member: `${base + i / 1000 + (seqCounter++ % 1000) / 1e7}|${text}` })));
};

export const readLog = async (key: string, page: number, size = 20, newestFirst = true) => {
  const total = await redis.zCard(key);
  const start = page * size;
  const rows = await redis.zRange(key, start, start + size - 1, { by: 'rank', ...(newestFirst ? { reverse: true } : {}) });
  return { total, lines: rows.map((r) => ({ score: r.score, text: r.member.slice(r.member.indexOf('|') + 1) })) };
};

export const pushInbox = async (ascId: string, text: string) => {
  if (!ascId.startsWith('p:')) return;
  const now = Date.now();
  await redis.zAdd(K.inbox(ascId), { score: now, member: `${now}${Math.random().toString(36).slice(2, 6)}|${text}` });
  const n = await redis.zCard(K.inbox(ascId));
  if (n > 40) await redis.zRemRangeByRank(K.inbox(ascId), 0, n - 41);
};

/**
 * Testing wipe: delete every game key this app writes, for every user, leap, civ and season.
 * The AI key and model list are kept.
 */
export const wipeAll = async (extraUserIds: string[] = []) => {
  const w = await loadWorld();
  const users = new Set<string>(extraUserIds);
  for (const key of [K.users, K.players]) for (const m of await redis.zRange(key, 0, -1, { by: 'rank' })) users.add(m.member);
  const del = async (...keys: string[]) => {
    for (let i = 0; i < keys.length; i += 50) await redis.del(...keys.slice(i, i + 50));
  };
  for (const u of users) await del(K.player(u), K.cradle(u), K.inbox(`p:${u}`), K.reliquary(`p:${u}`), K.story(`p:${u}`));
  if (w) {
    for (const id of Object.keys(w.ascendants)) await del(K.inbox(id), K.reliquary(id), K.story(id));
    for (const civ of Object.keys(w.civs)) await del(K.book(civ));
    const last = w.leap + 3;
    for (let n = 0; n <= last; n++) {
      await del(K.actions(n), K.prophecy(n), K.lock(n), K.chronicle(n), K.personal(n), K.extra(n), K.decrees(n), K.ready(n), K.decreeResults(n), K.votes(n), K.summary(n), `ff:leap-retries:${n}`);
    }
    for (let i = 1; i <= w.seasonCount + 1; i++) await del(K.pledge(`s${i}`), K.contrib(`s${i}`), K.slayer(`s${i}`));
  }
  await del(K.world, K.salt, K.trust, K.rem, K.artifacts, K.annals, K.scripture, K.players, K.users, K.posts, K.leaping, K.purgeCursor, K.aiModelsCache);
  return { users: users.size, leaps: w?.leap ?? 0 };
};

/** Append lines to a player's own history (chronological; scored by time). */
export const appendStory = async (ascId: string, lines: string[]) => {
  if (!ascId.startsWith('p:') || !lines.length) return;
  const now = Date.now();
  await redis.zAdd(K.story(ascId), ...lines.map((text, i) => ({ score: now + i, member: `${now + i}${Math.random().toString(36).slice(2, 5)}|${text}` })));
};
