import { useEffect, useState } from 'react';
import type { LogPage } from '../../shared/api';
import { getJson } from '../api';
import { Sheet } from './Sheet';

const PAGE = 40;

/** A player's own history, from the first choice in the Cradle onward. */
export const StorySheet = ({ onClose, name }: { onClose: () => void; name: string }) => {
  const [page, setPage] = useState(0);
  const [log, setLog] = useState<LogPage | null>(null);
  useEffect(() => {
    getJson<LogPage>(`/api/story?page=${page}`).then(setLog).catch(() => setLog({ total: 0, lines: [], title: 'Your story' }));
  }, [page]);
  const pages = log ? Math.max(1, Math.ceil(log.total / PAGE)) : 1;
  return (
    <Sheet onClose={onClose} title={`The story of ${name}`}>
      <div className="muted" style={{ fontSize: 13, marginBottom: 6 }}>Everything that happened to you and your people, from the day you arrived.</div>
      {!log && <div className="muted">Unrolling the scroll…</div>}
      {log && log.lines.length === 0 && <div className="muted">Your story has not begun yet.</div>}
      {log?.lines.map((l, i) => (
        <div key={`${page}-${i}`} className={l.text.startsWith('Year ') ? 'story-year display' : 'story-line'}>{l.text}</div>
      ))}
      {log && pages > 1 && (
        <div style={{ display: 'flex', gap: 8, marginTop: 10, alignItems: 'center' }}>
          <button className="btn btn-small" disabled={page === 0} onClick={() => { setLog(null); setPage((p) => p - 1); }}>Earlier</button>
          <span className="muted" style={{ fontSize: 12 }}>{page + 1} / {pages}</span>
          <button className="btn btn-small" disabled={page + 1 >= pages} onClick={() => { setLog(null); setPage((p) => p + 1); }}>Later</button>
        </div>
      )}
    </Sheet>
  );
};
