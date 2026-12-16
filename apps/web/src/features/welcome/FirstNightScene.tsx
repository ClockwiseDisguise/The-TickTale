import { useEffect, useId, useRef, useState } from 'react';
import './welcome-scene.css';

export type NightStage = 'dusk' | 'night' | 'dawn';

const stageText = { dusk: '黄昏。', night: '入夜。', dawn: '天亮。' };

function reducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** 与 CSS 的 --welcome-bell 同源；读不到时按 760ms 兜底，测试与减少动态都靠它。 */
function bellDelay(el: HTMLElement | null): number {
  if (reducedMotion()) return 0;
  const raw = el ? getComputedStyle(el).getPropertyValue('--welcome-bell').trim() : '';
  let ms = parseFloat(raw);
  if (!Number.isFinite(ms)) return 800;
  if (!raw.endsWith('ms') && raw.endsWith('s')) ms *= 1000;
  return ms + 40;
}

export function FirstNightScene({ stage, onAdvance }: { stage: NightStage; onAdvance(next: NightStage): void }) {
  const sceneRef = useRef<HTMLDivElement>(null);
  const timer = useRef<number | null>(null);
  const [struck, setStruck] = useState(0);
  const id = useId();
  const [pair, setPair] = useState<string>();
  const [nominee, setNominee] = useState<number>();
  const [vote, setVote] = useState<boolean>();
  const suspects = pair === '2、7' ? [2, 7] : [3, 5];

  useEffect(() => () => { if (timer.current !== null) window.clearTimeout(timer.current); }, []);

  function strike() {
    if (struck > 0) return;
    setStruck(1);
    timer.current = window.setTimeout(() => onAdvance('night'), bellDelay(sceneRef.current));
  }

  const text = stageText[stage];

  return <div className="welcome-scene" data-stage={stage} ref={sceneRef}>
    <div className="welcome-scene__sky" aria-hidden="true" />
    <div className="welcome-scene__night" aria-hidden="true" />
    <div className="welcome-scene__dawn">
      <p className="welcome-panel__lead">模拟对局 · 7 人存活 · 你是 1 号占卜师</p>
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
      {stage === 'dusk' && <p>敲钟入夜，试着用你的能力找出恶魔。</p>}
      {stage === 'night' && <p>{pair
        ? `你查验了 ${pair} 号。说书人回答“是”。其中可能有恶魔，也可能有被当作恶魔的善良玩家。`
        : '选择一组玩家，查验其中是否有恶魔。'}</p>}
      {stage === 'dawn' && <>
        <p className="welcome-scene__quote">睁眼讨论，找出潜藏在人群中的恶魔。</p>
        <p>{!nominee ? `你查验的两人都自称善良。你要提名谁？`
          : vote === undefined ? `${nominee} 号已被提名。已有 3 票，处决需要 4 票。你是最后一位投票者。`
          : vote ? `4 票，达到门槛。今天没有其他提名，${nominee} 号被处决。`
          : '只有 3 票，未达门槛。今天没有其他提名，无人被处决。'}</p>
      </>}
    </div>
    <div className="welcome-scene__actions">
      {stage === 'dusk' && <button type="button" className="button button--primary" onClick={strike} disabled={struck > 0}>敲响钟声</button>}
      {stage === 'night' && (!pair ? ['2、7', '3、5'].map(value =>
        <button type="button" className="button" key={value} onClick={() => setPair(value)}>查验 {value} 号</button>)
        : <button type="button" className="button button--primary" onClick={() => onAdvance('dawn')}>迎接天亮</button>)}
      {stage === 'dawn' && (!nominee ? suspects.map(number =>
        <button type="button" className="button" key={number} onClick={() => setNominee(number)}>提名 {number} 号</button>)
        : vote === undefined ? <>
          <button type="button" className="button button--primary" onClick={() => setVote(true)}>举手</button>
          <button type="button" className="button" onClick={() => setVote(false)}>不举手</button>
        </> : <button type="button" className="button" onClick={() => {
          setPair(undefined);
          setNominee(undefined);
          setVote(undefined);
          setStruck(0);
          onAdvance('dusk');
        }}>再练一次</button>)}
    </div>
  </div>;
}
