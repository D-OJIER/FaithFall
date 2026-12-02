// End of day and decrees. During the day everything is local; when a player has done enough they
// end their day and may leave one decree in their own words. At the time-skip all decrees are
// interpreted (AI in batches, rules as the fallback) and applied just before the leap runs.
import { redis } from '@devvit/web/server';
import { cleanText } from '../../shared/sim/data';
import {
  blessChampion, blessCost, canRaise, livingChampion, orderCost, raiseChampion, raiseCost, TRAITS,
} from '../../shared/sim/champions';
import type { Ctx } from '../../shared/sim/engine';
import { addTrust } from '../../shared/sim/engine';
import { civStats, ownedRegions } from '../../shared/sim/rules';
import type { WorldState } from '../../shared/sim/types';
import { WILD } from '../../shared/sim/types';
import { interpretDecrees } from './ai';
import type { DecreeContext, Intent } from './ai';
import type { Session } from './game';
import { markPlayed, requireJoined } from './game';
import { GameError, K, assertNotLeaping, savePlayer } from './store';

export type DecreeResult = { decree: string; story: string; outcome: string; source: 'ai' | 'rules'; action: Intent['action'] };

/** End the day, optionally leaving a decree for the time-skip. */
export const endDay = async (s: Session, text: string) => {
  await assertNotLeaping();
  const { w, p, asc } = await requireJoined(s);
  if (p.ready === w.leap) throw new GameError('You have already ended your day. Wait for the time-skip.');
  const decree = text.trim() ? cleanText(text, 200) : '';
  if (text.trim() && !decree) throw new GameError('Those words cannot be spoken (200 characters, no rude words).');
  if (decree) await redis.hSet(K.decrees(w.leap + 1), { [asc.id]: decree });
  p.ready = w.leap;
  markPlayed(w, p);
  await savePlayer(s.userId, p);
  await redis.hSet(K.ready(w.leap + 1), { [asc.id]: '1' });
  return { decree };
};

/** What the interpreter may know: game facts only, never usernames. */
const contextFor = (w: WorldState, ascId: string, trust: number): DecreeContext => {
  const asc = w.ascendants[ascId]!;
  const st = civStats(w, ascId);
  const ch = livingChampion(w, ascId);
  const own = new Set(ownedRegions(w, ascId).map((r) => r.id));
  const regions = w.regions
    .filter((r) => !r.fog && (own.has(r.id) || (r.owner === WILD && r.people > 0) || r.corruption > 0 || r.owner === 'hollow'))
    .slice(0, 24)
    .map((r) => ({ name: r.name, kind: own.has(r.id) ? 'yours' : r.owner === WILD ? 'wild people' : r.owner === 'hollow' ? 'hollowed' : 'other' }));
  const orders: Record<string, number> = {};
  if (ch) for (const o of ['quest', 'pilgrimage', 'defend', 'expedition'] as const) orders[o] = orderCost(w, ch, o);
  return {
    ascendant: { name: asc.name, epithet: asc.epithet, domain: asc.domain, species: asc.species, status: asc.status },
    civ: { name: asc.civName, people: Math.round(st.people), food: Math.round(st.food), might: Math.round(st.might), devoted: Math.round(st.belief.devoted * 100), doubtful: Math.round(st.belief.doubtful * 100) },
    trust: Math.round(trust),
    champion: ch ? { name: ch.name, line: ch.line, stats: ch.stats, traits: ch.traits.map((t) => TRAITS[t].name), description: ch.description } : null,
    canRaise: canRaise(w, ascId),
    costs: { raise: raiseCost(w, ascId), bless: [blessCost(w, ascId, 1), blessCost(w, ascId, 2), blessCost(w, ascId, 3)], orders },
    regions,
  };
};

const findRegion = (w: WorldState, name: string | undefined) => {
  if (!name) return undefined;
  const n = name.toLowerCase().trim();
  return w.regions.find((r) => !r.fog && r.name.toLowerCase() === n) ?? w.regions.find((r) => !r.fog && r.name.toLowerCase().includes(n));
};

