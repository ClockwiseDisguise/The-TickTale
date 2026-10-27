import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { Check, ChevronDown, CircleHelp, Moon, Settings2, Skull, Sun, WifiOff, X } from 'lucide-react';
import { CATEGORY_NAMES, ROLES, roleById, scriptById } from './catalog';
import type { Role } from './catalog';
import { baseDistribution } from './rules';
import type { Category } from './rules';
import type { RoomSnapshot, Seat } from './model';
import { isStoryteller } from './model';

export interface Selection {
  kind: 'players' | 'roles'; eligible: string[]; count: number; selected: string[]; title: string;
  complete(ids: string[]): void;
}
export type BeginSelection = (request: Omit<Selection, 'selected'>) => void;
const missingIcons = new Set(['Savant', 'Artist', 'Juggler', 'Sage', 'Sweetheart', 'Barber', 'Klutz', 'Mutant', 'Witch', 'Cerenovus', 'Pithag', 'Eviltwin', 'Fanggu', 'Vigormortis', 'Nodashii', 'Vortox', 'Mathematician', 'Towncrier', 'Oracle', 'Seamstress']);
export function RoleIcon({ role, size = 48 }: { role?: Role; size?: number }) {
  const [failed, setFailed] = useState('');
  return <span className={`role-icon role-icon--${role?.category ?? 'unknown'}`} style={{ width: size, height: size }}>
    {role && !missingIcons.has(role.id) && failed !== role.id
      ? <img src={role.icon} alt="" onError={() => setFailed(role.id)} />
      : <span aria-hidden="true">{role?.name.slice(0, 1) ?? <CircleHelp size={size / 2} />}</span>}
  </span>;
}
export function Clock({ deadline, now, paused, label }: { deadline?: number; now: number; paused?: boolean; label?: string }) {
  const seconds = deadline ? Math.max(0, Math.ceil((deadline - now) / 1000)) : null;
  return <div className={`game-clock ${seconds !== null && seconds <= 10 ? 'game-clock--urgent' : ''}`}><span>{label ?? '剩余时间'}</span><strong>{paused ? '已暂停' : seconds === null ? '— : —' : `${Math.floor(seconds / 60).toString().padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}`}</strong></div>;
}
export const phaseLabel = (snapshot: RoomSnapshot) => snapshot.phase === 'setup' ? '准备阶段' : snapshot.phase === 'night' ? `第 ${snapshot.round} 夜` : snapshot.phase === 'finished' ? '对局结算' : `第 ${snapshot.round} 天`;
function seatPositions(count: number, width: number, height: number): CSSProperties[] {
  // Equal arc lengths keep neighboring seats apart on tall, narrow mobile rings.
  const segments = 720;
  const lengths = [0];
  let previous = { x: 0, y: -height * .39 };
  for (let index = 1; index <= segments; index++) {
    const angle = index / segments * Math.PI * 2 - Math.PI / 2;
    const point = { x: Math.cos(angle) * width * .4, y: Math.sin(angle) * height * .39 };
    lengths.push(lengths[index - 1]! + Math.hypot(point.x - previous.x, point.y - previous.y));
    previous = point;
  }
  return Array.from({ length: count }, (_, index) => {
    const target = lengths[segments]! * index / count;
    let segment = 1;
    while (segment < segments && lengths[segment]! < target) segment++;
    const fraction = (target - lengths[segment - 1]!) / (lengths[segment]! - lengths[segment - 1]!);
    const angle = (segment - 1 + fraction) / segments * Math.PI * 2 - Math.PI / 2;
    return { left: `${50 + Math.cos(angle) * 40}%`, top: `${50 + Math.sin(angle) * 39}%` };
  });
}
export function SelectionBanner({ selection, cancel }: { selection: Selection; cancel(): void }) {
  return <div className="selection-banner" role="status"><span><strong>{selection.title}</strong><small>已选择 {selection.selected.length} / {selection.count} · 点击高亮项</small></span><button className="button button--ghost" onClick={cancel}><X size={16} />取消</button></div>;
}
export function SeatRing({ snapshot, selection, onChoose, onSeat, onManage, now }: {
  snapshot: RoomSnapshot; selection: Selection | null; onChoose(id: string): void; onSeat(seat: Seat): void; onManage(seat: Seat): void; now: number;
}) {
  const [settings, setSettings] = useState(false); const [avatars, setAvatars] = useState(true);
  const ringRef = useRef<HTMLDivElement>(null);
  const [ringSize, setRingSize] = useState({ width: 500, height: 500 });
  useEffect(() => {
    const ring = ringRef.current;
    if (!ring) return;
    const observer = new ResizeObserver(entries => {
      const bounds = entries[0]?.contentRect;
      if (bounds) setRingSize({ width: bounds.width, height: bounds.height });
    });
    observer.observe(ring);
    return () => observer.disconnect();
  }, []);
  const positions = useMemo(() => seatPositions(snapshot.seats.length, ringSize.width, ringSize.height), [snapshot.seats.length, ringSize.width, ringSize.height]);
  const host = isStoryteller(snapshot); const living = snapshot.seats.filter(seat => seat.playerId && seat.alive).length;
  const action = snapshot.myAction; const queue = host ? snapshot.queue : [];
  const votingId = snapshot.nomination?.order[snapshot.nomination.cursor];
  return <div className={`table-view table-view--${snapshot.phase}`}>
    <div className="table-status"><div><h2>{phaseLabel(snapshot)}</h2><p>{scriptById(snapshot.scriptId)?.name ?? '等待选择剧本'}</p></div><Clock deadline={host ? queue.find(a => a.status === 'active')?.deadline ?? snapshot.deadline : action?.deadline ?? snapshot.deadline} now={now} paused={snapshot.paused} /></div>
    <div className="table-metrics"><span>座位 <b>{snapshot.seats.length}</b></span><span>已落座 <b>{snapshot.seats.filter(s => s.playerId).length}</b></span><span>存活 <b>{living}</b></span><span>剩余死亡票 <b>{snapshot.seats.filter(s => s.playerId && !s.alive && !s.deadVoteUsed).length}</b></span></div>
    <div ref={ringRef} className={`seat-ring${snapshot.seats.length >= 12 ? ' seat-ring--dense' : ''}`} aria-label="顺时针座位圆环">
      <div className="seat-ring__orbit" /><div className="seat-ring__orbit seat-ring__orbit--inner" />
      <div className="table-config"><button className="icon-button" aria-label="座位显示设置" aria-expanded={settings} onClick={() => setSettings(!settings)}><Settings2 size={18} /></button>{settings && <label className="table-config__popover"><input type="checkbox" checked={avatars} onChange={event => setAvatars(event.target.checked)} />显示玩家头像</label>}</div>
      <div className="seat-ring__center">{snapshot.phase === 'night' ? <Moon size={34} strokeWidth={1} /> : snapshot.phase === 'day' ? <Sun size={36} strokeWidth={1} /> : <img src="/icon.webp" alt="" />}<span className="seat-ring__chapter">{snapshot.phase === 'setup' ? '故事将从这里开始' : snapshot.phase === 'night' ? '夜深了，请等待…' : snapshot.phase === 'finished' ? '真相浮出水面' : '每一句话，都有回声'}</span><small>{snapshot.phase === 'setup' ? '落座 · 选择剧本 · 分发角色' : snapshot.phase === 'night' ? host ? `${queue.filter(a => ['done', 'skipped'].includes(a.status)).length} / ${queue.length} 行动已完成` : action ? '轮到你的行动' : '夜晚进行中' : snapshot.phase === 'finished' ? `${snapshot.winner === 'good' ? '善良' : '邪恶'}阵营获胜` : ({ chat: '自由讨论', nominations: '等待提名', debate: '提名对话', vote: '顺时针投票', execution: '处决裁定', complete: '白天结束' }[snapshot.dayStage])}</small></div>
      {snapshot.seats.map((seat, index) => {
        const choosing = selection?.kind === 'players'; const eligible = !choosing || selection.eligible.includes(seat.id); const selected = selection?.selected.includes(seat.id);
        const secret = host ? snapshot.secretSeats.find(item => item.id === seat.id) : undefined;
        const role = roleById(seat.revealedRole ?? secret?.trueRole ?? secret?.presetRole);
        const me = seat.id === snapshot.selfSeatId;
        const disabled = choosing && !eligible;
        return <div key={seat.id} className="seat-position" style={positions[index]}>
          <button className={`game-seat ${!seat.playerId ? 'game-seat--empty' : ''} ${!seat.alive ? 'game-seat--dead' : ''} ${me ? 'game-seat--me' : ''} ${choosing && eligible ? 'game-seat--eligible' : ''} ${selected ? 'game-seat--selected' : ''} ${votingId === seat.id ? 'game-seat--voting' : ''}`} disabled={disabled} onClick={() => choosing ? onChoose(seat.id) : onSeat(seat)} aria-label={`${seat.number}号，${seat.name ?? '空座位'}${role ? `，${role.name}` : ''}${!seat.alive ? '，死亡' : ''}${!eligible ? '，不可选择' : ''}`}>
            {role ? <RoleIcon role={role} size={60} /> : seat.playerId ? avatars && seat.avatar ? <img src={seat.avatar} alt="" /> : <span className="seat-monogram">{seat.name?.slice(0, 1)}</span> : <span className="seat-empty-number">{seat.number.toString().padStart(2, '0')}</span>}
            {!seat.alive && <Skull className="seat-death" size={22} />}{!seat.online && <WifiOff className="seat-disconnected" size={15} />}
            {snapshot.nomination?.votes[seat.id] && <span className="seat-vote" aria-label="已举手">✋</span>}
            {selected && <span className="seat-selected"><Check size={14} /></span>}
          </button>
          <button className="seat-name" title={`${seat.number}号 · ${seat.name ?? '空座位'}${me ? '（我）' : ''}`} onClick={() => choosing ? eligible && onChoose(seat.id) : onManage(seat)} disabled={disabled}><span className="seat-name__number">{seat.number.toString().padStart(2, '0')}</span><span className="seat-name__text">{seat.name ?? '空座位'}</span>{me && <em>(我)</em>}</button>
          {role && <span className={`seat-role seat-role--${role.category}`}>{role.name}</span>}
          {secret && (secret.drunk || secret.poisoned) && <span className="seat-status-tags">{secret.drunk && <b>醉</b>}{secret.poisoned && <b>毒</b>}</span>}
        </div>;
      })}
    </div>
    <div className="table-legend"><span><i className="legend-dot" />存活</span><span><i className="legend-dot legend-dot--dead" />死亡</span><span><WifiOff size={12} />断线</span><span>1 号为起点，顺时针就座</span></div>
  </div>;
}

