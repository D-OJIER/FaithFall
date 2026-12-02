// Diplomacy: Old One kingdoms send envoys to nearby players, each true to its personality.
// Players answer locally (no AI): accept or refuse, with real consequences.
import { hexDistance } from './map';
import { Rng } from './rng';
import { civStats, ownedRegions, scaled } from './rules';
import type { Ctx } from './engine';
import { addRem, addTrust, event } from './engine';
import type { Ascendant, Offer, OfferKind, WorldState } from './types';

export const offersOf = (w: WorldState) => (w.offers ??= {});
export const openOffersTo = (w: WorldState, ascId: string) =>
  Object.values(offersOf(w)).filter((o) => o.to === ascId && o.status === 'open' && o.expires >= w.leap);

/** Allies (sworn) or under a paid truce (tribute buys a few days of peace). */
export const areAllies = (w: WorldState, a: string, b: string) =>
  !!w.ascendants[a]?.allies?.includes(b) || !!w.ascendants[b]?.allies?.includes(a)
  || (w.ascendants[a]?.truces?.[b] ?? -1) >= w.leap || (w.ascendants[b]?.truces?.[a] ?? -1) >= w.leap;

/** Smiting or raiding an ally breaks the alliance (and any truce). */
export const breakAlliance = (w: WorldState, a: string, b: string) => {
  for (const [x, y] of [[a, b], [b, a]] as const) {
    const asc = w.ascendants[x];
    if (!asc) continue;
    if (asc.allies) asc.allies = asc.allies.filter((id) => id !== y);
    if (asc.truces) delete asc.truces[y];
  }
};

const clamp = (v: number) => Math.max(-10, Math.min(10, v));
const remember = (bot: Ascendant | undefined, player: string, delta: number) => {
  if (bot) bot.memory[player] = clamp((bot.memory[player] ?? 0) + delta);
};

/** The nearest active Old One to a player's lands (within `range` hexes), if any. */
export const nearestOldOne = (w: WorldState, playerId: string, range = 4): Ascendant | undefined => {
  const mine = ownedRegions(w, playerId);
  if (!mine.length) return undefined;
  let best: Ascendant | undefined;
  let bestD = Infinity;
  for (const r of w.regions) {
    const owner = w.ascendants[r.owner];
    if (!owner?.isBot || owner.status === 'fading' || owner.twilight > 0) continue;
    const d = Math.min(...mine.map((m) => hexDistance(m, r)));
    if (d < bestD) { bestD = d; best = owner; }
  }
  return bestD <= range ? best : undefined;
};

/** Draft an envoy from an Old One to a player, in the Old One's character. */
export const draftOffer = (w: WorldState, bot: Ascendant, player: Ascendant, rng: Rng, leap: number): Offer => {
  const who = `${bot.name}, ${bot.epithet}`;
  const grudge = (bot.memory[player.id] ?? 0) <= -3;
  const weaker = civStats(w, player.id).might < civStats(w, bot.id).might;
  const base = { id: `o${leap}-${bot.id}-${player.id}`, from: bot.id, to: player.id, made: leap, expires: leap + 2, status: 'open' as const, gain: 0 };
  let kind: OfferKind;
  switch (bot.botType) {
    case 'devourer': kind = areAllies(w, bot.id, player.id) ? 'knowledge' : 'tribute'; break;
    case 'shepherd': kind = !player.allies?.includes(bot.id) && (bot.memory[player.id] ?? 0) >= 0 && rng.chance(0.5) ? 'alliance' : 'gift'; break;
    case 'hermit': kind = 'knowledge'; break;
    case 'trickster': kind = 'trade'; break;
    default: kind = 'pact';
  }
  if (kind === 'tribute') {
    const cost = scaled(w, player.id, grudge ? 14 : weaker ? 10 : 6);
    return { ...base, kind, cost, text: `${who} sends a rider with a spear: “Pay ${cost} Trust, and my warriors will pass your fields by.”`, acceptLabel: `Pay ${cost} Trust`, refuseLabel: 'Refuse' };
  }
  if (kind === 'alliance') {
    return { ...base, kind, cost: 0, text: `${who} sends an old shepherd bearing salt and bread: “Let our peoples never raise a hand against each other.”`, acceptLabel: 'Swear the alliance', refuseLabel: 'Decline' };
  }
  if (kind === 'gift') {
    return { ...base, kind, cost: 0, text: `${who} sends carts of grain: “For the hungry months. Remember who fed you.”`, acceptLabel: 'Accept the grain', refuseLabel: 'Send it back' };
  }
  if (kind === 'knowledge') {
    const cost = scaled(w, player.id, 8);
    return { ...base, kind, cost, text: `${who} sends a scholar with a sealed book: “For ${cost} Trust, your people will learn what mine learned in a thousand years.”`, acceptLabel: `Pay ${cost} Trust`, refuseLabel: 'Decline' };
  }
  if (kind === 'trade') {
    const gain = scaled(w, player.id, 12);
    return { ...base, kind, cost: 0, gain, text: `${who} sends a smiling merchant: “${gain} Trust for a few of your believers. They will hardly notice.”`, acceptLabel: `Take ${gain} Trust`, refuseLabel: 'Refuse' };
  }
  return { ...base, kind: 'pact', cost: 0, text: `${who} sends a figure in grey: “Make a pact with the dead, and you will be remembered. The price is a little darkness.”`, acceptLabel: 'Make the pact', refuseLabel: 'Refuse' };
};

