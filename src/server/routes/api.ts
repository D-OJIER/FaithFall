import { Hono } from 'hono';
import type { Context as HonoContext } from 'hono';
import { context, redis } from '@devvit/web/server';
import { EVIL_ONES, SPECIES_IDS } from '../../shared/sim/data';
import { omenText } from '../../shared/sim/season';
import { openOffersTo } from '../../shared/sim/diplomacy';
import type { CardId, Domain, LeapName, SpeciesId } from '../../shared/sim/types';
import type { ChronicleView, DailySummary, ErrorResponse, Leaderboards, LibraryShelf, LogPage, StateResponse } from '../../shared/api';
import {
  ascend, choose, cradleChoose, cradleStep, cradleView, dig, draw, forgetMe, getOrCreatePlayer, myth, nameRegion, playCard, pledge,
  prophesy, requireUser, resolveDiscovery, shareMyth, vote, writeScripture,
} from '../core/game';
import { nextLeapAt } from '../core/leap';
import { bless, hall, order, raise } from '../core/champions';
import { endDay } from '../core/decrees';
import { answerEnvoy } from '../core/envoys';
import { GameError, K, getArtifacts, loadPlayer, loadWorld, numMap, readLog, savePlayer } from '../core/store';
import { loadChronicle, meView, publicAsc, publicRegion, rollDay, seasonView } from '../core/view';
import { civStats } from '../../shared/sim/rules';

export const api = new Hono();

const fail = (c: HonoContext, e: unknown) => {
  if (e instanceof GameError) return c.json<ErrorResponse>({ status: 'error', message: e.message }, 400);
  console.error('api error', e);
  return c.json<ErrorResponse>({ status: 'error', message: 'Something went wrong. Please try again.' }, 500);
};

type Body = Record<string, unknown>;
const body = async (c: HonoContext): Promise<Body> => {
  try {
    return (await c.req.json()) as Body;
  } catch {
    return {};
  }
};
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown) => (typeof v === 'string' ? v : '');

api.get('/state', async (c) => {
  try {
    const w = await loadWorld();
    if (!w) return c.json<ErrorResponse>({ status: 'error', message: 'The world is still being made. Ask a moderator to open the Faithfall menu and create the world.' }, 503);
    const loggedIn = !!context.userId;
    let stage: StateResponse['stage'] = 'new';
    let me = null;
    let onboarding = null;
    let cradle = null;
    let viewer: string | null = null;
    let username = context.username ?? '';
    if (loggedIn) {
      const s = await requireUser();
      username = s.username;
      let p = await getOrCreatePlayer(s);
      stage = p.stage;
      if (p.stage === 'joined' && p.ascId && w.ascendants[p.ascId]) {
        p = await rollDay(w, p);
        viewer = p.ascId;
        me = await meView(w, p);
      } else if (p.stage === 'cradle') {
        cradle = await cradleView(s);
      } else {
        onboarding = { draw: p.draw, redrawUsed: p.redrawUsed };
      }
    }
    const res: StateResponse = {
      status: 'ok', stage, username, loggedIn,
      world: {
        leap: w.leap, year: w.year, nextLeapAt: nextLeapAt(),
        regions: w.regions.map((r) => publicRegion(w, r, viewer)),
        ascendants: Object.values(w.ascendants).map((a) => publicAsc(w, a)),
        leaping: !!(await redis.exists(K.leaping)),
      },
      me, chronicle: await loadChronicle(w, viewer), season: await seasonView(w, viewer), onboarding, cradle,
    };
    return c.json(res);
  } catch (e) {
    return fail(c, e);
  }
});

const action = (path: string, fn: (b: Body) => Promise<unknown>) => {
  api.post(path, async (c) => {
    try {
      const b = await body(c);
      const result = await fn(b);
      return c.json({ status: 'ok', result: result ?? null });
    } catch (e) {
      return fail(c, e);
    }
  });
};

action('/onboard/draw', async (b) => draw(await requireUser(), b.redraw === true));
action('/onboard/choose', async (b) =>
  choose(await requireUser(), { card: num(b.card) ?? -1, domain: str(b.domain) as Domain, name: str(b.name), epithet: str(b.epithet) }));
