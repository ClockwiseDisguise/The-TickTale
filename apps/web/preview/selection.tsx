import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { SeatRing } from '../src/features/game/seats/SeatRing';
import { ScriptInfo } from '../src/features/game/room/ScriptInfo';
import { ChoiceResultCard } from '../src/features/game/night/NightInformation';
import type { Selection } from '../src/features/game/selection/types';
import { hostSnapshot } from '../test/fixtures/snapshots';
import '../src/styles/base.css';
import '../src/features/game/game.css';
import '../src/styles/fonts.css';
import '../src/styles/atmosphere.css';
import '../src/features/game/night/night-actions.css';
import '../src/styles/layouts/index.css';
import './selection.css';

const snapshot = hostSnapshot();
const seats = snapshot.seats.slice(0, 6).map(seat => seat.id);
const roles = snapshot.roles.filter(role => role.team === 'townsfolk' || role.team === 'outsider').map(role => role.icon);
const scenes = [
  { label: '选两名玩家', kind: 'players', count: 2, eligible: seats },
  { label: '选一名玩家', kind: 'players', count: 1, eligible: seats },
  { label: '选三个伪装角色', kind: 'roles', count: 3, eligible: roles },
  { label: '选一个角色', kind: 'roles', count: 1, eligible: roles },
] as const;
const noop = () => {};
function name(id: string) {
  const seat = snapshot.seats.find(seat => seat.id === id);
  return seat ? seat.number + '号 ' + seat.name : snapshot.roles.find(role => role.icon === id)?.name ?? id;
}
function Preview() {
  const [sceneIndex, setScene] = useState(0);
  const scene = scenes[sceneIndex]!;
  const [tab, setTab] = useState<Selection['kind']>('players');
  const [style, setStyle] = useState('solid');
  const [answers, setAnswers] = useState<Record<number, string[]>>({});
  const [submitted, setSubmitted] = useState<Record<number, string[]>>({});
  const [draft, setDraft] = useState<string[] | null>([]);
  const [initialPicks, setInitialPicks] = useState<string[] | undefined>();
  const [fullHint, setFullHint] = useState(false);
  const active = draft !== null;
  const picks = answers[sceneIndex] ?? [];
  const ready = picks.length === scene.count;
  const selection: Selection | null = draft && { ...scene, title: scene.label, selected: draft, complete: noop };
  function start(index: number) {
    setScene(index);
    setTab(scenes[index]!.kind);
    setInitialPicks(answers[index]);
    setDraft(answers[index] ?? []);
    setFullHint(false);
  }
  function cancel() {
    setAnswers(previous => {
      const next = { ...previous };
      if (initialPicks) next[sceneIndex] = initialPicks;
      else delete next[sceneIndex];
      return next;
    });
    setDraft(null);
    setFullHint(false);
  }
  function pick(id: string) {
    if (!draft || !scene.eligible.includes(id)) return;
    setFullHint(false);
    let next: string[];
    if (draft.includes(id)) next = draft.filter(value => value !== id);
    else if (scene.count === 1) next = [id];
    else if (draft.length < scene.count) next = [...draft, id];
    else { setFullHint(true); return; }
    setDraft(next);
    setAnswers(previous => ({ ...previous, [sceneIndex]: next }));
  }
  const numbers = (draft ?? []).map((id, index) => {
    const seat = snapshot.seats.find(seat => seat.id === id);
    const selector = seat ? '.game-seat[aria-label^="' + seat.number + '号，"]' : '.script-role[aria-label^="' + name(id) + '："]';
    return '.preview[data-style="number"] ' + selector + ' { --pick-number: "' + (index + 1) + '"; }';
  }).join('\n');
  return <main className="game-app preview" data-style={style}>
    <style>{numbers}</style>
    <header><h1>选择交互体验</h1>
      <div className="preview-controls">
        <label>体验场景<select value={sceneIndex} onChange={e => start(Number(e.target.value))}>{scenes.map((item, i) => <option key={item.label} value={i}>{item.label}</option>)}</select></label>
        <label>已选样式<select value={style} onChange={e => setStyle(e.target.value)}>
          <option value="solid">实线轮廓</option><option value="number">编号角标</option><option value="names">顶部名单</option>
        </select></label>
      </div>
    </header>
    <div className="preview-workspace"><section className="preview-panel">
      <div className="game-tabs preview-tabs" role="tablist" aria-label="对局展示">
        {(['players','roles'] as const).map(kind => <button key={kind} role="tab" aria-selected={tab === kind} className={tab === kind ? 'is-active' : ''} disabled={active && tab !== kind} onClick={() => setTab(kind)}>{kind === 'players' ? '对局状态' : '剧本信息'}</button>)}
      </div>
      <div className="preview-banner">
        <div aria-live="polite"><strong>{active || !picks.length ? scene.label : '已选择'}</strong><small>{active ? '已选 ' + draft.length + ' / ' + scene.count : picks.map(name).join('、') || '尚未选择'}
        {active && style === 'names' && draft.length > 0 && ' · ' + draft.map(name).join('、')}
        {active && fullHint && style !== 'solid' && ' · 再点一个已选项可将它移除'}</small></div>
        {active ? <button className="button button--ghost" onClick={cancel}>取消</button> : <button className="button button--primary" onClick={() => start(sceneIndex)}>重新选择</button>}
      </div>
      <div className="preview-content" role="tabpanel">
        {tab === 'players' ? <SeatRing snapshot={snapshot} selection={selection} onChoose={pick} onSeat={noop} onManage={noop} now={0} />
          : <ScriptInfo snapshot={snapshot} selection={selection} choose={pick} />}
      </div>
    </section>
      <aside className="preview-review">
        <h2>选择结果</h2>
        <div className="preview-review__result" aria-live="polite">{picks.length
          ? <ChoiceResultCard playerIds={scene.kind === 'players' ? picks : []} roleIds={scene.kind === 'roles' ? picks : []} seats={snapshot.seats} label="当前选择" />
          : <p>尚未选择</p>}</div>
        <button className="button button--primary" disabled={!ready || submitted[sceneIndex] === answers[sceneIndex]}
          onClick={() => { setSubmitted({ ...submitted, [sceneIndex]: answers[sceneIndex]! }); setDraft(null); }}>
          {answers[sceneIndex] && submitted[sceneIndex] === answers[sceneIndex] ? '已提交' : '提交'}
        </button>
      </aside>
    </div>
  </main>;
}
createRoot(document.getElementById('root')!).render(<Preview />);
