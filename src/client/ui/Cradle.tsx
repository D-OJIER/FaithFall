import { useMemo, useState } from 'react';
import type { CradleView } from '../../shared/api';
import { FIRST_LEAP_YEARS, SPECIES } from '../../shared/sim/data';
import { post, toast } from '../api';
import { HexMap } from './HexMap';
import { art } from '../art';
import { fmtPeople } from './hex';
import { ChampionCard } from './Champions';

const BEATS = [
  { beat: 'bless', title: 'Bless', card: 'Bless Harvest', text: 'Your people are hungry. Tap the glowing land to bless their harvest.', why: 'Blessings feed your people, and fed people grow.', target: 0 },
  { beat: 'dig', title: 'Dig', card: 'Dig the ruin', text: 'Old stones lie beside you. Dig into the ruin.', why: 'Every ruin holds the relics of a people that fell before yours.', target: 1 },
  { beat: 'whisper', title: 'Whisper', card: 'Whisper', text: 'A wild village lives next door. Whisper to them.', why: 'Peoples who come to believe in you join your land.', target: 2 },
  { beat: 'ward', title: 'Ward', card: 'Ward', text: 'A darkness creeps toward your home. Ward the Cradle.', why: 'A sickness called the Corruption spreads through the world. Wards keep it out.', target: 0 },
] as const;

