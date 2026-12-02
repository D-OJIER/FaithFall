// Bloodline actions (raise, bless, order), the "Speak" command and the Hall of Champions.
import { redis } from '@devvit/web/server';
import { cleanText } from '../../shared/sim/data';
import {
  blessChampion, blessCost, canRaise, championsOf, livingChampion, orderCost, publicChampion, raiseChampion, raiseCost, TRAITS,
} from '../../shared/sim/champions';
import type { PublicChampion } from '../../shared/sim/champions';
import { makeCtx } from '../../shared/sim/engine';
import type { Ctx } from '../../shared/sim/engine';
import type { ChampionOrder, StatName, WorldState } from '../../shared/sim/types';
import { WILD } from '../../shared/sim/types';
import type { Session } from './game';
import { assertAwake, markPlayed, requireJoined } from './game';
import { GameError, K, appendLog, getNum, getSalt, mutateWorld, pushInbox, saveArtifacts, savePlayer, spendTrust } from './store';

const LIVE = 100_000_000;

/** Persist what a rules context produced outside the leap: logs, headlines, artifacts, messages. */
const commitCtx = async (ctx: Ctx, leap: number) => {
  const lines = ctx.events.map((e) => e.text);
  if (lines.length) await appendLog(K.annals, lines, LIVE + leap * 1000 + 700);
  for (const e of ctx.events) {
    for (const civ of e.civs) await appendLog(K.book(civ), [`Year ${ctx.w.year.toLocaleString('en-US')}. ${e.text}`], LIVE + leap * 1000 + 700);
    if (e.weight >= 5) await redis.zAdd(K.extra(leap + 1), { score: e.weight, member: e.text });
  }
  await saveArtifacts(ctx.newArtifacts);
  for (const m of ctx.inbox) await pushInbox(m.asc, m.text);
};

export const championCosts = (w: WorldState, ascId: string) => {
  const ch = livingChampion(w, ascId);
  const orders: Record<string, number> = {};
  if (ch) for (const o of ['quest', 'pilgrimage', 'defend', 'expedition'] as const) orders[o] = orderCost(w, ch, o);
  return {
    raise: raiseCost(w, ascId),
    bless: [blessCost(w, ascId, 1), blessCost(w, ascId, 2), blessCost(w, ascId, 3)] as [number, number, number],
    orders,
  };
};

export const raise = async (s: Session, o: { line: 'hero' | 'saint'; name?: string; epithet?: string; description?: string }) => {
  const { w, p, asc } = await requireJoined(s);
  assertAwake(w, p);
  const why = canRaise(w, asc.id);
  if (why) throw new GameError(why);
  const name = o.name ? cleanText(o.name, 24) : null;
  if (o.name && !name) throw new GameError('That name cannot be used.');
  const epithet = o.epithet ? cleanText(o.epithet, 40) ?? undefined : undefined;
  const description = o.description ? cleanText(o.description, 60) ?? undefined : undefined;
  const cost = raiseCost(w, asc.id);
  if (!(await spendTrust(asc.id, cost))) throw new GameError(`Raising a Chosen costs ${cost} Trust.`);
  const salt = await getSalt();
  let ctx: Ctx | null = null;
  const ch = await mutateWorld((mw) => {
    if (canRaise(mw, asc.id)) throw new GameError(canRaise(mw, asc.id) ?? 'Cannot raise now.');
    ctx = makeCtx(mw, `${salt}:raise:${asc.id}:${mw.leap}`);
    return raiseChampion(ctx, asc.id, { line: o.line, ...(name ? { name } : {}), ...(epithet ? { epithet } : {}), ...(description ? { description } : {}) });
  }).catch(async (e: unknown) => {
    await redis.hIncrBy(K.trust, asc.id, cost);
    throw e;
  });
  if (ctx) await commitCtx(ctx, w.leap);
  markPlayed(w, p);
  await savePlayer(s.userId, p);
  return { champion: ch.name, cost };
};

