import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Volume2, VolumeX } from 'lucide-react';
import './prologue.css';

const chapters = [
  { name: '身份', line: '每个人都有身份，却未必说出真相。' },
  { name: '昼夜', line: '黑夜藏匿秘密，白昼审判谎言。' },
  { name: '死亡', line: '死亡并非终点，你仍有最后一票。' },
];

function Tower() {
  return <svg className="prologue-tower" viewBox="0 0 400 400" aria-hidden="true">
    <defs>
      <linearGradient id="tower-stone">
        <stop stopColor="#101932"/><stop offset=".48" stopColor="#35405a"/><stop offset=".51" stopColor="#121b32"/><stop offset="1" stopColor="#050c1a"/>
      </linearGradient>
      <radialGradient id="tower-moon" cx=".35" cy=".24" r=".8">
        <stop stopColor="#fff7da"/><stop offset=".67" stopColor="#b2c8dc"/><stop offset="1" stopColor="#617ba6"/>
      </radialGradient>
    </defs>
    <g stroke="#f3d59a" fill="none">
      <circle cx="200" cy="200" r="155" opacity=".32"/>
      <circle cx="200" cy="200" r="136" opacity=".5" strokeDasharray="1 6" strokeWidth="4"/>
      <circle cx="200" cy="200" r="113" strokeWidth=".6"/>
      <circle cx="200" cy="200" r="106" fill="url(#tower-moon)" stroke="none"/>
      {Array.from({length: 12}, (_, i) => <path key={i} transform={`rotate(${30*i} 200 200)`} d="M200 38v17m-3-10 3-5 3 5-3 5Z" />)}
    </g>
    <g stroke="#a69172" fill="url(#tower-stone)" strokeLinejoin="round">
      {[-1,1].map(side => <g key={side} transform={`translate(200 0) scale(${side} 1)`}>
        <path d="M25 311v-85l30-30 38 60 13-8 24 38-16 29Z"/>
        <path d="M52 303V187l13-48 13 48v123ZM47 191l18-52 18 52ZM86 309v-61l12-29 12 29v62Z"/>
        <path stroke="#ffce7b" strokeWidth="3" d="M61 206v19m8-19v19m29 35v13M60 254v16m9-16v16"/>
      </g>)}
      <path d="M156 310V152h88v158ZM147 151Q194 92 200 26q6 66 53 125Z"/>
      <path d="M172 148 200 43l28 105M200 22v125m-7-109h14M149 153h102v7H149zM152 244h96v6h-96z"/>
      <path d="M165 161v149m70-149v149M173 252v52m54-52v52"/>
      <circle cx="200" cy="201" r="33" fill="#ffe4a8"/>
      <circle cx="200" cy="201" r="28" fill="none" stroke="#533b2b" strokeDasharray="2 12.66" strokeWidth="6"/>
      <path d="M186 187l14 14 8-21" fill="none" stroke="#372433" strokeWidth="3"/>
      <path d="M180 310v-33q0-12 20-23 20 11 20 23v33Z" fill="#ffebbf"/>
      <path className="tower-door" d="M180 310v-33q0-12 20-23v56Z"/>
      <path className="tower-door tower-door--right" d="M220 310v-33q0-12-20-23v56Z"/>
      <path d="M63 303l117 7h40l117-7-50 24-16 22-25-8-46 43-30-33-26 6-29-28Z"/>
      <path d="M180 310l-36 47m76-47 26 31m-68-24h45m-51 8h58m-68 10h75m-82 9h67" fill="none"/>
    </g>
  </svg>;
}

