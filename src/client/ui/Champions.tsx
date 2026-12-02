import { useEffect, useState } from 'react';
import type { MeView, PublicChampion, StateResponse } from '../../shared/api';
import { SPECIES } from '../../shared/sim/data';
import { getJson, post, toast } from '../api';
import { art } from '../art';
import { Sheet } from './Sheet';

const STATS = ['might', 'wisdom', 'kindness', 'faith', 'cunning'] as const;
const STAT_LABEL: Record<(typeof STATS)[number], string> = { might: 'Might', wisdom: 'Wisdom', kindness: 'Kindness', faith: 'Faith', cunning: 'Cunning' };
const TRAIT_NAME: Record<string, string> = {
  fireborn: 'Fireborn', oathkeeper: 'Oathkeeper', seer: 'Seer', ironblood: 'Ironblood', 'silver-tongued': 'Silver-Tongued', cursed: 'Cursed',
  'kind-hearted': 'Kind-hearted', ambitious: 'Ambitious', craven: 'Craven', zealous: 'Zealous', treacherous: 'Treacherous',
  prodigy: 'Prodigy', wanderer: 'Wanderer', melancholic: 'Melancholic',
};
const ORDERS = [
  { id: 'quest', name: 'Quest', text: 'Fight the Corruption at a region, or wound the Evil One at its lair', needs: 'any' },
  { id: 'pilgrimage', name: 'Pilgrimage', text: 'Walk to a wild people and speed their conversion', needs: 'wild' },
  { id: 'defend', name: 'Defend', text: 'Guard home: +20 Might against raids and Corruption', needs: null },
  { id: 'expedition', name: 'Expedition', text: 'Reveal 2 fogged regions (they may be lost)', needs: null },
] as const;

/** A champion's record: everyone may see it; unrevealed traits and potential show as ???. */
export const ChampionCard = ({ ch, compact }: { ch: PublicChampion; compact?: boolean }) => (
  <div className="panel" style={{ padding: 10, marginBottom: 8, opacity: ch.alive ? 1 : 0.7 }}>
    <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
      <img src={art.species(ch.species)} width={compact ? 34 : 46} height={compact ? 34 : 46} alt="" />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="display" style={{ fontSize: compact ? 15 : 18 }}>
          {ch.name}{ch.epithet ? <span className="muted">, {ch.epithet}</span> : null}
        </div>
        <div className="muted" style={{ fontSize: 12 }}>
          {ch.line === 'hero' ? 'Hero' : 'Saint'} of {ch.ascendantName}{ch.isBot ? ' (Old One)' : ''} · generation {ch.generation} · {SPECIES[ch.species].name}
          {ch.description ? ` · ${ch.description}` : ''}
        </div>
        <div className="muted" style={{ fontSize: 12 }}>
          {ch.alive ? `Age ${ch.age} of about ${ch.lifespan}` : `Died aged ${ch.age}`}
        </div>
      </div>
    </div>
    <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr auto', gap: '2px 8px', alignItems: 'center', marginTop: 6, fontSize: 13 }}>
      {STATS.map((s) => (
        <StatRow key={s} label={STAT_LABEL[s]} value={ch.stats[s]} cap={ch.potential} />
      ))}
    </div>
    <div style={{ fontSize: 12, marginTop: 6 }}>
      Potential: <b>{ch.potential ?? '???'}</b> · Traits:{' '}
      {ch.traits.length ? ch.traits.map((t) => <span key={t} className="chip">{TRAIT_NAME[t] ?? t}</span>) : <span className="muted">none known</span>}
      {ch.hiddenCount > 0 && <span className="chip" title="Hidden natures, revealed by deeds and blessings">??? ×{ch.hiddenCount}</span>}
    </div>
    {!compact && ch.deeds.length > 0 && (
      <div style={{ fontSize: 12, marginTop: 6 }}>
        {ch.deeds.slice(-4).map((d, i) => <div key={i} className="muted">· {d}</div>)}
      </div>
    )}
  </div>
);

