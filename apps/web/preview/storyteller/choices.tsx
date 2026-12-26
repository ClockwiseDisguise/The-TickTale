import { useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowLeft, ArrowRight, Check } from 'lucide-react';
import { ActionFrame } from '../../src/features/game/night/ActionFrame';
import { ChoiceResultCard } from '../../src/features/game/night/NightInformation';
import { RoleName } from '../../src/features/game/text/GameText';
import { roleById } from '../../src/shared/roles/catalog';
import { hostSnapshot, targetAction } from '../../test/fixtures/snapshots';
import '../../src/styles/app.css';
import '../../src/styles/full-fonts.css';
import '../../src/features/single-player/single-player.css';
import '../../src/features/single-player/live-storytelling/presentation.css';
import './choices.css';

// Read-only examples. Only the viewport and page within the example change.
const samples = {
  Kazali: { prompt: '请选择 3 名玩家，并为每人指定不同的爪牙角色。', rows: [
    [3, 'Organgrinder'], [6, 'Boomdandy'], [12, 'Vizier'],
  ] },
  Juggler: { prompt: '请记录本次公开猜测，最多 5 组。', rows: [
    [2, 'Washerwoman'], [3, 'Chef'], [6, 'Imp'], [6, 'Poisoner'], [12, 'Soldier'],
  ] },
  Snitch: { prompt: '请为每名爪牙选择 3 个不在场的善良角色。', rows: [
    [3, 'Chef', 'Monk', 'Soldier'], [6, 'Empath', 'Monk', 'Soldier'], [12, 'Washerwoman', 'Chef', 'Noble'],
  ] },
  Plaguedoctor: { prompt: '请选择一个爪牙能力。', rows: [[0, 'Baron']] },
} as const;
const replacements = { prompt: '男爵可使至多 2 名玩家变为外来者。请依次指定。', rows: [
  [3, 'Saint'], [6, 'Butler'],
] } as const;
const names = ['望舒', '青禾', '小满', '飞鸟', '山月', '阿岚', '木棉', '桂圆', '余晖', '白露', '小北', '长安'];
const snapshot = hostSnapshot();
snapshot.seats = names.map((name, index) => ({ ...snapshot.seats[0]!, id: 's' + (index + 1),
  number: index + 1, playerId: 'p' + (index + 1), name }));
const recipients: Record<number, string> = { 3: 'Poisoner', 6: 'Witch', 12: 'Assassin' };
const receipts = { Kazali: '角色分配结果', Juggler: '公开猜测', Snitch: '各爪牙获知的伪装角色' };
type Example = keyof typeof samples;

function Comparison() {
  const [role, setRole] = useState<Example>('Kazali');
  const [compact, setCompact] = useState(false);
  const [second, setSecond] = useState(false);
  const [review, setReview] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const { rows, prompt } = second ? replacements : samples[role];
  useLayoutEffect(() => {
    const region = root.current!.querySelector<HTMLElement>('.action-shell__choice')!;
    region.tabIndex = 0;
    region.setAttribute('role', 'region');
    region.setAttribute('aria-label', '选择区域');
    region.scrollTop = 0;
  }, [role, compact, second]);
  const plague = role === 'Plaguedoctor';
  const detail = role === 'Snitch';
  return <main className="choice-study single-player-layout" data-live="true">
    <div ref={root} className="game-app" data-phase={role === 'Juggler' ? 'day' : 'night'} data-sky="night">
      <div className="study-column">
        <nav aria-label="查看角色样例">{(Object.keys(samples) as Example[]).map(key =>
          <button key={key} aria-pressed={key === role} onClick={() => { setRole(key); setSecond(false); setReview(false); }}>
            {roleById(key)?.name}</button>)}</nav>
        <div className="study-options">
          <span>排版预览　·　{plague ? (second ? '第 2 张 / 共 2 张' : '第 1 张 / 共 2 张') : rows.length + ' 组'}</span>
          {role === 'Kazali' && <label><input type="checkbox" checked={compact} onChange={e => setCompact(e.target.checked)} />对照紧凑版</label>}
        </div>
        <ActionFrame key={role} action={targetAction(role)} snapshot={snapshot}
          description={review && role !== 'Plaguedoctor' ? receipts[role] : prompt}
          className={role === 'Kazali' && compact ? 'study-compact' : detail ? 'study-scroll study-batches' : 'study-scroll'}
          footer={plague
            ? <button className="button button--primary" onClick={() => setSecond(!second)}>{second ? <><ArrowLeft size={16} />查看第一张</> : <>查看第二张<ArrowRight size={16} /></>}</button>
            : <button className="button button--primary" onClick={() => setReview(!review)}>
              {review ? <><ArrowLeft size={16} />返回样例</> : <><Check size={16} />{detail ? '确认告知' : role === 'Juggler' ? '记录声明' : '确认选择'}</>}
            </button>}>
          <div className={role === 'Kazali' && compact ? 'role-assignment-rows' : 'study-rows'}>
            {rows.map(([seat, ...roles], index) => <div className="information-plan__slot-row" key={index}>
              {detail && <div className="study-recipient"><span>{seat}号 {names[seat - 1]}</span><RoleName id={recipients[seat]!} /></div>}
              <ChoiceResultCard seats={snapshot.seats} playerIds={seat && !detail ? ['s' + seat] : []} roleIds={roles}
                label={'第 ' + (index + 1) + ' 组'} />
            </div>)}
          </div>
        </ActionFrame>
        <p className="study-note" role="status">{review ? '已在样例中确认，未写入对局。' : '固定样例，可在选择区滚动。不会写入对局。'}</p>
      </div>
    </div>
  </main>;
}

createRoot(document.getElementById('root')!).render(<Comparison />);