export function ScriptInfo({ snapshot, selection, choose }: { snapshot: RoomSnapshot; selection: Selection | null; choose(id: string): void }) {
  const script = scriptById(snapshot.scriptId); const [collapsed, setCollapsed] = useState<string[]>([]);
  if (!script) return <div className="game-empty"><CircleHelp size={36} /><h3>剧本尚未选定</h3><p>说书人选定剧本后，角色、能力与夜晚顺序将在这里展开。</p></div>;
  const roles = ROLES.filter(role => script.roles.includes(role.id)); const distribution = baseDistribution(snapshot.seats.length);
  const card = (role: Role) => {
    const selecting = selection?.kind === 'roles'; const eligible = !selecting || selection.eligible.includes(role.id); const selected = selection?.selected.includes(role.id);
    return <button key={role.id} className={`script-role ${selecting && eligible ? 'script-role--eligible' : ''} ${selected ? 'script-role--selected' : ''}`} disabled={!eligible} onClick={() => selecting && choose(role.id)} aria-label={`${role.name}：${role.text}${selecting ? eligible ? '，可选择' : '，不可选' : ''}`}>
      <RoleIcon role={role} /><span className="script-role__identity"><strong>{role.name}</strong><small>{CATEGORY_NAMES[role.category]}</small></span><span className="script-role__text">{role.text}</span>{selected && <Check size={18} />}
    </button>;
  };
  return <div className="script-info"><div className="script-info__heading"><img src={script.icon} alt="" /><div><h2>{script.name}</h2><p>{script.subtitle}</p></div></div><div className="script-distribution">{(Object.keys(distribution) as Category[]).map(key => <span key={key}>{CATEGORY_NAMES[key]} <b>{distribution[key]}</b></span>)}</div>
    {(Object.keys(CATEGORY_NAMES) as Category[]).map(category => <section className="role-group" key={category}><button className="role-group__title" onClick={() => setCollapsed(list => list.includes(category) ? list.filter(id => id !== category) : [...list, category])} aria-expanded={!collapsed.includes(category)}><span>{CATEGORY_NAMES[category]}<small>{roles.filter(role => role.category === category).length}</small></span><ChevronDown size={16} /></button>{!collapsed.includes(category) && roles.filter(role => role.category === category).map(card)}</section>)}
    <section className="night-order"><h3>夜晚行动顺序</h3>{(['first', 'other'] as const).map(type => <div key={type}><span>{type === 'first' ? '首个夜晚' : '其他夜晚'}</span><p>{roles.filter(role => role[type]).sort((a, b) => (a[type] ?? 0) - (b[type] ?? 0)).map(role => <span key={role.id}><RoleIcon role={role} size={27} />{role.name}</span>)}</p></div>)}</section>
    <section className="role-group" id="declaration-roles"><h3>白天公开声明角色</h3>{roles.some(role => role.declaration) ? roles.filter(role => role.declaration).map(card) : <p className="muted">本剧本没有公开声明角色。</p>}</section>
  </div>;
}
