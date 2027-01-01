import { useCopy } from '../../shared/i18n';
import { useEffect, useId, useRef, useState } from 'react';
import { prefersReducedMotion } from '../../shared/motionPreference';
import './welcome-scene.css';

export type NightStage = 'dusk' | 'night' | 'dawn';

const pairs = [[2, 7], [3, 5]] as const;

/** 与 CSS 的 --welcome-bell 同源；读不到时按 760ms 兜底，测试与减少动态都靠它。 */
function bellDelay(el: HTMLElement | null): number {
  if (prefersReducedMotion()) return 0;
  const raw = el ? getComputedStyle(el).getPropertyValue('--welcome-bell').trim() : '';
  let ms = parseFloat(raw);
  if (!Number.isFinite(ms)) return 800;
  if (!raw.endsWith('ms') && raw.endsWith('s')) ms *= 1000;
  return ms + 40;
}

export function FirstNightScene({ stage, onAdvance }: { stage: NightStage; onAdvance(next: NightStage): void }) {
  const { lesson } = useCopy();
  const sceneRef = useRef<HTMLDivElement>(null);
  const timer = useRef<number | null>(null);
  const [struck, setStruck] = useState(0);
  const id = useId();
  const [pair, setPair] = useState<typeof pairs[number]>();
  const [nominee, setNominee] = useState<number>();
  const [vote, setVote] = useState<boolean>();

  useEffect(() => () => { if (timer.current !== null) window.clearTimeout(timer.current); }, []);

  function strike() {
    if (struck > 0) return;
    setStruck(1);
    timer.current = window.setTimeout(() => onAdvance('night'), bellDelay(sceneRef.current));
  }

  const text = lesson[stage];

  return <div className="welcome-scene" data-stage={stage} ref={sceneRef}>
    <div className="welcome-scene__sky" aria-hidden="true" />
    <div className="welcome-scene__night" aria-hidden="true" />
    <div className="welcome-scene__dawn">
      <p className="welcome-panel__lead">{lesson.intro}</p>
    </div>
    <div className="welcome-scene__glow" aria-hidden="true" />
    <div className={`welcome-bell${struck > 0 ? ' is-struck' : ''}`} aria-hidden="true">
      {struck > 0 && <>
        <span key={`${struck}-a`} className="welcome-bell__wave" />
        <span key={`${struck}-b`} className="welcome-bell__wave welcome-bell__wave--late" />
      </>}
      <svg className="welcome-bell__svg" viewBox="0 0 120 170" focusable="false">
        <defs>
          <linearGradient id={`${id}-bell`} x1="0" y1="0" x2="1" y2="1">
            <stop stopColor="#ffe4a5" />
            <stop offset=".55" stopColor="#e0b56b" />
            <stop offset="1" stopColor="#8a6a38" />
          </linearGradient>
        </defs>
        <path d="M60 14a7 7 0 0 1 7 7c0 2-1 4-2 5 15 6 24 21 24 38v30l9 13c2 3 0 7-4 7H26c-4 0-6-4-4-7l9-13V64c0-17 9-32 24-38-1-1-2-3-2-5a7 7 0 0 1 7-7Z" fill={`url(#${id}-bell)`} />
        <circle cx="60" cy="124" r="7" fill="#c7a56a" />
        <path d="M60 16V5" stroke="#c7a56a" strokeWidth="4" strokeLinecap="round" fill="none" />
      </svg>
    </div>
    <svg className="welcome-scene__orb" viewBox="0 0 200 200" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={`${id}-sun`} x1="0" y1="1" x2=".85" y2="0"><stop stopColor="#e56857" /><stop offset=".7" stopColor="#f6ad42" /><stop offset="1" stopColor="#ffdc83" /></linearGradient>
        <linearGradient id={`${id}-moon`} x1="0" y1="1" x2=".8" y2="0"><stop stopColor="#858cdb" /><stop offset=".7" stopColor="#a9d0ef" /><stop offset="1" stopColor="#deedf7" /></linearGradient>
        <mask id={`${id}-phase`} maskUnits="userSpaceOnUse" x="0" y="0" width="200" height="200">
          <circle cx="100" cy="100" r="96" fill="white" />
          <circle className="welcome-scene__cutout" cx="145" cy="54" r="80" fill="black" />
        </mask>
      </defs>
      <g mask={`url(#${id}-phase)`}>
        <circle cx="100" cy="100" r="96" fill={`url(#${id}-sun)`} />
        <circle className="welcome-scene__moon" cx="100" cy="100" r="96" fill={`url(#${id}-moon)`} />
      </g>
    </svg>
    <div className="welcome-scene__caption" role="status" aria-live="polite">
      <strong>{text}</strong>
      {stage === 'dusk' && <p>{lesson.start}</p>}
      {stage === 'night' && <p>{pair
        ? lesson.yes(lesson.pair(pair[0], pair[1]))
        : lesson.choose}</p>}
      {stage === 'dawn' && <>
        <p className="welcome-scene__quote">{lesson.wake}</p>
        <p>{!nominee ? lesson.who
          : vote === undefined ? lesson.nominated(nominee)
          : vote ? lesson.executed(nominee)
          : lesson.noExecution}</p>
      </>}
    </div>
    <div className="welcome-scene__actions">
      {stage === 'dusk' && <button type="button" className="button button--primary" onClick={strike} disabled={struck > 0}>{lesson.ring}</button>}
      {stage === 'night' && (!pair ? pairs.map(value =>
        <button type="button" className="button" key={value[0]} onClick={() => setPair(value)}>{lesson.check(lesson.pair(value[0], value[1]))}</button>)
        : <button type="button" className="button button--primary" onClick={() => onAdvance('dawn')}>{lesson.day}</button>)}
      {stage === 'dawn' && (!nominee ? (pair ?? pairs[1]).map(number =>
        <button type="button" className="button" key={number} onClick={() => setNominee(number)}>{lesson.nominate(number)}</button>)
        : vote === undefined ? <>
          <button type="button" className="button button--primary" onClick={() => setVote(true)}>{lesson.raise}</button>
          <button type="button" className="button" onClick={() => setVote(false)}>{lesson.abstain}</button>
        </> : <button type="button" className="button" onClick={() => {
          setPair(undefined);
          setNominee(undefined);
          setVote(undefined);
          setStruck(0);
          onAdvance('dusk');
        }}>{lesson.restart}</button>)}
    </div>
  </div>;
}