export const bless = async (s: Session, intensity: number, focus: StatName[] = []) => {
  const { w, p, asc } = await requireJoined(s);
  assertAwake(w, p);
  const ch = livingChampion(w, asc.id);
  if (!ch) throw new GameError('You have no living champion. Raise a Chosen first.');
  // "Everything" is scaled down to what the Ascendant can afford.
  const trust = await getNum(K.trust, asc.id);
  let k = Math.max(1, Math.min(3, Math.round(intensity)));
  while (k > 1 && blessCost(w, asc.id, k) > trust) k--;
  const cost = blessCost(w, asc.id, k);
  if (!(await spendTrust(asc.id, cost))) throw new GameError(`A blessing costs at least ${cost} Trust.`);
  const salt = await getSalt();
  const out = await mutateWorld((mw) => {
    const live = livingChampion(mw, asc.id);
    if (!live) throw new GameError('Your champion is gone.');
    const ctx = makeCtx(mw, `${salt}:bless:${asc.id}:${mw.leap}:${live.blessings}`);
    return blessChampion(ctx, live, k, focus);
  }).catch(async (e: unknown) => {
    await redis.hIncrBy(K.trust, asc.id, cost);
    throw e;
  });
  markPlayed(w, p);
  await savePlayer(s.userId, p);
  const revealed = out.revealed ? ` The blessing revealed a hidden nature: ${TRAITS[out.revealed].name}.` : '';
  const text = out.capped ? `${ch.name} is already at the limit of their potential.` : `${ch.name} grew: ${out.gains.join(', ')}.${revealed}`;
  return { text, cost, intensity: k };
};

const findRegion = (w: WorldState, nameOrId: string | number | null | undefined) => {
  if (nameOrId === null || nameOrId === undefined) return undefined;
  if (typeof nameOrId === 'number') return w.regions[nameOrId];
  const n = nameOrId.toLowerCase().trim();
  return w.regions.find((r) => !r.fog && r.name.toLowerCase() === n) ?? w.regions.find((r) => !r.fog && r.name.toLowerCase().includes(n));
};

export const order = async (s: Session, o: ChampionOrder, target: string | number | null) => {
  const { w, p, asc } = await requireJoined(s);
  assertAwake(w, p);
  const ch = livingChampion(w, asc.id);
  if (!ch) throw new GameError('You have no living champion.');
  if (ch.order) throw new GameError(`${ch.name} already has an order for this leap.`);
  let targetId: number | null = null;
  if (o === 'quest' || o === 'pilgrimage') {
    const reg = findRegion(w, target);
    if (!reg || reg.fog) throw new GameError(o === 'quest' ? 'Choose a region for the Quest.' : 'Choose a wild people for the Pilgrimage.');
    if (o === 'pilgrimage' && (reg.owner !== WILD || reg.people <= 0)) throw new GameError('Pilgrims walk only to wild peoples.');
    targetId = reg.id;
  }
  const cost = orderCost(w, ch, o);
  if (!(await spendTrust(asc.id, cost))) throw new GameError(`That order costs ${cost} Trust.`);
  await mutateWorld((mw) => {
    const live = livingChampion(mw, asc.id);
    if (!live) throw new GameError('Your champion is gone.');
    if (live.order) throw new GameError(`${live.name} already has an order for this leap.`);
    live.order = o;
    live.orderTarget = targetId;
    return true;
  }).catch(async (e: unknown) => {
    await redis.hIncrBy(K.trust, asc.id, cost);
    throw e;
  });
  markPlayed(w, p);
  await savePlayer(s.userId, p);
  return { cost, text: `${ch.name} will ${o === 'quest' ? 'ride out on a Quest' : o === 'pilgrimage' ? 'walk as a pilgrim' : o === 'defend' ? 'stand guard at home' : 'march into the fog'} at the next leap.` };
};

export const hall = async (w: WorldState): Promise<PublicChampion[]> =>
  Object.values(championsOf(w))
    .map((c) => publicChampion(w, c))
    .sort((a, b) => Number(b.alive) - Number(a.alive) || b.generation - a.generation || (b.died ?? 0) - (a.died ?? 0))
    .slice(0, 80);