function Vignette({ chapter }: { chapter: number }) {
  return <svg className="prologue-print" viewBox="0 0 320 240" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
    <circle cx="160" cy="120" r="103" strokeDasharray="1 6"/>
    <circle cx="160" cy="120" r="95" opacity=".4"/>
    {chapter === 0 && <>
      <path stroke="#ec7975" d="M104 106Q57 71 77 22q5 39 70 42M216 106q47-35 27-84-5 39-70 42"/>
      <g className="print-mask">
        <path fill="#101729" d="M73 74q45-31 87 0 42-31 87 0l-17 68-38 20-32 35-32-35-38-20Z"/>
        <path fill="currentColor" d="M96 97q39 0 47 32-37 0-47-32m128 0q-39 0-47 32 37 0 47-32"/>
        <path d="M160 90l-9 54 9 12 9-12Z"/>
      </g>
      <path d="M46 198h24m-18 0v-55h12v55m-6-60q-12-5 3-28-3 14 3 19Z" fill="#ffcf79"/>
    </>}
    {chapter === 1 && <>
      <g className="print-sky">
        <circle cx="100" cy="120" r="23" fill="#ffd28a"/>
        {Array.from({length:12},(_,i)=><path key={i} transform={`rotate(${30*i} 100 120)`} d="M100 91v-8"/>)}
        <path d="M235 96a26 26 0 1 0 0 48q-32-24 0-48" fill="currentColor"/>
      </g>
      <path fill="#0b1121" d="M32 160l51-34 22 16 34-29 21-55 21 55 26 32 26-16 55 31-128 58Z"/>
      <path d="M139 113h42v67h-42Zm21 0v67M70 171h46m88 0h46m-151 16h122M142 198h36"/>
    </>}
    {chapter === 2 && <>
      <path d="M50 180q110 30 220 0M76 199q84 20 168 0M84 186v-56a36 36 0 0 1 72 0v60M120 115v46m-16-30h32"/>
      <g className="print-ghost" fill="#172339">
        <path d="M176 163q15-24 12-61a30 30 0 0 1 60 0q0 47 14 61l-24-10-19 13-22-13Z"/>
        <path strokeWidth="5" d="M209 97v10m16-10v10"/>
        <path fill="#ffcf79" d="M166 103l-16-23 16-23 16 23Z"/>
      </g>
    </>}
  </svg>;
}

function chime() {
  if (!window.AudioContext) return;
  const audio = new AudioContext();
  const now = audio.currentTime;
  [220, 440, 594, 914].forEach((frequency, i) => {
    const tone = audio.createOscillator();
    const gain = audio.createGain();
    tone.frequency.value = frequency;
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(.06 / (i + 1), now + .015);
    gain.gain.exponentialRampToValueAtTime(.0001, now + 2.4);
    tone.connect(gain).connect(audio.destination);
    if (!i) tone.onended = () => void audio.close();
    tone.start(now);
    tone.stop(now + 2.5);
  });
}

export function Prologue({ onEnter, onSkip, firstVisit }: {
  onEnter(): void; onSkip(): void; firstVisit: boolean;
}) {
  const [active, setActive] = useState<number | null>(null);
  const [seen, setSeen] = useState<number[]>([]);
  const [muted, setMuted] = useState(false);
  const [entering, setEntering] = useState(false);
  const points = useRef<(HTMLButtonElement | null)[]>([]);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const lastPoint = useRef<number | null>(null);
  useEffect(() => {
    if (active !== null) lastPoint.current = active;
    else if (!entering && lastPoint.current !== null) points.current[lastPoint.current]?.focus();
  }, [active, entering]);

  function close() {
    if (active === null) return;
    setActive(null);
    const visited = seen.includes(active) ? seen : [...seen, active];
    setSeen(visited);
    if (visited.length < chapters.length) return;
    setEntering(true);
    if (!muted) { try { chime(); } catch { /* 音频不可用时仍允许入座。 */ } }
    timer.current = window.setTimeout(onEnter, window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 0 : 1350);
  }

  return <section className="prologue" data-entering={entering}>
    <div className="prologue-content" inert={active !== null || entering}>
      <h1 className="welcome-panel__title" tabIndex={-1}>欢迎来到钟楼。</h1>
      <p>5–15 名玩家 · 1 名说书人 · 约 30–60 分钟</p>
      <div className="prologue-map">
        <Tower />
        {chapters.map(({ name }, i) => <button type="button" key={name}
          ref={node => { points.current[i] = node; }}
          className="prologue-star" data-seen={seen.includes(i)}
          aria-label={name + (seen.includes(i) ? '，已探索' : '')}
          onClick={() => setActive(i)}><span aria-hidden="true">✦</span>{name}</button>)}
      </div>
      <p role="status">点击星光，探索钟楼的秘密　{seen.length} / 3</p>
      <div className="prologue-actions">
        <button type="button" className="text-button" onClick={onSkip}>{firstVisit ? '跳过向导' : '进入大厅'}</button>
        <button type="button" className="button button--primary" onClick={onEnter}>开始向导<ArrowRight size={16}/></button>
        <button type="button" className="text-button" aria-label={muted ? '开启钟声' : '关闭钟声'} onClick={() => setMuted(!muted)}>
          {muted ? <VolumeX size={18}/> : <Volume2 size={18}/>}
        </button>
      </div>
    </div>
    {active !== null && <button type="button" className="prologue-story" autoFocus onClick={close}
      onKeyDown={event => { if (event.key === 'Escape') close(); }}>
      <Vignette chapter={active}/>
      <strong>{chapters[active]!.line}</strong>
      <span>{seen.length === 2 && !seen.includes(active) ? '敲钟入座' : '返回钟楼'}</span>
    </button>}
  </section>;
}