const StatRow = ({ label, value, cap }: { label: string; value: number; cap: number | null }) => (
  <>
    <span>{label}</span>
    <div className="bar" style={{ position: 'relative' }}>
      <div style={{ width: `${value}%`, background: 'var(--gold)' }} />
      {cap !== null && <span style={{ position: 'absolute', left: `${cap}%`, top: -2, bottom: -2, width: 2, background: 'var(--vermilion)' }} title="Potential" />}
    </div>
    <b style={{ minWidth: 22, textAlign: 'right' }}>{value}</b>
  </>
);

/** Your bloodline: raise, bless and order your champion. Local and instant; no AI involved. */
export const ChampionSheet = ({ state, onClose, reload, openHall }: { state: StateResponse; onClose: () => void; reload: () => Promise<void>; openHall: () => void }) => {
  const me = state.me as MeView;
  const ch = me.champion;
  const [line, setLine] = useState<'hero' | 'saint'>('hero');
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [focus, setFocus] = useState<string[]>([]);
  const [target, setTarget] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const run = async (path: string, body: object) => {
    setBusy(true);
    try {
      const r = await post<{ text?: string; champion?: string; cost?: number }>(path, body);
      toast(r?.text ?? (r?.champion ? `${r.champion} is your Chosen.` : 'Done.'));
      await reload();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const costs = me.championCosts;
  const visible = state.world.regions.filter((r) => !r.fog);
  return (
    <Sheet onClose={onClose} title="Your bloodline">
      {me.ready && <div className="violet" style={{ fontSize: 13, marginBottom: 6 }}>You have ended your day. Your champion awaits the time-skip.</div>}
      {ch ? (
        <>
          <ChampionCard ch={ch} />
          <h3>Bless</h3>
          <div style={{ fontSize: 13 }}>Pour Trust into {ch.name}. Stats rise toward their potential; hidden natures may surface.</div>
          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', margin: '6px 0' }}>
            {STATS.map((s) => (
              <button key={s} className={`btn btn-small ${focus.includes(s) ? 'btn-gold' : ''}`}
                onClick={() => setFocus((f) => (f.includes(s) ? f.filter((x) => x !== s) : [...f, s].slice(-3)))}>{STAT_LABEL[s]}</button>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            {[1, 2, 3].map((k) => (
              <button key={k} className="btn btn-small" disabled={busy || me.ready || me.trust < costs.bless[k - 1]!}
                onClick={() => run('/api/champion/bless', { intensity: k, focus })}>
                {k === 1 ? 'Bless' : k === 2 ? 'Greatly' : 'With everything'} ({costs.bless[k - 1]})
              </button>
            ))}
          </div>
          <h3>Orders for the next time-skip</h3>
          {ch.order ? (
            <div style={{ fontSize: 13 }}>{ch.name} is set to <b>{ch.order}</b>.</div>
          ) : (
            <>
              <select className="text" value={target} onChange={(e) => setTarget(e.target.value)} style={{ marginBottom: 6 }}>
                <option value="">Target region (for Quest / Pilgrimage)…</option>
                {visible.filter((r) => r.corruption !== 0 || (r.owner === 'wild' && r.people > 0) || r.owner === 'hollow' || r.id === state.season?.lairRegion).map((r) => (
                  <option key={r.id} value={r.id}>{r.name}{r.id === state.season?.lairRegion ? ' (the Evil One’s lair)' : r.owner === 'wild' ? ' (wild people)' : r.corruption ? ' (sickness)' : ''}</option>
                ))}
              </select>
              {ORDERS.map((o) => (
                <div key={o.id} className="list-row">
                  <span style={{ flex: 1, fontSize: 13 }}><b>{o.name}</b>: {o.text}</span>
                  <button className="btn btn-small" disabled={busy || me.ready || (o.needs !== null && !target) || me.trust < (costs.orders?.[o.id] ?? 999)}
                    onClick={() => run('/api/champion/order', { order: o.id, target: target ? Number(target) : null })}>
                    {costs.orders?.[o.id] ?? '?'}
                  </button>
                </div>
              ))}
            </>
          )}
        </>
      ) : (
        <>
          <div style={{ fontSize: 14 }}>
            Found a bloodline. Your Chosen is mortal: they grow, show their hidden nature, die, and pass the line to an heir.
          </div>
          {me.canRaise ? (
            <div className="muted" style={{ marginTop: 6 }}>{me.canRaise}</div>
          ) : (
            <>
              <div style={{ display: 'flex', gap: 6, margin: '8px 0' }}>
                <button className={`btn btn-small ${line === 'hero' ? 'btn-gold' : ''}`} onClick={() => setLine('hero')}>Hero (war, defence)</button>
                <button className={`btn btn-small ${line === 'saint' ? 'btn-gold' : ''}`} onClick={() => setLine('saint')}>Saint (faith, healing)</button>
              </div>
              <input className="text" maxLength={24} placeholder="Name (optional)" value={name} onChange={(e) => setName(e.target.value)} />
              <input className="text" maxLength={60} placeholder="Who are they? e.g. a black horned lizard" value={desc} onChange={(e) => setDesc(e.target.value)} style={{ marginTop: 6 }} />
              <button className="btn btn-gold" style={{ marginTop: 8 }} disabled={busy || me.ready || me.trust < costs.raise}
                onClick={() => run('/api/champion/raise', { line, name, description: desc })}>
                Raise your Chosen ({costs.raise} Trust)
              </button>
            </>
          )}
        </>
      )}
      <div style={{ marginTop: 12 }}>
        <button className="btn btn-small" onClick={openHall}>Hall of Champions</button>
      </div>
    </Sheet>
  );
};

/** Every champion of every bloodline, visible to all. */
export const HallOfChampions = () => {
  const [list, setList] = useState<PublicChampion[] | null>(null);
  const [showDead, setShowDead] = useState(false);
  useEffect(() => {
    getJson<PublicChampion[]>('/api/champions').then(setList).catch(() => setList([]));
  }, []);
  if (!list) return <div className="muted">Calling the roll…</div>;
  const shown = list.filter((c) => showDead || c.alive);
  return (
    <>
      <div style={{ fontSize: 13, marginBottom: 6 }}>
        Every Chosen of every bloodline. Hidden natures and potential show as ??? until deeds reveal them.
      </div>
      <label style={{ fontSize: 13 }}><input type="checkbox" checked={showDead} onChange={(e) => setShowDead(e.target.checked)} /> Show the dead</label>
      {shown.length === 0 && <div className="muted">No champions yet.</div>}
      {shown.map((c) => <ChampionCard key={c.id} ch={c} compact />)}
    </>
  );
};

/** End the day: interactions close, and an optional decree waits for the time-skip. */
export const EndDaySheet = ({ state, onClose, reload, openShare }: { state: StateResponse; onClose: () => void; reload: () => Promise<void>; openShare: () => void }) => {
  const me = state.me as MeView;
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const end = async () => {
    setBusy(true);
    try {
      await post('/api/end-day', { text });
      toast('Your day is ended. The time-skip will carry your words.');
      await reload();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (me.ready) {
    return (
      <Sheet onClose={onClose} title="Awaiting the time-skip">
        {me.decree ? (
          <div>Your decree: <i>“{me.decree}”</i></div>
        ) : (
          <div className="muted">You left no decree.</div>
        )}
        <div style={{ fontSize: 13, marginTop: 6 }}>It will be read when history leaps forward at 14:00 UTC. See what came of it in tomorrow’s Chronicle.</div>
        <button className="btn btn-gold" style={{ marginTop: 10 }} onClick={openShare}>Share your myth</button>
      </Sheet>
    );
  }
  return (
    <Sheet onClose={onClose} title="End your day">
      <div style={{ fontSize: 14 }}>
        When you have done enough, end your day. You may leave one decree in your own words for the time-skip, such as
        <i> “I choose the black horned lizard as my champion and bless him with everything.”</i>
      </div>
      <textarea className="text" rows={3} maxLength={200} value={text} placeholder="Your decree (optional, 200 characters)" onChange={(e) => setText(e.target.value)} style={{ marginTop: 8 }} />
      <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>
        At the time-skip your decree is turned into one allowed action (raise, bless or command your champion) and paid in Trust.
        {me.aiEnabled ? ' Its words are sent, without your username, to an AI service (OpenRouter) to interpret them.' : ''}
        {' '}After ending your day you cannot play more cards or dig until the next day.
      </div>
      <button className="btn btn-gold" style={{ marginTop: 8 }} disabled={busy} onClick={end}>End my day</button>
    </Sheet>
  );
};
