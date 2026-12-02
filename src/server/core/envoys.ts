// Answering envoys from Old One kingdoms. Local and instant: no AI involved.
import { answerOffer } from '../../shared/sim/diplomacy';
import { makeCtx } from '../../shared/sim/engine';
import type { Session } from './game';
import { assertAwake, requireJoined } from './game';
import { GameError, K, appendLog, appendStory, getNum, getSalt, mutateWorld } from './store';

export const answerEnvoy = async (s: Session, offerId: string, accept: boolean) => {
  const { w, p, asc } = await requireJoined(s);
  assertAwake(w, p);
  const trust = await getNum(K.trust, asc.id);
  const salt = await getSalt();
  const line = await mutateWorld((mw) => {
    const c = makeCtx(mw, `${salt}:envoy:${offerId}`, { [asc.id]: trust });
    let text: string;
    try {
      text = answerOffer(c, asc.id, offerId, accept);
    } catch (e) {
      throw new GameError(e instanceof Error ? e.message : 'That envoy has already gone.');
    }
    return {
      result: text,
      ops: async (tx) => {
        for (const [k, v] of Object.entries(c.trustDelta)) if (Math.round(v)) await tx.hIncrBy(K.trust, k, Math.round(v));
        for (const [k, v] of Object.entries(c.remDelta)) if (Math.round(v)) await tx.hIncrBy(K.rem, k, Math.round(v));
      },
    };
  });
  await appendStory(asc.id, [line]);
  if (asc.civId) await appendLog(K.book(asc.civId), [`Year ${w.year.toLocaleString('en-US')}. ${line}`], 100_000_000 + w.leap * 1000 + 900);
  return line;
};
