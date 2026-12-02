import { useEffect, useMemo, useState } from 'react';
import type { PublicRegion, StateResponse } from '../../shared/api';
import { CARDS } from '../../shared/sim/data';
import type { CardId } from '../../shared/sim/types';
import { post, storage, toast } from '../api';
import { HexMap } from './HexMap';
import { fmt, neighbourIds } from './hex';
import { art } from '../art';
import { Icon } from './Icon';
import { ChampionSheet, EndDaySheet } from './Champions';
import { Oracle } from './Guide';
import { FIRST_DAY, GUIDE_DONE, SECOND_DAY } from './guideSteps';
import { Sheet } from './Sheet';
import { StorySheet } from './Story';
import {
  AscendantSheet, ChronicleSheet, DigSheet, EndCard, EnvoySheet, LibrarySheet, ProphecySheet, RegionSheet,
} from './Sheets';

type Panel =
  | { kind: 'chronicle' }
  | { kind: 'region'; id: number }
  | { kind: 'dig'; id: number }
  | { kind: 'prophecy' }
  | { kind: 'me' }
  | { kind: 'end' }
  | { kind: 'envoy' }
  | { kind: 'champion' }
  | { kind: 'endday' }
  | { kind: 'library'; tab: 'annals' | 'shelves' | 'boards' | 'scripture' | 'champions' }
  | { kind: 'menu' }
  | { kind: 'story' }
  | { kind: 'envoy-offer'; id: string }
  | null;

