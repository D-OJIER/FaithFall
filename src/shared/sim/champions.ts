// Bloodlines: champions with stats, visible and hidden traits, potential, ageing, heirs and orders.
// Champions are mortal; time leaps turn every bloodline into a family saga.
import { SPECIES, genAscendantName } from './data';
import { hexDistance, neighbours } from './map';
import { Rng } from './rng';
import { beliefOf, ownedRegions, scaled, weightOf } from './rules';
import type { Ctx } from './engine';
import { addTrust, discoverLair, discoverSource, event, makeArtifact, reveal } from './engine';
import type { Ascendant, Champion, ChampionOrder, ChampionStats, StatName, TraitId, WorldState } from './types';
import { WILD } from './types';

export const STATS: StatName[] = ['might', 'wisdom', 'kindness', 'faith', 'cunning'];

export const TRAITS: Record<TraitId, { name: string; text: string; hiddenOnly?: boolean }> = {
  fireborn: { name: 'Fireborn', text: '+50% damage to the Evil One' },
  oathkeeper: { name: 'Oathkeeper', text: 'Their home region cannot be raided' },
  seer: { name: 'Seer', text: 'Prophecies pay double; omens come a day early' },
  ironblood: { name: 'Ironblood', text: 'Lives 20 years longer' },
  'silver-tongued': { name: 'Silver-Tongued', text: 'Pilgrimages convert twice as fast' },
  cursed: { name: 'Cursed', text: 'May turn into a Herald of the Evil One' },
  'kind-hearted': { name: 'Kind-hearted', text: 'Kindness grows fast; the people are fed and calm', hiddenOnly: true },
  ambitious: { name: 'Ambitious', text: 'Might and cunning grow fast, but faith slowly', hiddenOnly: true },
  craven: { name: 'Craven', text: 'Fights poorly on Quests', hiddenOnly: true },
  zealous: { name: 'Zealous', text: 'Faith grows fast; doubters are silenced', hiddenOnly: true },
  treacherous: { name: 'Treacherous', text: 'May abandon the bloodline if neglected', hiddenOnly: true },
  prodigy: { name: 'Prodigy', text: 'Grows quickly toward a high potential', hiddenOnly: true },
  wanderer: { name: 'Wanderer', text: 'Expeditions are never lost', hiddenOnly: true },
  melancholic: { name: 'Melancholic', text: 'Wise, but kindness and might fade', hiddenOnly: true },
};
const VISIBLE_POOL: TraitId[] = ['fireborn', 'oathkeeper', 'seer', 'ironblood', 'silver-tongued'];
const HIDDEN_POOL: TraitId[] = ['kind-hearted', 'ambitious', 'craven', 'zealous', 'treacherous', 'prodigy', 'wanderer', 'melancholic'];

export const ORDER_COST: Record<ChampionOrder, number> = { quest: 8, pilgrimage: 6, defend: 4, expedition: 8 };
export const ORDER_TEXT: Record<ChampionOrder, string> = {
  quest: 'Fight the Corruption in a region (or wound the Evil One at its lair)',
  pilgrimage: 'Walk to a wild people and speed their conversion',
  defend: 'Guard the home region: +20 Might against raids and Corruption',
  expedition: 'Reveal 2 fogged regions of the Dark Continent (may be lost)',
};

export const RAISE_COST = 50;
export const BLESS_COST = 10;

export const championsOf = (w: WorldState) => (w.champions ??= {});
export const livingChampion = (w: WorldState, ascId: string): Champion | undefined =>
  Object.values(championsOf(w)).find((c) => c.alive && c.ascendantId === ascId);