/** Apply one interpreted decree to the world, charging Trust through the context. */
const apply = (c: Ctx, ascId: string, intent: Intent): string => {
  const w = c.w;
  const trust = () => c.trust[ascId] ?? 0;
  const asc = w.ascendants[ascId];
  if (!asc) return 'Your Ascendant could not be found.';
  if (intent.action === 'raise') {
    const why = canRaise(w, ascId);
    if (why) return why;
    const cost = raiseCost(w, ascId);
    if (trust() < cost) return `Raising a Chosen needs ${cost} Trust.`;
    addTrust(c, ascId, -cost);
    const ch = raiseChampion(c, ascId, {
      line: intent.line ?? 'hero', ...(intent.name ? { name: intent.name } : {}), ...(intent.epithet ? { epithet: intent.epithet } : {}),
      ...(intent.description ? { description: intent.description } : {}),
    });
    return `${ch.name} was raised as your Chosen (${cost} Trust).`;
  }
  if (intent.action === 'bless') {
    const ch = livingChampion(w, ascId);
    if (!ch) return 'You have no champion to bless.';
    let k = intent.intensity ?? 1;
    while (k > 1 && blessCost(w, ascId, k) > trust()) k--;
    const cost = blessCost(w, ascId, k);
    if (trust() < cost) return `A blessing needs ${cost} Trust.`;
    addTrust(c, ascId, -cost);
    const r = blessChampion(c, ch, k, intent.focus ?? []);
    if (r.capped) return `${ch.name} is already at the limit of their potential (${cost} Trust).`;
    return `${ch.name} grew: ${r.gains.join(', ')}${r.revealed ? `; revealed as ${TRAITS[r.revealed].name}` : ''} (${cost} Trust).`;
  }
  if (intent.action === 'order' && intent.order) {
    const ch = livingChampion(w, ascId);
    if (!ch) return 'You have no champion to command.';
    if (ch.order) return `${ch.name} already has an order for this time-skip.`;
    let target: number | null = null;
    if (intent.order === 'quest' || intent.order === 'pilgrimage') {
      const reg = findRegion(w, intent.target) ?? (intent.order === 'quest'
        ? w.regions.filter((r) => !r.fog && r.corruption > 0).sort((a, b) => b.corruption - a.corruption)[0]
        : w.regions.find((r) => r.owner === WILD && r.people > 0 && !r.fog && !r.landing));
      if (!reg) return 'No fitting region was found for that order.';
      if (intent.order === 'pilgrimage' && (reg.owner !== WILD || reg.people <= 0)) return 'Pilgrims walk only to wild peoples.';
      target = reg.id;
    }
    const cost = orderCost(w, ch, intent.order);
    if (trust() < cost) return `That order needs ${cost} Trust.`;
    addTrust(c, ascId, -cost);
    ch.order = intent.order;
    ch.orderTarget = target;
    return `${ch.name} set out: ${intent.order}${target !== null ? ` at ${w.regions[target]!.name}` : ''} (${cost} Trust).`;
  }
  // "speak": the people heard their god; a little devotion, no cost.
  for (const r of ownedRegions(w, ascId)) {
    const take = Math.min(r.belief.doubtful, 0.01);
    r.belief.doubtful -= take;
    r.belief.devoted += take;
  }
  return 'Your people heard you. Their faith stirred a little.';
};

/**
 * Called by the leap before the simulation runs. Interprets every decree (AI in batches with the
 * rule fallback) and applies them in a stable order. Returns a result for every decree.
 */
export const applyDecrees = async (c: Ctx, decrees: Record<string, string>): Promise<Record<string, DecreeResult>> => {
  const ids = Object.keys(decrees).filter((id) => c.w.ascendants[id] && c.w.ascendants[id]!.status !== 'fading').sort();
  const items = ids.map((id) => ({ id, text: decrees[id]!, ctx: contextFor(c.w, id, c.trust[id] ?? 0) }));
  const intents = items.length ? await interpretDecrees(items) : new Map<string, Intent>();
  const results: Record<string, DecreeResult> = {};
  for (const id of ids) {
    const intent = intents.get(id);
    if (!intent) continue;
    let outcome: string;
    try {
      outcome = apply(c, id, intent);
    } catch (e) {
      console.error('decree failed', id, e);
      outcome = 'Your will could not take shape this time.';
    }
    results[id] = { decree: decrees[id]!, story: intent.story || outcome, outcome, source: intent.source, action: intent.action };
  }
  // Fading Ascendants may still leave words; they are kept, without effect.
  for (const id of Object.keys(decrees)) {
    if (!results[id]) results[id] = { decree: decrees[id]!, story: 'Your voice was faint, but the ruins remember it.', outcome: 'Fading Ascendants cannot command.', source: 'rules', action: 'speak' };
  }
  return results;
};