export const MainScreen = ({ state, reload }: { state: StateResponse; reload: () => Promise<void> }) => {
  const me = state.me!;
  const myId = me.asc.id;
  const regions = state.world.regions;
  const ascMap = useMemo(() => new Map(state.world.ascendants.map((a) => [a.id, a])), [state.world.ascendants]);
  const nb = useMemo(() => neighbourIds(regions), [regions]);
  const chron = state.chronicle;
  const seenKey = `ff:seen:${chron?.leap ?? 0}`;
  const livedALeap = me.day >= 2;
  const [panel, setPanel] = useState<Panel>(() => (chron && livedALeap && !storage.get(seenKey) ? { kind: 'chronicle' } : null));
  const [wash, setWash] = useState(() => !!chron && livedALeap && chron.leap > 0 && !storage.get(seenKey));
  // The Oracle's guided tour (see guideSteps.ts). From day 2 on, an unfinished first-day tour
  // jumps to the second-day steps (this also covers players who joined before the guide existed).
  const [guide, setGuide] = useState(() => (me.day >= 2 && me.guide < FIRST_DAY.length ? FIRST_DAY.length : me.guide));
  const advance = (to: number) => {
    setGuide(to);
    void post('/api/guide', { step: to }).catch(() => undefined);
  };
  const [selected, setSelected] = useState<CardId | null>(null);
  const [busy, setBusy] = useState(false);
  const fading = me.asc.status === 'fading';
  const home = regions.find((r) => r.owner === myId)?.id ?? null;
  const discovered = !!state.season?.discovered;

  useEffect(() => {
    if (!wash) return;
    const t = setTimeout(() => setWash(false), 1800);
    return () => clearTimeout(t);
  }, [wash]);

  const anyRuin = regions.some((r) => (r.owner === 'ruin' || r.owner === 'waste') && !r.fog);
  const cardsLeft = me.maxPlays - me.played.length;
  const canAffordACard = me.hand.some((h) => !me.played.includes(h.id) && h.cost <= me.trust);
  useEffect(() => {
    if (guide !== me.guide) void post('/api/guide', { step: guide }).catch(() => undefined);
    const step = guide < FIRST_DAY.length ? FIRST_DAY[guide] : undefined;
    if (!step?.wait) return;
    // A wait step moves on once it is done, or once it can no longer be done today.
    const done = (step.wait === 'card' && (me.played.length > 0 || me.ready || cardsLeft <= 0 || !canAffordACard || fading))
      || (step.wait === 'dig' && (me.digsLeft < 3 || me.ready || !anyRuin || fading))
      || (step.wait === 'endday' && me.ready);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (done) advance(guide + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guide, me.played.length, me.digsLeft, me.ready, cardsLeft, canAffordACard, anyRuin, fading]);

  const closeChronicle = () => {
    storage.set(seenKey, '1');
    setPanel(null);
  };

  const validTarget = (card: CardId, r: PublicRegion): boolean => {
    const def = CARDS[card];
    const owner = ascMap.get(r.owner);
    switch (def.target) {
      case 'own': return r.owner === myId;
      case 'any':
        if (r.fog) return false;
        if ((card === 'ward' || card === 'cleanse') && !discovered) return r.owner === myId && (card === 'ward' || r.corruption !== 0);
        return true;
      case 'ruinOrWild':
        if (r.fog || r.landing) return false;
        if (r.owner === 'hollow') return true;
        if (fading) return r.owner === 'wild' || r.owner === 'ruin';
        return r.owner === 'wild' && r.people > 0 && (nb(r.id).some((n) => regions[n]?.owner === myId));
      case 'foreign': return !!owner && owner.id !== myId && !r.protected && owner.status !== 'fading';
      case 'fog': return r.fog && nb(r.id).some((n) => !regions[n]?.fog);
      default: return false;
    }
  };

  const highlight = useMemo(() => {
    if (!selected) return new Set<number>();
    return new Set(regions.filter((r) => validTarget(selected, r)).map((r) => r.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, regions]);

  const play = async (card: CardId, target: number | null, extra: { to?: string; text?: string } = {}) => {
    setBusy(true);
    try {
      const r = await post<{ cost: number; lands: string }>('/api/play', { card, target, ...extra });
      toast(`${CARDS[card].name} played for ${r.cost} Trust. It lands: ${r.lands.toLowerCase()}.`);
      setSelected(null);
      setPanel(null);
      await reload();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const decide = async (choice: 'claim' | 'leave' | 'destroy') => {
    setBusy(true);
    try {
      toast(await post<string>('/api/discovery', { choice }));
      await reload();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const pickCard = (card: CardId) => {
    if (me.played.includes(card) || me.played.length >= me.maxPlays) return;
    const def = CARDS[card];
    if (def.target === 'none') {
      void play(card, null);
      return;
    }
    if (def.target === 'ascendant') {
      setSelected(card);
      setPanel({ kind: 'envoy' });
      return;
    }
    setSelected(selected === card ? null : card);
  };

  const tapRegion = (id: number) => setPanel({ kind: 'region', id });

  const markers = [
    ...(state.season?.lairRegion !== null && state.season?.lairRegion !== undefined ? [{ id: state.season.lairRegion, glyph: '☠︎', color: '#5d2b72' }] : []),
    ...(state.season?.sourceRegion !== null && state.season?.sourceRegion !== undefined ? [{ id: state.season.sourceRegion, glyph: '◉', color: '#5d2b72' }] : []),
    ...(me.champion ? [{ id: me.champion.home, glyph: me.champion.line === 'hero' ? '⚔︎' : '✚︎', color: '#A8322D' }] : []),
  ];

  const playsLeft = me.maxPlays - me.played.length;
  const allDone = playsLeft <= 0 && me.digsLeft <= 0;
  const region = panel && (panel.kind === 'region' || panel.kind === 'dig') ? regions[panel.id] : undefined;
  const regionPlay = region && selected && validTarget(selected, region) ? { name: CARDS[selected].name, cost: me.hand.find((h) => h.id === selected)?.cost ?? 0 } : null;

  return (
    <div className="app parchment-bg">
      <div className="topbar">
        <span className="year">Year {fmt(state.world.year)}</span>
        {livedALeap && chron && chron.years > 0 && <span className="badge">{chron.leapName}</span>}
        <span style={{ flex: 1 }} />
        <span className={`stat ${guide === 1 ? 'guide-glow' : ''}`} title="Trust: your power"><Icon name="trust" label="Trust" /><b>{me.trust}</b></span>
        <button className="sigil-btn" aria-label="Menu" onClick={() => setPanel({ kind: 'menu' })}>
          <img src={art.sigil(me.asc.domain)} alt="" width={32} height={32} draggable={false} />
        </button>
      </div>

      <div style={{ flex: 1, position: 'relative', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
        <div className="map-notes">
          {me.envoys.length > 0 && (guide >= 3 || me.day >= 2) && (
            <button className="btn btn-small envoy-btn" onClick={() => setPanel({ kind: 'envoy-offer', id: me.envoys[0]!.id })}>
              ✉ Envoy from {me.envoys[0]!.from}{me.envoys.length > 1 ? ` (+${me.envoys.length - 1})` : ''}
            </button>
          )}
          {state.season && !state.season.outcome && livedALeap && chron && (
            <button className="btn btn-small" style={{ borderColor: 'var(--corruption)', color: 'var(--corruption)' }}
              onClick={() => setPanel({ kind: 'chronicle' })}>Omens</button>
          )}
        </div>
        {selected && !panel && (
          <div style={{ position: 'absolute', left: 8, right: 8, bottom: 8, zIndex: 4, display: 'flex', gap: 8, alignItems: 'center' }} className="panel">
            <span style={{ padding: 8, flex: 1, fontSize: 13 }}>Choose a glowing region for <b>{CARDS[selected].name}</b>.{highlight.size === 0 ? ' No valid region right now.' : ''}</span>
            <button className="btn btn-small" onClick={() => setSelected(null)}>Cancel</button>
          </div>
        )}
        <HexMap regions={regions} ascendants={ascMap} me={myId} highlight={highlight} selected={region?.id ?? null}
          onTap={tapRegion} focus={home} markers={markers} />
        {wash && chron && (
          <div className="ff-leap" style={{ '--from': chron.year - chron.years, '--to': chron.year }}>
            <img className="ff-leap-wash" src={art.anim('inkwash')} alt="" />
            <span className="ff-leap-year" aria-label={`${chron.years} years pass`} />
          </div>
        )}
        {state.world.leaping && <div className="panel" style={{ position: 'absolute', top: 44, left: 8, padding: 6, fontSize: 13, zIndex: 3 }}>History is leaping forward…</div>}
        {!panel && !selected && !fading && (() => {
          // first day on day 1; second-day steps once a leap has been lived through
          const step = guide < FIRST_DAY.length ? FIRST_DAY[guide] : livedALeap && guide < GUIDE_DONE ? SECOND_DAY[guide - FIRST_DAY.length] : undefined;
          if (!step) return null;
          return (
            <Oracle title={step.title} text={step.text} next={step.next}
              {...(step.wait ? { waiting: step.waiting ?? '' } : { onNext: () => advance(guide + 1) })}
              onSkip={() => advance(GUIDE_DONE)} />
          );
        })()}
      </div>

      {me.pending && !panel && (
        <div className="pending-relic">
          <div style={{ fontSize: 13 }}>You found <b>{me.pending.artifact.name}</b> at {me.pending.regionName}. What becomes of the ruin?</div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
            {me.day >= 2 ? (
              <>
                <button className="btn btn-small btn-gold" disabled={busy} onClick={() => void decide('claim')}>Claim as Shrine</button>
                <button className="btn btn-small" disabled={busy} onClick={() => void decide('leave')}>Leave it</button>
                <button className="btn btn-small btn-violet" disabled={busy} onClick={() => void decide('destroy')}>Destroy</button>
              </>
            ) : (
              <button className="btn btn-small btn-gold" disabled={busy} onClick={() => void decide('leave')}>Keep the relic</button>
            )}
          </div>
        </div>
      )}
      <div className="daybar">
        <span className="left">
          {me.ready ? <>Day ended{me.decree ? ' · your wish waits for the leap' : ''}. History leaps at 14:00 UTC.</>
            : fading ? <>You are fading. {me.canReturn ? 'Whisper to a wild people or a ruin to return.' : `Dig up your ruins or gain ${Math.max(0, 5 - me.remembrance)} Remembrance to return.`}</>
            : <>{playsLeft > 0 ? `${playsLeft} card${playsLeft === 1 ? '' : 's'}` : 'No cards'} · {me.digsLeft} dig{me.digsLeft === 1 ? '' : 's'} left today</>}
        </span>
        {!me.ready && (
          <button className={`btn btn-small ${guide === 4 || allDone ? 'btn-gold' : ''} ${guide === 4 ? 'guide-glow' : ''}`} onClick={() => setPanel({ kind: 'endday' })}>End day</button>
        )}
        {me.ready && <button className="btn btn-small" onClick={() => setPanel({ kind: 'end' })}>Share</button>}
      </div>

      <div className={`tray ${guide === 2 ? 'guide-glow' : ''}`}>
        {me.hand.map((h) => {
          const def = CARDS[h.id];
          const used = me.played.includes(h.id) || playsLeft <= 0 || me.ready;
          return (
            <button key={h.id} className={`card ${selected === h.id ? 'selected' : ''} ${used ? 'used' : ''}`} disabled={busy || used}
              onClick={() => pickCard(h.id)} aria-label={`${def.name}, ${h.cost} Trust`}>
              <img className="frame" src={art.cardFrame} alt="" draggable={false} />
              <img className="illus" src={art.card(h.id)} alt="" draggable={false} />
              <span className="cost" style={{ color: h.cost > me.trust ? 'var(--vermilion)' : undefined }}>{h.cost}</span>
              <span className="name">{def.name}</span>
              <span className="eff">{def.effect}</span>
            </button>
          );
        })}
      </div>

      {panel?.kind === 'menu' && (
        <Sheet onClose={() => setPanel(null)} title={me.asc.name}>
          <div className="muted" style={{ fontSize: 13, marginTop: -2, marginBottom: 6 }}>{me.asc.epithet}</div>
          {([
            { show: true, icon: 'people' as const, label: 'Your people', sub: 'Your Ascendant, people, relics and scripture', go: () => setPanel({ kind: 'me' }) },
            { show: true, icon: 'chronicle' as const, label: 'Your story', sub: 'Everything that happened since you arrived', go: () => setPanel({ kind: 'story' }) },
            { show: !!chron && livedALeap, icon: 'chronicle' as const, label: 'Chronicle', sub: 'What happened in the last leap', go: () => setPanel({ kind: 'chronicle' }) },
            { show: me.day >= 2, icon: 'prophecy' as const, label: 'Prophecy', sub: me.prophecy ? `You foresaw: ${me.prophecy}` : 'Guess how far history leaps next', go: () => setPanel({ kind: 'prophecy' }) },
            { show: !!me.champion || me.day >= 3, icon: 'old-one' as const, label: me.champion ? me.champion.name : 'Champion', sub: me.champion ? 'Your Chosen: bless and command them' : 'Raise a Chosen for your bloodline', go: () => setPanel({ kind: 'champion' }) },
            { show: true, icon: 'library' as const, label: 'Library', sub: 'The history of the world, champions and leaderboards', go: () => setPanel({ kind: 'library', tab: 'annals' }) },
          ]).filter((r) => r.show).map((r) => (
            <button key={r.label} className="menu-row" onClick={r.go}>
              <Icon name={r.icon} size={24} />
              <span>{r.label}<small>{r.sub}</small></span>
            </button>
          ))}
          {guide >= GUIDE_DONE && (
            <button className="btn btn-ghost btn-small" style={{ marginTop: 8 }} onClick={() => { setGuide(me.day >= 2 ? FIRST_DAY.length : 0); setPanel(null); }}>Show the guide again</button>
          )}
        </Sheet>
      )}
      {panel?.kind === 'envoy-offer' && (() => {
        const o = me.envoys.find((e) => e.id === panel.id);
        if (!o) return <Sheet onClose={() => setPanel(null)} title="The envoy has gone"><div className="muted">They left before you answered.</div></Sheet>;
        const answer = async (accept: boolean) => {
          setBusy(true);
          try {
            toast(await post<string>('/api/envoy', { id: o.id, accept }));
            setPanel(null);
            await reload();
          } catch (e) {
            toast((e as Error).message);
          } finally {
            setBusy(false);
          }
        };
        return (
          <Sheet onClose={() => setPanel(null)} title={`An envoy from ${o.from}`}>
            <div className="muted" style={{ fontSize: 13 }}>{o.from}, {o.fromTitle} · a neighbouring kingdom</div>
            <div style={{ fontSize: 15, margin: '10px 0' }}>{o.text}</div>
            <div className="muted" style={{ fontSize: 12, marginBottom: 10 }}>
              {o.leapsLeft > 0 ? `They will wait ${o.leapsLeft} more day${o.leapsLeft === 1 ? '' : 's'}.` : 'They leave at the next leap.'}
              {o.kind === 'tribute' ? ' Ignoring them counts as refusing.' : ''}
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button className="btn btn-gold" disabled={busy || me.ready || o.cost > me.trust} onClick={() => answer(true)}>{o.acceptLabel}</button>
              <button className="btn" disabled={busy || me.ready} onClick={() => answer(false)}>{o.refuseLabel}</button>
            </div>
            {o.cost > me.trust && <div className="violet" style={{ fontSize: 12, marginTop: 6 }}>You have only {me.trust} Trust.</div>}
            {me.ready && <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>You have ended your day; answer tomorrow.</div>}
          </Sheet>
        );
      })()}
      {panel?.kind === 'story' && <StorySheet name={me.asc.name} onClose={() => setPanel(null)} />}
      {panel?.kind === 'chronicle' && chron && (
        <ChronicleSheet c={chron} season={state.season} me={me} onClose={closeChronicle}
          openAnnals={() => { storage.set(seenKey, '1'); setPanel({ kind: 'library', tab: 'annals' }); }} onPledged={() => void reload()} />
      )}
      {panel?.kind === 'region' && region && (
        <RegionSheet r={region} state={state} onClose={() => setPanel(null)} onDig={() => setPanel({ kind: 'dig', id: region.id })}
          canPlay={regionPlay} onPlay={() => selected && void play(selected, region.id)} reload={reload} />
      )}
      {panel?.kind === 'dig' && region && <DigSheet region={region} me={me} onClose={() => setPanel(null)} reload={reload} />}
      {panel?.kind === 'prophecy' && <ProphecySheet me={me} onClose={() => setPanel(null)} reload={reload} />}
      {panel?.kind === 'me' && <AscendantSheet me={me} onClose={() => setPanel(null)} reload={reload} openLibrary={() => setPanel({ kind: 'library', tab: 'boards' })} />}
      {panel?.kind === 'end' && <EndCard state={state} onClose={() => setPanel(null)} />}
      {panel?.kind === 'envoy' && (
        <EnvoySheet state={state} onClose={() => { setPanel(null); setSelected(null); }} onSend={(to, text) => void play('envoy', null, { to, text })} />
      )}
      {panel?.kind === 'champion' && <ChampionSheet state={state} onClose={() => setPanel(null)} reload={reload} openHall={() => setPanel({ kind: 'library', tab: 'champions' })} />}
      {panel?.kind === 'endday' && <EndDaySheet state={state} onClose={() => setPanel(null)} reload={reload} openShare={() => setPanel({ kind: 'end' })} />}
      {panel?.kind === 'library' && <LibrarySheet start={panel.tab} me={me} onClose={() => setPanel(null)} reload={reload} />}
    </div>
  );
};