action('/cradle/step', async (b) => cradleStep(await requireUser(), str(b.beat), str(b.decree)));
action('/cradle/choose', async (b) => cradleChoose(await requireUser(), str(b.option)));
action('/ascend', async (b) => ascend(await requireUser(), num(b.region) ?? -1, str(b.scripture)));
action('/play', async (b) => {
  const t = num(b.target);
  return playCard(await requireUser(), { card: str(b.card) as CardId, target: t, text: str(b.text), to: str(b.to) });
});
action('/dig', async (b) => dig(await requireUser(), num(b.region) ?? -1));
action('/discovery', async (b) => {
  const choice = str(b.choice);
  if (choice !== 'claim' && choice !== 'destroy' && choice !== 'leave') throw new GameError('Choose Claim, Destroy or Leave.');
  return resolveDiscovery(await requireUser(), choice);
});
action('/prophecy', async (b) => prophesy(await requireUser(), str(b.guess) as LeapName));
action('/scripture', async (b) => writeScripture(await requireUser(), str(b.text)));
action('/vote', async (b) => vote(await requireUser(), str(b.ascId)));
action('/pledge', async (b) => pledge(await requireUser(), num(b.amount) ?? 0));
action('/name-region', async (b) => nameRegion(await requireUser(), num(b.region) ?? -1, str(b.name)));
action('/share', async () => shareMyth(await requireUser()));
action('/myth', async () => myth(await requireUser()));
action('/forget-me', async () => forgetMe(await requireUser()));
// Answer an envoy from an Old One kingdom (local, no AI).
action('/envoy', async (b) => answerEnvoy(await requireUser(), str(b.id), b.accept === true));
// The Oracle's guided tour: remember how far the player has come.
action('/guide', async (b) => {
  const s = await requireUser();
  const p = await getOrCreatePlayer(s);
  const step = num(b.step);
  if (step === null || step < 0 || step > 100) throw new GameError('Bad guide step.');
  p.guide = Math.max(p.guide ?? 0, Math.round(step));
  await savePlayer(s.userId, p);
  return p.guide;
});

// ---------- Bloodlines and the typed command ----------
const STAT_NAMES = ['might', 'wisdom', 'kindness', 'faith', 'cunning'] as const;
const ORDER_NAMES = ['quest', 'pilgrimage', 'defend', 'expedition'] as const;
// End the day; the optional decree is interpreted only at the time-skip.
action('/end-day', async (b) => endDay(await requireUser(), str(b.text)));
action('/champion/raise', async (b) => raise(await requireUser(), {
  line: b.line === 'saint' ? 'saint' : 'hero',
  ...(str(b.name) ? { name: str(b.name) } : {}), ...(str(b.epithet) ? { epithet: str(b.epithet) } : {}), ...(str(b.description) ? { description: str(b.description) } : {}),
}));
action('/champion/bless', async (b) => {
  const focus = Array.isArray(b.focus) ? STAT_NAMES.filter((s) => (b.focus as unknown[]).includes(s)) : [];
  return bless(await requireUser(), num(b.intensity) ?? 1, focus);
});
action('/champion/order', async (b) => {
  const o = ORDER_NAMES.find((x) => x === b.order);
  if (!o) throw new GameError('Choose an order.');
  return order(await requireUser(), o, num(b.target) ?? (str(b.target) || null));
});

api.get('/champions', async (c) => {
  try {
    const w = await loadWorld();
    return c.json(w ? await hall(w) : []);
  } catch (e) {
    return fail(c, e);
  }
});

api.get('/reliquary', async (c) => {
  try {
    const s = await requireUser();
    const ids = await redis.zRange(K.reliquary(`p:${s.userId}`), 0, 49, { by: 'rank', reverse: true });
    return c.json(await getArtifacts(ids.map((i) => i.member)));
  } catch (e) {
    return fail(c, e);
  }
});

// A player's own history, from the first choice in the Cradle onward (oldest first).
api.get('/story', async (c) => {
  try {
    const s = await requireUser();
    const page = Math.max(0, Number(c.req.query('page') ?? 0) || 0);
    const log = await readLog(K.story(`p:${s.userId}`), page, 40, false);
    const res: LogPage = { ...log, title: 'Your story' };
    return c.json(res);
  } catch (e) {
    return fail(c, e);
  }
});

// ---------- The Library (readable by anyone, even without joining) ----------

api.get('/library/shelves', async (c) => {
  try {
    const w = await loadWorld();
    if (!w) return c.json([]);
    const shelves: LibraryShelf[] = SPECIES_IDS.map((species: SpeciesId) => ({
      species,
      civs: Object.values(w.civs).filter((v) => v.species === species).sort((a, b) => b.foundedYear - a.foundedYear).map((v) => ({
        id: v.id, name: v.name, ascendant: w.ascendants[v.ascendantId]?.name ?? '?', founded: v.foundedYear, fell: v.fellYear,
        isBot: !!w.ascendants[v.ascendantId]?.isBot,
      })),
    })).filter((s) => s.civs.length);
    return c.json(shelves);
  } catch (e) {
    return fail(c, e);
  }
});

api.get('/library/book', async (c) => {
  try {
    const w = await loadWorld();
    const id = c.req.query('id') ?? '';
    const page = Math.max(0, Number(c.req.query('page') ?? 0) || 0);
    const civ = w?.civs[id];
    if (!civ) throw new GameError('That book is not on the shelves.');
    const log = await readLog(K.book(id), page, 25, false);
    const res: LogPage = { ...log, title: `The Book of ${civ.name.replace(/^the /, '')}${civ.fellYear !== null ? ' (sealed)' : ''}` };
    return c.json(res);
  } catch (e) {
    return fail(c, e);
  }
});

api.get('/library/annals', async (c) => {
  try {
    const page = Math.max(0, Number(c.req.query('page') ?? 0) || 0);
    const log = await readLog(K.annals, page, 30, true);
    const res: LogPage = { ...log, title: 'The Annals of the World' };
    return c.json(res);
  } catch (e) {
    return fail(c, e);
  }
});