export const Cradle = ({ cradle, reload }: { cradle: CradleView; reload: () => Promise<void> }) => {
  const [busy, setBusy] = useState(false);
  const [picked, setLanding] = useState<number | null>(null);
  const landing = picked ?? cradle.landings[0]?.id ?? null;
  const [showAll, setShowAll] = useState(false);
  const scripture = '';
  const [decree, setDecree] = useState('');
  const decreeOk = decree.replace(/[^a-z]/gi, '').length >= 8;
  const asc = cradle.asc;
  const ascMap = useMemo(() => new Map([[asc.id, asc]]), [asc]);
  const beat = BEATS[cradle.stage];
  const sp = SPECIES[asc.species];

  const act = async () => {
    if (!beat) return;
    setBusy(true);
    try {
      await post('/api/cradle/step', { beat: beat.beat });
      await reload();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const century = async () => {
    if (!decreeOk) return;
    setBusy(true);
    try {
      await post('/api/cradle/step', { beat: 'century', decree });
      await reload();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const chooseInterlude = async (option: string) => {
    setBusy(true);
    try {
      const r = await post<{ chosen: string }>('/api/cradle/choose', { option });
      toast(`You chose: ${r.chosen}.`);
      await reload();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const ascend = async () => {
    if (landing === null) return;
    setBusy(true);
    try {
      await post('/api/ascend', { region: landing, scripture });
      await reload();
    } catch (e) {
      // the landing may have been taken: refresh the list and pick again
      toast((e as Error).message);
      setLanding(null);
      await reload();
      setBusy(false);
    }
  };

  return (
    <div className="app parchment-bg">
      <div className="topbar">
        <span className="display" style={{ fontWeight: 'bold' }}>The Cradle</span>
        <img src={art.species(asc.species)} width={28} height={28} alt="" />
        <span style={{ flex: 1 }} />
        <span className="stat">People {fmtPeople(cradle.people)}</span>
      </div>
      <div className="muted" style={{ fontSize: 12, textAlign: 'center', padding: '2px 10px 0' }}>Your people’s home: {sp.cradle}</div>
      <div style={{ display: 'flex', gap: 4, padding: '6px 10px', justifyContent: 'center', flexWrap: 'wrap' }}>
        {['Bless', 'Dig', 'Whisper', 'Ward', 'Decree', 'Ascend'].map((t, i) => (
          <span key={t} className={`step ${i < cradle.stage ? 'done' : ''}`} style={{ fontWeight: i === cradle.stage ? 'bold' : undefined }}>{t}</span>
        ))}
      </div>
      <div style={{ flex: 1, minHeight: 180, position: 'relative' }}>
        <HexMap regions={cradle.regions} ascendants={ascMap} me={asc.id} compact
          highlight={beat ? new Set([beat.target]) : new Set()} onTap={(id) => beat && id === beat.target && !busy && void act()} />
      </div>
      <div className="panel" style={{ margin: 10, padding: 12, maxHeight: cradle.stage >= 4 ? '62%' : undefined, overflowY: 'auto' }}>
        {cradle.relic && cradle.stage === 2 && (
          <div className="fade-in" style={{ marginBottom: 8, padding: 8, border: '1.5px solid var(--gold)', borderRadius: 6 }}>
            <div className="display" style={{ fontSize: 16, display: 'flex', alignItems: 'center', gap: 6 }}><img src={art.dig('artifact')} width={40} height={40} alt="" /> {cradle.relic.name}</div>
            <div style={{ fontSize: 12 }}>Made by {cradle.relic.civName}. Inscribed: <i>“{cradle.relic.inscription}”</i></div>
          </div>
        )}
        {beat ? (
          <>
            <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start', marginBottom: 8 }}>
              <img src={art.logo('app-icon')} width={36} height={36} alt="" style={{ flex: 'none' }} />
              <div>
                <div className="display" style={{ fontSize: 17 }}>{beat.title}</div>
                <div style={{ fontSize: 14 }}>{beat.text}</div>
                <div className="muted" style={{ fontSize: 13, marginTop: 2 }}>{beat.why}</div>
              </div>
            </div>
            <button className="btn btn-gold" disabled={busy} onClick={act}>{beat.card}</button>
          </>
        ) : cradle.stage === 4 ? (
          <>
            <div className="display" style={{ fontSize: 17 }}>Your first decree</div>
            <div style={{ fontSize: 14 }}>
              Before your people leave the Cradle, speak to them. Your words become their <b>Legacy</b>, a trait that is theirs alone,
              and then <b>{FIRST_LEAP_YEARS} years</b> will pass so you can see what your words have done.
            </div>
            <div className="muted" style={{ fontSize: 12, margin: '6px 0' }}>
              For example: “I choose the black horned lizard as our champion and bless him with everything.” · “Till every field, and let no one go hungry.” · “Guard the old stones and remember the dead.”
            </div>
            <textarea className="text" rows={3} maxLength={200} value={decree} placeholder="Speak to your people (required)" onChange={(e) => setDecree(e.target.value)} />
            <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>
              Your words are read once to shape your people{cradle.aiEnabled ? '; they are sent, without your username, to an AI service to interpret them' : ''}.
            </div>
            <button className="btn btn-gold" style={{ marginTop: 8 }} disabled={busy || !decreeOk} onClick={century}>
              {busy ? 'A century passes…' : `Let ${FIRST_LEAP_YEARS} years pass`}
            </button>
          </>
        ) : (
          <>
            {cradle.firstLeap && <FirstLeap f={cradle.firstLeap} />}
            <div className="display" style={{ fontSize: 17, marginTop: 10 }}>Ascend</div>
            <div style={{ fontSize: 13, marginBottom: 6 }}>Your people leave the Cradle for the shared world, where other Ascendants live. This is the best place for them; for 3 days no one can harm them.</div>
            {cradle.landings.length === 0 && (
              <div className="muted">No landing is open right now. <button className="btn btn-small" onClick={() => void reload()}>Look again</button></div>
            )}
            {(showAll ? cradle.landings : cradle.landings.filter((l) => l.id === landing)).map((l) => (
              <label key={l.id} className="list-row" style={{ cursor: 'pointer' }}>
                <input type="radio" checked={landing === l.id} onChange={() => setLanding(l.id)} />
                <span><b>{l.name}</b> <span className="muted">({l.terrain})</span><br /><span style={{ fontSize: 12 }}>{l.note}</span></span>
              </label>
            ))}
            {!showAll && cradle.landings.length > 1 && (
              <button className="btn btn-ghost btn-small" style={{ paddingLeft: 0 }} onClick={() => setShowAll(true)}>Choose another place</button>
            )}
            <div style={{ marginTop: 8 }}>
              <button className="btn btn-gold" disabled={busy || landing === null} onClick={ascend}>Ascend</button>
            </div>
          </>
        )}
      </div>
      {cradle.interlude && (
        <>
          <div className="sheet-backdrop" />
          <div className="interlude fade-in" role="dialog" aria-label={cradle.interlude.title}>
            <div className="display" style={{ fontSize: 19 }}>{cradle.interlude.title}</div>
            <div style={{ fontSize: 14, margin: '6px 0 10px' }}>{cradle.interlude.story}</div>
            <div style={{ display: 'grid', gap: 6 }}>
              {cradle.interlude.options.map((o) => (
                <button key={o.id} className="btn interlude-option" disabled={busy} onClick={() => chooseInterlude(o.id)}>
                  <b>{o.label}</b>
                  <span>{o.hint}</span>
                </button>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
};

const Row = ({ label, a, b, suffix = '' }: { label: string; a: number; b: number; suffix?: string }) => {
  const d = Math.round((b - a) * 10) / 10;
  return (
    <tr>
      <td>{label}</td>
      <td style={{ textAlign: 'right' }}>{a}{suffix}</td>
      <td style={{ textAlign: 'right' }}><b>{b}{suffix}</b></td>
      <td style={{ textAlign: 'right', color: d > 0 ? 'var(--verdigris)' : d < 0 ? 'var(--vermilion)' : 'var(--ink-faded)' }}>{d > 0 ? '+' : ''}{d}{suffix}</td>
    </tr>
  );
};

/** The first time-skip's results: what the decree did over a century. */
const FirstLeap = ({ f }: { f: NonNullable<CradleView['firstLeap']> }) => (
  <div className="fade-in">
    <div className="leap-banner" style={{ fontSize: 20 }}><b>{f.years} years</b> have passed</div>
    <div style={{ textAlign: 'center', fontSize: 13 }}>You decreed: <i>“{f.decree}”</i></div>
    <div style={{ margin: '8px 0', padding: 10, border: '1.5px solid var(--gold-edge)', borderRadius: 6 }}>
      <div className="smallcaps" style={{ fontSize: 12, color: 'var(--gold-edge)' }}>Your people’s Legacy</div>
      <div className="display" style={{ fontSize: 18 }}>{f.legacy.name}</div>
      {f.title && <div style={{ fontSize: 13, marginTop: 4 }}>And you shall be known as <b className="display" style={{ fontSize: 15 }}>{f.title}</b>.</div>}
      <div style={{ fontSize: 13 }}><i>{f.legacy.text}</i></div>
      <div style={{ fontSize: 13, marginTop: 2 }}><b>{f.legacyText}</b>, for as long as your people endure.</div>
    </div>
    <div style={{ fontSize: 14 }}>{f.story}</div>
    <table style={{ width: '100%', fontSize: 13, marginTop: 8, borderCollapse: 'collapse' }}>
      <thead><tr className="muted"><th style={{ textAlign: 'left' }}></th><th style={{ textAlign: 'right' }}>Before</th><th style={{ textAlign: 'right' }}>After</th><th style={{ textAlign: 'right' }}>Change</th></tr></thead>
      <tbody>
        <Row label="People (thousands)" a={f.before.people} b={f.after.people} />
        <Row label="Lands" a={f.before.regions} b={f.after.regions} />
        <Row label="Devoted to you" a={f.before.devoted} b={f.after.devoted} suffix="%" />
      </tbody>
    </table>
    {f.headlines.length > 0 && (
      <div style={{ marginTop: 8 }}>
        {f.headlines.map((h) => <div key={h} className="headline" style={{ fontSize: 13 }}>{h}</div>)}
      </div>
    )}
    {f.champion && (
      <div style={{ marginTop: 8 }}>
        <div className="smallcaps" style={{ fontSize: 12 }}>As the century closed, your people raised a Chosen</div>
        <ChampionCard ch={f.champion} />
      </div>
    )}
    <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
      In the shared world, history leaps like this once a day. Your Legacy{f.champion ? ' and your Chosen' : ''} go with you.
    </div>
  </div>
);
