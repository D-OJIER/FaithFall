import { art } from '../art';

/** The Oracle: one short message at a time, at the bottom of the screen. */
export const Oracle = ({ title, text, next, onNext, onSkip, waiting }: {
  title: string;
  text: string;
  next?: string | undefined;
  onNext?: () => void;
  onSkip?: () => void;
  /** Shown instead of a button while the Oracle waits for the player to act. */
  waiting?: string;
}) => (
  <div className="oracle fade-in" role="status">
    <img src={art.logo('app-icon')} width={40} height={40} alt="" className="oracle-face" />
    <div style={{ flex: 1, minWidth: 0 }}>
      <div className="display oracle-title">{title}</div>
      <div className="oracle-text">{text}</div>
      <div className="oracle-actions">
        {waiting && <span className="oracle-wait">{waiting}</span>}
        {onNext && <button className="btn btn-gold btn-small" onClick={onNext}>{next ?? 'Next'}</button>}
        {onSkip && <button className="btn btn-ghost btn-small oracle-skip" onClick={onSkip}>Skip the guide</button>}
      </div>
    </div>
  </div>
);