/** During a leap: lapse old envoys, then Old Ones near players may send new ones. */
export const botDiplomacy = (c: Ctx) => {
  const w = c.w;
  const offers = offersOf(w);
  for (const o of Object.values(offers)) {
    if (o.status !== 'open' || o.expires >= c.leapNo) continue;
    o.status = 'lapsed';
    const bot = w.ascendants[o.from];
    if (o.kind === 'tribute' && bot) {
      remember(bot, o.to, -6);
      event(c, { kind: 'envoy', weight: 4, ascs: [o.to, o.from], text: `${bot.name} was not paid, and will remember it.`,
        personal: { [o.to]: `You ignored ${bot.name}'s demand for tribute. ${bot.name} will remember it.` } });
    }
  }
  // keep the record small
  for (const [id, o] of Object.entries(offers)) if (o.status !== 'open' && o.made < c.leapNo - 10) delete offers[id];
  for (const player of Object.values(w.ascendants)) {
    if (player.isBot || player.status === 'fading' || !player.userId) continue;
    if (!c.rng.chance(0.4)) continue;
    const bot = nearestOldOne(w, player.id);
    if (!bot || Object.values(offers).some((o) => o.from === bot.id && o.to === player.id && o.status === 'open')) continue;
    const o = draftOffer(w, bot, player, c.rng, c.leapNo);
    offers[o.id] = o;
  }
};

/** A player answers an envoy. Returns the line for their story; throws on invalid use. */
export const answerOffer = (c: Ctx, playerId: string, offerId: string, accept: boolean): string => {
  const w = c.w;
  const o = offersOf(w)[offerId];
  if (!o || o.to !== playerId || o.status !== 'open') throw new Error('That envoy has already gone.');
  const bot = w.ascendants[o.from];
  const player = w.ascendants[playerId]!;
  const botName = bot?.name ?? 'The Old One';
  o.status = accept ? 'accepted' : 'refused';
  if (!accept) {
    remember(bot, playerId, o.kind === 'tribute' ? -6 : o.kind === 'alliance' || o.kind === 'gift' ? -1 : -2);
    const line = o.kind === 'tribute' ? `You refused to pay tribute to ${botName}. ${botName} will remember it.` : `You turned away the envoy of ${botName}.`;
    event(c, { kind: 'envoy', weight: o.kind === 'tribute' ? 4 : 1, ascs: [playerId, o.from], text: `${player.name} refused the envoy of ${botName}.`, personal: { [playerId]: line } });
    return line;
  }
  if (o.cost > (c.trust[playerId] ?? 0)) throw new Error(`You need ${o.cost} Trust for that.`);
  if (o.cost) {
    addTrust(c, playerId, -o.cost);
    if (bot) addTrust(c, bot.id, o.cost);
  }
  const own = ownedRegions(w, playerId);
  const home = own.sort((a, b) => b.people - a.people)[0];
  let line = '';
  switch (o.kind) {
    case 'tribute':
      remember(bot, playerId, 4);
      // Tribute buys a truce of five days, not a lasting alliance.
      if (bot) bot.truces = { ...(bot.truces ?? {}), [playerId]: w.leap + 5 };
      line = `You paid ${o.cost} Trust to ${botName}. Their warriors will leave your people in peace for a while.`;
      break;
    case 'alliance':
      remember(bot, playerId, 5);
      player.allies = [...new Set([...(player.allies ?? []), o.from])];
      if (bot) bot.allies = [...new Set([...(bot.allies ?? []), playerId])].slice(-20);
      line = `You swore an alliance with ${botName}. Your peoples will not raise a hand against each other.`;
      break;
    case 'gift': {
      remember(bot, playerId, 2);
      const hungry = own.sort((a, b) => a.food - b.food)[0];
      if (hungry) hungry.food = Math.min(hungry.foodCap, hungry.food + 25);
      line = `You accepted grain from ${botName}${hungry ? `; ${hungry.name} will not go hungry` : ''}.`;
      break;
    }
    case 'knowledge':
      remember(bot, playerId, 2);
      if (home) {
        home.might = Math.min(100, home.might + 10);
        home.foodCap = Math.min(150, home.foodCap + 5);
      }
      line = `You bought the wisdom of ${botName}. Your people grew stronger and their fields richer.`;
      break;
    case 'trade':
      remember(bot, playerId, 1);
      addTrust(c, playerId, o.gain);
      for (const r of own) {
        const t = Math.min(r.belief.devoted + r.belief.faithful, 0.06);
        const fromF = Math.min(r.belief.faithful, t);
        r.belief.faithful -= fromF;
        r.belief.devoted -= t - fromF;
        r.belief.doubtful += t;
      }
      line = `You sold some of your believers to ${botName} for ${o.gain} Trust. Doubt grew among your people.`;
      break;
    case 'pact':
      remember(bot, playerId, 3);
      addRem(c, playerId, 2);
      if (home) home.corruption = Math.min(100, home.corruption + 10);
      line = `You made a pact with ${botName}. You will be remembered, but a little darkness crept into ${home?.name ?? 'your land'}.`;
      break;
  }
  event(c, { kind: 'envoy', weight: 3, ascs: [playerId, o.from], text: `${player.name} answered the envoy of ${botName}: ${o.kind}.`, personal: { [playerId]: line } });
  return line;
};