const romanNumeral = (n: number) => {
  let out = '';
  let v = n;
  for (const [k, sym] of [[40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']] as const) while (v >= k) { out += sym; v -= k; }
  return out;
};
const age = (w: WorldState, ch: Champion) => w.year - ch.born;
const lifeOf = (ch: Champion) => ch.lifespan + (ch.traits.includes('ironblood') || ch.hidden.includes('ironblood') ? 20 : 0);
const has = (ch: Champion, t: TraitId) => ch.traits.includes(t) || ch.hidden.includes(t);

/** Order cost grows with Weight and with the age of the bloodline. */
export const orderCost = (w: WorldState, ch: Champion, order: ChampionOrder) =>
  Math.max(1, Math.round(ORDER_COST[order] * weightOf(w, ch.ascendantId) * (1 + 0.1 * (ch.generation - 1))));
export const blessCost = (w: WorldState, ascId: string, intensity: number) => Math.max(1, Math.round(BLESS_COST * intensity * weightOf(w, ascId)));
export const raiseCost = (w: WorldState, ascId: string) => scaled(w, ascId, RAISE_COST);

export const canRaise = (w: WorldState, ascId: string): string | null => {
  const asc = w.ascendants[ascId];
  if (!asc || asc.status === 'fading') return 'A fading Ascendant cannot found a bloodline.';
  if (livingChampion(w, ascId)) return 'Your bloodline already has a living champion.';
  if (!ownedRegions(w, ascId).length) return 'You have no people to raise a champion from.';
  if (beliefOf(w, ascId).devoted < 0.25) return 'At least 25% of your followers must be Devoted to raise a Chosen.';
  return null;
};

const clampStat = (v: number, cap: number) => Math.max(1, Math.min(cap, Math.round(v)));

const newChampion = (w: WorldState, asc: Ascendant, rng: Rng, o: {
  line: 'hero' | 'saint'; name?: string; epithet?: string; description?: string; parent?: Champion;
}): Champion => {
  const home = ownedRegions(w, asc.id).sort((a, b) => b.people - a.people)[0];
  const parent = o.parent;
  const generation = parent ? parent.generation + 1 : 1;
  const r = () => rng.next();
  const baseName = o.name ?? (parent ? parent.name.replace(/(\s+([IVXL]+|\d+))+$/, '') : genAscendantName(r).name);
  const traits: TraitId[] = [];
  const hidden: TraitId[] = [];
  if (parent) {
    const inherited = rng.pick([...parent.traits, ...parent.hidden].filter((t) => t !== 'cursed').concat(['seer']));
    (TRAITS[inherited].hiddenOnly ? hidden : traits).push(inherited);
  } else traits.push(rng.pick(VISIBLE_POOL));
  if (!parent || rng.chance(0.3)) {
    const extra = rng.pick(VISIBLE_POOL.filter((t) => !traits.includes(t)));
    if (traits.length < 3 && rng.chance(0.4)) traits.push(extra);
  }
  hidden.push(rng.pick(HIDDEN_POOL.filter((t) => !hidden.includes(t))));
  if (rng.chance(0.35)) hidden.push(rng.pick(HIDDEN_POOL.filter((t) => !hidden.includes(t))));
  const prodigy = hidden.includes('prodigy');
  const potential = Math.min(100, Math.round(40 + r() * 45 + (prodigy ? 15 : 0) + (parent ? 3 : 0)));
  const stats = {} as ChampionStats;
  for (const s of STATS) {
    const lineBonus = (o.line === 'hero' && (s === 'might' || s === 'cunning')) || (o.line === 'saint' && (s === 'faith' || s === 'kindness')) ? 12 : 0;
    const inherit = parent ? parent.stats[s] * 0.35 : 0;
    stats[s] = clampStat(8 + r() * 14 + lineBonus + inherit, potential);
  }
  const sp = home?.species ?? asc.species;
  const life = Math.max(40, Math.min(SPECIES[sp].lifespan, 70) + Math.round(r() * 10)) + (asc.legacy?.effect === 'long-lived' ? 15 : 0);
  return {
    id: `ch${w.seq++}`,
    ascendantId: asc.id,
    line: o.line,
    name: generation > 1 ? `${baseName} ${romanNumeral(generation)}` : baseName,
    epithet: o.epithet ?? '',
    description: o.description ?? (parent?.description ?? ''),
    species: sp,
    generation,
    born: w.year,
    lifespan: life,
    stats,
    potential,
    potentialRevealed: false,
    traits,
    hidden,
    order: null,
    orderTarget: null,
    home: home?.id ?? 0,
    blessings: 0,
    deeds: [],
    alive: true,
    died: null,
    parentId: parent?.id ?? null,
  };
};

const deed = (ch: Champion, text: string) => {
  ch.deeds = [...ch.deeds, text].slice(-8);
};

const titled = (ch: Champion) => `${ch.name}${ch.epithet ? `, ${ch.epithet}` : ''}`;

/** Found a bloodline. Costs are charged by the caller. */
export const raiseChampion = (c: Ctx, ascId: string, o: { line: 'hero' | 'saint'; name?: string; epithet?: string; description?: string }) => {
  const asc = c.w.ascendants[ascId]!;
  const ch = newChampion(c.w, asc, c.rng, o);
  championsOf(c.w)[ch.id] = ch;
  deed(ch, `Raised as the Chosen of ${asc.name} in Year ${c.w.year.toLocaleString('en-US')}.`);
  event(c, {
    kind: 'chosen', weight: 6, ascs: [asc.id],
    text: `${asc.name} raised a Chosen among ${asc.civName}: ${titled(ch)}${ch.description ? `, ${ch.description}` : ''}.`,
    personal: { [asc.id]: `${titled(ch)} is your Chosen. Their line begins.` },
    title: `The Raising of ${ch.name}`,
  });
  return ch;
};

/** Bless a champion: stats rise toward their potential and hidden traits may surface. */
export const blessChampion = (c: Ctx, ch: Champion, intensity: number, focus: StatName[] = []) => {
  const k = Math.max(1, Math.min(3, Math.round(intensity)));
  const gains: string[] = [];
  for (const s of STATS) {
    const weight = focus.length ? (focus.includes(s) ? 1.6 : 0.4) : 1;
    const g = Math.round((2 + c.rng.next() * 3) * k * weight);
    const before = ch.stats[s];
    ch.stats[s] = clampStat(before + g, ch.potential);
    if (ch.stats[s] > before) gains.push(`${s} +${ch.stats[s] - before}`);
  }
  ch.blessings++;
  let revealed: TraitId | null = null;
  if (ch.hidden.length && c.rng.chance(0.2 * k)) revealed = revealTrait(ch, c.rng);
  if (!ch.potentialRevealed && gains.length === 0) ch.potentialRevealed = true;
  deed(ch, `Blessed by ${c.w.ascendants[ch.ascendantId]?.name ?? 'their Ascendant'} (${gains.join(', ') || 'at the limit of their potential'}).`);
  return { gains, revealed, capped: gains.length === 0 };
};

export const revealTrait = (ch: Champion, rng: Rng): TraitId | null => {
  if (!ch.hidden.length) return null;
  const t = rng.pick(ch.hidden);
  ch.hidden = ch.hidden.filter((x) => x !== t);
  ch.traits = [...ch.traits, t];
  return t;
};

const killChampion = (c: Ctx, ch: Champion, how: string, heir: boolean) => {
  ch.alive = false;
  ch.died = c.w.year;
  deed(ch, `Died ${how} in Year ${c.w.year.toLocaleString('en-US')}, aged ${age(c.w, ch)}.`);
  const asc = c.w.ascendants[ch.ascendantId];
  if (!asc) return;
  // Heroes leave a weapon, saints a holy relic.
  const place = c.w.regions[ch.home]?.name ?? 'the field';
  const art = makeArtifact(c.w, c.newArtifacts, asc, ch.line === 'hero' ? 'weapon' : 'relic', place, c.rng, {
    name: ch.line === 'hero' ? `The ${c.rng.pick(['Spear', 'Blade', 'Shield', 'Bow'])} of ${ch.name}` : `The Relic of ${ch.name}`,
  });
  c.w.regions[ch.home]?.relics.push(art.id);
  let heirText = '';
  if (heir && asc.status !== 'fading' && ownedRegions(c.w, asc.id).length) {
    const next = newChampion(c.w, asc, c.rng, { line: ch.line, parent: ch });
    championsOf(c.w)[next.id] = next;
    deed(next, `Born heir to ${ch.name} in Year ${c.w.year.toLocaleString('en-US')}.`);
    heirText = ` ${next.name} takes up the line.`;
  }
  event(c, {
    kind: 'champion-death', weight: 5, ascs: [asc.id],
    text: `${titled(ch)}, Chosen of ${asc.name}, died ${how}.${heirText}`,
    personal: { [asc.id]: `Your champion ${ch.name} died ${how}.${heirText}` },
    title: `The Death of ${ch.name}`,
  });
};

/** Called by collapseCiv: a line ends when its people fall. */
export const endLines = (c: Ctx, ascId: string) => {
  for (const ch of Object.values(championsOf(c.w))) if (ch.alive && ch.ascendantId === ascId) killChampion(c, ch, 'as their people fell', false);
};

/** Champions act before the ticks: passive gifts, then their order. */
export const championsBeforeTicks = (c: Ctx) => {
  const w = c.w;
  for (const ch of Object.values(championsOf(w))) {
    if (!ch.alive) continue;
    const own = ownedRegions(w, ch.ascendantId);
    if (!own.length) continue;
    const home = w.regions[ch.home]?.owner === ch.ascendantId ? w.regions[ch.home]! : own[0]!;
    ch.home = home.id;
    // Heroes stand guard; saints and the kind steady belief; the kind share food.
    if (ch.line === 'hero') home.might = Math.min(100, Math.max(home.might, 15 + ch.stats.might * 0.55));
    const calm = (ch.line === 'saint' ? 0.02 * (ch.stats.faith / 50) : 0) + ch.stats.kindness / 4000 + (has(ch, 'zealous') ? 0.01 : 0);
    for (const r of own) {
      const take = Math.min(r.belief.doubtful, calm);
      r.belief.doubtful -= take;
      r.belief.faithful += take;
      r.food = Math.min(r.foodCap, r.food + ch.stats.kindness / 25);
    }
    const order = ch.order;
    const target = ch.orderTarget !== null ? w.regions[ch.orderTarget] : undefined;
    const power = 1 + 0.1 * (ch.generation - 1);
    if (order === 'defend') home.might = Math.min(100, home.might + 20);
    if (order === 'quest' && target) {
      const fight = (10 + ch.stats.might / 4) * power * (has(ch, 'craven') ? 0.5 : 1);
      target.corruption = Math.max(0, target.corruption - fight);
      const s = w.season;
      if (s && !s.outcome) {
        if (target.id === s.source && !s.discovered) discoverSource(c, ch.ascendantId, `when ${ch.name} rode into it on a Quest`);
        if (s.awake && target.id === s.lair) {
          if (!s.lairFound) discoverLair(c, ch.ascendantId, `${ch.name}'s Quest`);
          const dmg = Math.round(40 * power * (has(ch, 'fireborn') ? 1.5 : 1) * (0.6 + ch.stats.might / 100));
          s.hp = Math.max(0, s.hp - dmg);
          if (s.hp <= 0 && !s.slayer) s.slayer = ch.ascendantId;
          if (s.hp <= 0) ch.epithet = ch.epithet || 'the Slayer';
        }
      }
      deed(ch, `Fought the Corruption at ${target.name}.`);
    }
    if (order === 'pilgrimage' && target && target.owner === WILD && target.people > 0) {
      const amt = (0.1 + ch.stats.faith / 500 + ch.stats.kindness / 800) * (has(ch, 'silver-tongued') ? 2 : 1) * power;
      target.conversion[ch.ascendantId] = Math.min(1, (target.conversion[ch.ascendantId] ?? 0) + amt);
      deed(ch, `Walked as a pilgrim among the people of ${target.name}.`);
    }
    if (order === 'expedition') {
      const lost = has(ch, 'wanderer') ? 0 : Math.max(0.05, 0.2 - ch.stats.cunning / 500);
      if (c.rng.chance(lost)) {
        killChampion(c, ch, 'lost in the fog of the Dark Continent', true);
        continue;
      }
      const fog = w.regions.filter((r) => r.fog && neighbours(w.regions, r.id).some((n) => !w.regions[n]!.fog))
        .sort((a, b) => hexDistance(a, home) - hexDistance(b, home)).slice(0, 2);
      for (const r of fog) reveal(c, r, ch.ascendantId);
      if (fog.length) deed(ch, `Walked out of the fog into ${fog.map((r) => r.name).join(' and ')}.`);
    }
    ch.order = null;
    ch.orderTarget = null;
  }
};

/** After the ticks: growth toward potential, revelations, curses, old age and heirs. */
export const championsAfterTicks = (c: Ctx, years: number) => {
  const w = c.w;
  const gens = Math.max(0.2, years / 25);
  for (const ch of Object.values(championsOf(w))) {
    if (!ch.alive) continue;
    const asc = w.ascendants[ch.ascendantId];
    if (!asc || asc.status === 'fading') continue;
    // growth
    const rate = (1.5 + ch.stats.wisdom / 40) * (has(ch, 'prodigy') ? 1.6 : 1) * gens;
    for (const s of STATS) {
      let g = c.rng.next() * rate;
      if (has(ch, 'kind-hearted') && s === 'kindness') g *= 2;
      if (has(ch, 'zealous') && s === 'faith') g *= 2;
      if (has(ch, 'ambitious') && (s === 'might' || s === 'cunning')) g *= 1.8;
      if (has(ch, 'ambitious') && s === 'faith') g *= 0.4;
      if (has(ch, 'melancholic') && (s === 'kindness' || s === 'might')) g *= -0.5;
      if (has(ch, 'melancholic') && s === 'wisdom') g *= 1.8;
      ch.stats[s] = clampStat(ch.stats[s] + g, ch.potential);
    }
    const a = age(w, ch);
    if (a > lifeOf(ch) * 0.75) ch.stats.might = clampStat(ch.stats.might - 2 * gens, ch.potential);
    // hidden natures surface with time
    if (ch.hidden.length && c.rng.chance(Math.min(0.6, 0.12 * gens))) {
      const t = revealTrait(ch, c.rng);
      if (t) {
        deed(ch, `Showed their true nature: ${TRAITS[t].name}.`);
        event(c, { kind: 'trait', weight: 2, ascs: [asc.id], text: `${ch.name} of ${asc.civName} was revealed to be ${TRAITS[t].name}.` });
      }
    }
    if (!ch.potentialRevealed && a > 25) ch.potentialRevealed = true;
    // curses and betrayal
    const home = w.regions[ch.home];
    if (home && home.corruption > 50 && !has(ch, 'cursed') && c.rng.chance(0.2 * gens)) ch.traits = [...ch.traits, 'cursed'];
    if (has(ch, 'cursed') && c.rng.chance(Math.min(0.5, 0.15 * gens))) {
      ch.alive = false;
      ch.died = w.year;
      deed(ch, 'Turned, and became a Herald of the Evil One.');
      if (home) home.corruption = Math.min(100, home.corruption + 25);
      event(c, { kind: 'herald', weight: 7, ascs: [asc.id], text: `${ch.name} turned from ${asc.name} and became a Herald of the Evil One.`, title: `The Turning of ${ch.name}` });
      const next = newChampion(w, asc, c.rng, { line: ch.line, parent: { ...ch, traits: ch.traits.filter((t) => t !== 'cursed') } });
      championsOf(w)[next.id] = next;
      continue;
    }
    if (ch.traits.includes('treacherous') && ch.blessings === 0 && ch.stats.kindness < 25 && c.rng.chance(0.08 * gens)) {
      killChampion(c, ch, 'after abandoning the bloodline in the night', true);
      continue;
    }
    // old age
    if (a >= lifeOf(ch)) killChampion(c, ch, 'of old age', true);
  }
};

/** Old Ones keep bloodlines too, so the Hall of Champions is never empty. */
export const botChampions = (c: Ctx) => {
  const w = c.w;
  for (const asc of Object.values(w.ascendants)) {
    if (!asc.isBot || asc.status === 'fading') continue;
    const ch = livingChampion(w, asc.id);
    if (!ch) {
      if (canRaise(w, asc.id)) continue;
      const cost = raiseCost(w, asc.id);
      if ((c.trust[asc.id] ?? 0) < cost + 20 || !c.rng.chance(0.35)) continue;
      addTrust(c, asc.id, -cost);
      raiseChampion(c, asc.id, { line: asc.botType === 'devourer' || asc.botType === 'trickster' ? 'hero' : 'saint' });
      continue;
    }
    const order: ChampionOrder = asc.botType === 'devourer' ? 'defend' : asc.botType === 'pale' ? 'expedition' : asc.botType === 'shepherd' ? 'pilgrimage' : 'defend';
    const cost = orderCost(w, ch, order);
    if ((c.trust[asc.id] ?? 0) < cost + 10 || !c.rng.chance(0.5)) continue;
    let target: number | null = null;
    if (order === 'pilgrimage') {
      const own = new Set(ownedRegions(w, asc.id).map((r) => r.id));
      const wild = w.regions.find((r) => r.owner === WILD && r.people > 0 && !r.landing && !r.fog && neighbours(w.regions, r.id).some((n) => own.has(n)));
      if (!wild) continue;
      target = wild.id;
    }
    addTrust(c, asc.id, -cost);
    ch.order = order;
    ch.orderTarget = target;
  }
};

export type PublicChampion = Omit<Champion, 'hidden' | 'potential'> & {
  hiddenCount: number;
  potential: number | null;
  age: number;
  ascendantName: string;
  civName: string;
  isBot: boolean;
};

/** What anyone may see: everything except unrevealed traits and (until revealed) potential. */
export const publicChampion = (w: WorldState, ch: Champion): PublicChampion => {
  const asc = w.ascendants[ch.ascendantId];
  const { hidden, potential, ...rest } = ch;
  return {
    ...rest,
    hiddenCount: hidden.length,
    potential: ch.potentialRevealed ? potential : null,
    age: (ch.died ?? w.year) - ch.born,
    ascendantName: asc?.name ?? '?',
    civName: asc?.civName ?? '',
    isBot: !!asc?.isBot,
  };
};

export const championSeed = (w: WorldState, ascId: string, salt: string) => new Rng(`${w.id}:${w.leap}:${ascId}:${salt}`);