// The daily summary for the post preview: how far history leapt, what happened to you, the world.
api.get('/summary', async (c) => {
  try {
    const w = await loadWorld();
    if (!w) throw new GameError('The world is still being made.');
    const chronRaw = await redis.get(K.chronicle(w.leap));
    const chron = chronRaw ? (JSON.parse(chronRaw) as ChronicleView) : null;
    const s = w.season;
    const evil = s && s.lairFound && !s.outcome ? EVIL_ONES[s.evilOne] : undefined;
    const pending = s ? Number((await redis.get(K.pledge(s.id))) ?? 0) : 0;
    const omens = omenText(w, s?.day ?? 0);
    const res: DailySummary = {
      year: w.year, leap: w.leap, years: chron?.years ?? 0, leapName: chron?.leapName ?? '',
      headlines: (chron?.headlines ?? []).slice(0, 2),
      evil: evil && s ? { name: evil.name, hp: Math.max(0, s.hp - pending), maxHp: s.maxHp } : null,
      omen: omens.length ? omens[omens.length - 1]! : null,
      you: null,
      stage: null,
    };
    if (context.userId) {
      const p = await loadPlayer(context.userId);
      res.stage = p?.stage ?? 'new';
      const asc = p?.ascId ? w.ascendants[p.ascId] : undefined;
      if (p && asc) {
        const [sumRaw, line, wishRaw] = await Promise.all([
          redis.hGet(K.summary(w.leap), asc.id), redis.hGet(K.personal(w.leap), asc.id), redis.hGet(K.decreeResults(w.leap), asc.id),
        ]);
        const sum = sumRaw ? (JSON.parse(sumRaw) as { peopleBefore: number; peopleAfter: number; landsBefore: number; landsAfter: number }) : null;
        const st = civStats(w, asc.id);
        const champ = Object.values(w.champions ?? {}).filter((ch) => ch.ascendantId === asc.id).sort((a, b) => b.born - a.born)[0];
        const wish = wishRaw ? (JSON.parse(wishRaw) as { decree: string; story: string }) : null;
        res.you = {
          name: asc.name, civName: asc.civName, fading: asc.status === 'fading',
          people: Math.round(st.people * 10) / 10, peopleDelta: sum ? Math.round((sum.peopleAfter - sum.peopleBefore) * 10) / 10 : null,
          lands: st.regions, landsDelta: sum ? sum.landsAfter - sum.landsBefore : null,
          line: line ?? null,
          wish: wish ? { decree: wish.decree, story: wish.story } : null,
          champion: champ ? { name: champ.name, alive: champ.alive } : null,
          doneToday: p.ready === w.leap,
          envoys: openOffersTo(w, asc.id).map((o) => w.ascendants[o.from]?.name ?? 'An Old One'),
        };
      }
    }
    return c.json(res);
  } catch (e) {
    return fail(c, e);
  }
});

api.get('/leaderboards', async (c) => {
  try {
    const w = await loadWorld();
    if (!w) throw new GameError('No world yet.');
    const rem = await numMap(K.rem);
    const all = Object.values(w.ascendants);
    // Old Ones appear greyed out and can never be ranked #1.
    const rank = <T extends { isBot: boolean }>(rows: T[]) => {
      const first = rows.findIndex((r) => !r.isBot);
      if (first > 0) rows.unshift(...rows.splice(first, 1));
      return rows.slice(0, 10);
    };
    const votes = await redis.zRange(K.scripture, 0, 9, { by: 'rank', reverse: true });
    const res: Leaderboards = {
      remembered: rank(all.map((a) => ({ name: a.name, value: rem[a.id] ?? 0, isBot: a.isBot })).sort((a, b) => b.value - a.value)),
      devoted: rank(all.filter((a) => a.status !== 'fading').map((a) => ({ name: a.name, value: Math.round(civStats(w, a.id).belief.devoted * 100), isBot: a.isBot })).sort((a, b) => b.value - a.value)),
      people: rank(all.filter((a) => a.status !== 'fading').map((a) => ({ name: a.name, value: Math.round(civStats(w, a.id).people), isBot: a.isBot })).sort((a, b) => b.value - a.value)),
      slayers: all.filter((a) => a.titles.some((t) => t.startsWith('Slayer'))).map((a) => ({ name: a.name, value: a.titles.filter((t) => t.startsWith('Slayer')).join(', '), isBot: a.isBot })),
      scripture: votes.map((v) => {
        const a = w.ascendants[v.member];
        return { ascId: v.member, name: a?.name ?? '?', text: a?.scripture ?? '', votes: v.score, isBot: !!a?.isBot };
      }).filter((r) => r.text),
    };
    // Old Ones' scripture can be upvoted too
    for (const a of all) if (a.isBot && a.scripture && !res.scripture.some((r) => r.ascId === a.id) && res.scripture.length < 12)
      res.scripture.push({ ascId: a.id, name: a.name, text: a.scripture, votes: 0, isBot: true });
    return c.json(res);
  } catch (e) {
    return fail(c, e);
  }
});
