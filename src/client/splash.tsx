import './index.css';

import { context, requestExpandedMode } from '@devvit/web/client';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { ChroniclePostData, DailySummary } from '../shared/api';

/** The post's stored Chronicle, used until (or if) the live summary cannot be fetched. */
const readPostData = (): ChroniclePostData | null => {
  const d = context.postData;
  if (!d || typeof d !== 'object' || !('headlines' in d) || !Array.isArray(d.headlines)) return null;
  const pick = (k: string) => (d as Record<string, unknown>)[k];
  return {
    leap: Number(pick('leap') ?? 0),
    year: Number(pick('year') ?? 0),
    leapName: String(pick('leapName') ?? ''),
    years: Number(pick('years') ?? 0),
    headlines: d.headlines.map(String).slice(0, 2),
    evil: null,
    omen: typeof pick('omen') === 'string' ? String(pick('omen')) : null,
  };
};

const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

export const Splash = () => {
  const fallback = readPostData();
  const [s, setS] = useState<DailySummary | null>(null);
  useEffect(() => {
    fetch('/api/summary')
      .then((r) => (r.ok ? (r.json() as Promise<DailySummary>) : null))
      .then((d) => d && setS(d))
      .catch(() => undefined);
  }, []);

  const year = s?.year ?? fallback?.year ?? 0;
  const years = s?.years ?? fallback?.years ?? 0;
  const leapName = s?.leapName ?? fallback?.leapName ?? '';
  const heads = s?.headlines ?? fallback?.headlines ?? [];
  const you = s?.you ?? null;
  const joined = !!you;
  const button = joined ? (you.doneToday ? 'Look at the world' : 'Continue your story') : s?.stage && s.stage !== 'new' ? 'Continue your journey' : 'Begin';

  return (
    <div className="splash parchment-bg">
      <div className="splash-head">
        <img src="/art/logo/wordmark.svg" alt="Faithfall" className="splash-logo" />
        {year > 0 && <span className="splash-year display">Year {year.toLocaleString('en-US')}</span>}
      </div>

      <div className="splash-body">
        {years > 0 && (
          <div className="splash-leap display"><b>{leapName}</b> passed: {years} years</div>
        )}

        {you ? (
          <div className="splash-card">
            <div className="display" style={{ fontSize: 16 }}>{you.civName.replace(/^the /, 'The ')}</div>
            {you.fading ? (
              <div className="violet">Your people have fallen. You are fading, but you can return.</div>
            ) : (
              <div className="splash-stats">
                <span>{you.people}k people{you.peopleDelta !== null && you.peopleDelta !== 0 ? <i> ({signed(you.peopleDelta)}k)</i> : null}</span>
                <span>{you.lands} land{you.lands === 1 ? '' : 's'}{you.landsDelta ? <i> ({signed(you.landsDelta)})</i> : null}</span>
                {you.champion && <span>{you.champion.alive ? `Champion: ${you.champion.name}` : `${you.champion.name} has died`}</span>}
              </div>
            )}
            {you.wish && <div className="splash-wish">Your wish: <i>“{you.wish.decree}”</i><br />{you.wish.story}</div>}
            {you.envoys.length > 0 && <div className="splash-wish"><b>✉ An envoy from {you.envoys[0]} waits for your answer.</b></div>}
            {!you.wish && you.line && <div className="splash-wish">{you.line}</div>}
          </div>
        ) : (
          <div className="splash-intro">
            Every Redditor is an Ascendant. Guide a people through history, one day and one leap at a time.
          </div>
        )}

        {heads.length > 0 && (
          <div className="splash-world">
            <div className="smallcaps muted" style={{ fontSize: 12 }}>In the world</div>
            {heads.map((h) => <div key={h} className="splash-headline">{h}</div>)}
          </div>
        )}
        {s?.evil && (
          <div className="splash-evil">
            {s.evil.name}: {s.evil.hp} / {s.evil.maxHp}
            <div className="bar"><div style={{ width: `${(s.evil.hp / Math.max(1, s.evil.maxHp)) * 100}%`, background: 'var(--corruption)' }} /></div>
          </div>
        )}
        {!s?.evil && (s?.omen ?? fallback?.omen) && <div className="omen">“{s?.omen ?? fallback?.omen}”</div>}
      </div>

      <button className="btn btn-gold splash-go" onClick={(e) => requestExpandedMode(e.nativeEvent, 'game')}>{button}</button>
    </div>
  );
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Splash />
  </StrictMode>
);
