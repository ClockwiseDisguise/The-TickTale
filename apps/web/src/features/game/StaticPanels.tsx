import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, RefObject } from 'react';
import { Armchair, Check, ChevronDown, CircleHelp, Settings2, Skull, WifiOff, X } from 'lucide-react';
import { CATEGORY_NAMES, ROLES, roleById, scriptById } from './catalog';
import type { Role } from './catalog';
import { baseDistribution } from './rules';
import type { Category } from './rules';
import type { RoomSnapshot, Seat } from './model';
import { isStoryteller } from './model';
import { circularSeatLayout } from './seatLayout';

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
export function visibleSeatRole(snapshot: RoomSnapshot, seat: Seat) {
  const secret = isStoryteller(snapshot) ? snapshot.secretSeats.find(item => item.id === seat.id) : undefined;
  return roleById(seat.revealedRole ?? secret?.trueRole ?? secret?.presetRole);
}
export function SeatPortrait({ seat, role, avatars = true }: { seat: Seat; role?: Role; avatars?: boolean }) {
  return role ? <RoleIcon role={role} size={60} /> : seat.playerId ? avatars && seat.avatar ? <img src={seat.avatar} alt="" /> : <span className="seat-monogram">{seat.name?.slice(0, 1)}</span> : <span className="seat-empty-number">{seat.number.toString().padStart(2, '0')}</span>;
}
export function Clock({ deadline, now, paused, label }: { deadline?: number; now: number; paused?: boolean; label?: string }) {
  const seconds = deadline ? Math.max(0, Math.ceil((deadline - now) / 1000)) : null;
  return <div className={`game-clock ${seconds !== null && seconds <= 10 ? 'game-clock--urgent' : ''}`}><span>{label ?? '剩余时间'}</span><strong>{paused ? '已暂停' : seconds === null ? '— : —' : `${Math.floor(seconds / 60).toString().padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}`}</strong></div>;
}
export const phaseLabel = (snapshot: RoomSnapshot) => snapshot.phase === 'setup' ? '准备阶段' : snapshot.phase === 'night' ? `第 ${snapshot.round} 夜` : snapshot.phase === 'finished' ? '对局结算' : `第 ${snapshot.round} 天`;
export function StaticSummary({ snapshot, tab }: { snapshot: RoomSnapshot; tab: 'status' | 'script' }) {
  if (tab === 'script' && !scriptById(snapshot.scriptId)) return null;
  const metrics: { label: string; title?: string; value: number }[] = tab === 'script'
    ? Object.entries(baseDistribution(snapshot.seats.length)).map(([key, value]) => ({ label: CATEGORY_NAMES[key as Category], value }))
    : [
      { label: '座位', value: snapshot.seats.length },
      { label: '已落座', value: snapshot.seats.filter(seat => seat.playerId).length },
      { label: '存活', value: snapshot.seats.filter(seat => seat.playerId && seat.alive).length },
      { label: '死亡票', title: '剩余死亡票', value: snapshot.seats.filter(seat => seat.playerId && !seat.alive && !seat.deadVoteUsed).length },
    ];
  return <dl className="game-panel-summary" aria-label={tab === 'script' ? '剧本人数配置' : '对局人数概况'}>{metrics.map(metric => <div key={metric.label}><dt title={metric.title}>{metric.label}</dt><dd>{metric.value}</dd></div>)}</dl>;
}
export function SelectionBanner({ selection, cancel, contentRef, exiting = false, onExited }: { selection: Selection; cancel(): void; contentRef: RefObject<HTMLDivElement | null>; exiting?: boolean; onExited?(): void }) {
  const [height, setHeight] = useState(76);
  useLayoutEffect(() => {
    const content = contentRef.current;
    const heading = content?.querySelector<HTMLElement>('.table-status, .script-info__heading');
    if (!content || !heading) return;
    const measure = () => setHeight(Math.max(76, Math.ceil(heading.getBoundingClientRect().bottom - content.getBoundingClientRect().top + content.scrollTop + 2)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(content); observer.observe(heading);
    return () => observer.disconnect();
  }, [contentRef, selection.kind]);
  return <div className={`selection-banner${exiting ? ' selection-banner--exiting' : ''}`} role="status" aria-hidden={exiting || undefined} style={{ minHeight: height }} onAnimationEnd={event => { if (exiting && event.target === event.currentTarget) onExited?.(); }}><span><strong>{selection.title}</strong><small>已选择 {selection.selected.length} / {selection.count} · 点击高亮项</small></span><button className="button button--ghost" disabled={exiting} tabIndex={exiting ? -1 : undefined} onClick={cancel}><X size={16} />取消</button></div>;
}
export function SeatRing({ snapshot, selection, onChoose, onSeat, onManage, onDrunkRole, now }: {
  snapshot: RoomSnapshot; selection: Selection | null; onChoose(id: string): void; onSeat(seat: Seat): void; onManage(seat: Seat): void; onDrunkRole?(seat: Seat): void; now: number;
}) {
  const [settings, setSettings] = useState(false); const [avatars, setAvatars] = useState(true);
  const viewportRef = useRef<HTMLDivElement>(null);
  const [availableSize, setAvailableSize] = useState({ width: 600, height: 600 });
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const observer = new ResizeObserver(entries => {
      const bounds = entries[0]?.contentRect;
      if (bounds && bounds.width > 0) setAvailableSize(current => {
        const height = bounds.height > 0 ? bounds.height : current.height;
        return current.width === bounds.width && current.height === height ? current : { width: bounds.width, height };
      });
    });
    observer.observe(viewport);
    return () => observer.disconnect();
  }, []);
  const layout = useMemo(() => circularSeatLayout(snapshot.seats.length, availableSize.width, availableSize.height), [snapshot.seats.length, availableSize.width, availableSize.height]);
  const ringStyle = { width: layout.width, height: layout.height, '--seat-size': `${layout.seatSize}px`, '--seat-label-width': `${layout.labelWidth}px`, '--seat-label-height': `${layout.labelHeight}px`, '--seat-name-font': `${layout.nameFont}px`, '--seat-role-font': `${layout.roleFont}px`, '--seat-name-line': `${layout.dense ? layout.labelHeight / 2 : 22}px`, '--seat-role-line': `${layout.dense ? layout.labelHeight / 2 : 20}px` } as CSSProperties;
  const host = isStoryteller(snapshot);
  const action = snapshot.myAction; const queue = host ? snapshot.queue : [];
  const votingId = snapshot.nomination?.order[snapshot.nomination.cursor];
  return <div className={`table-view table-view--${snapshot.phase}`}>
    <div className="table-status"><div><h2>{phaseLabel(snapshot)}</h2><p>{scriptById(snapshot.scriptId)?.name ?? '等待选择剧本'}</p></div><div className="table-status__tools"><Clock deadline={host ? queue.find(a => a.status === 'active')?.deadline ?? snapshot.deadline : action?.deadline ?? snapshot.deadline} now={now} paused={snapshot.paused} /><div className="table-config"><button className="icon-button" aria-label="座位显示设置" aria-expanded={settings} onClick={() => setSettings(!settings)}><Settings2 size={18} /></button>{settings && <label className="table-config__popover"><input type="checkbox" checked={avatars} onChange={event => setAvatars(event.target.checked)} />显示玩家头像</label>}</div></div></div>
    <div ref={viewportRef} className="seat-ring-viewport" role="group" aria-label="顺时针座位圆环">
    <div className="seat-ring" style={ringStyle}>
      {snapshot.seats.map((seat, index) => {
        const choosing = selection?.kind === 'players'; const eligible = !choosing || selection.eligible.includes(seat.id); const selected = selection?.selected.includes(seat.id);
        const secret = host ? snapshot.secretSeats.find(item => item.id === seat.id) : undefined;
        const role = visibleSeatRole(snapshot, seat);
        const me = seat.id === snapshot.selfSeatId;
        const disabled = choosing && !eligible;
        return <div key={seat.id} className="seat-position" style={{ left: layout.positions[index]!.x, top: layout.positions[index]!.y }}>
          <button className={`game-seat ${!seat.playerId ? 'game-seat--empty' : ''} ${!seat.alive ? 'game-seat--dead' : ''} ${me ? 'game-seat--me' : ''} ${choosing && eligible ? 'game-seat--eligible' : ''} ${selected ? 'game-seat--selected' : ''} ${votingId === seat.id ? 'game-seat--voting' : ''}`} disabled={disabled} onClick={() => choosing ? onChoose(seat.id) : onSeat(seat)} aria-label={`${seat.number}号，${seat.name ?? '空座位'}${role ? `，${role.name}` : ''}${!seat.alive ? '，死亡' : ''}${!eligible ? '，不可选择' : ''}`}>
            <SeatPortrait seat={seat} role={role} avatars={avatars} />
            {!seat.alive && <Skull className="seat-death" size={22} />}{!seat.online && <WifiOff className="seat-disconnected" size={15} />}
            {snapshot.nomination?.votes[seat.id] && <span className="seat-vote" aria-label="已举手">✋</span>}
            {selected && <span className="seat-selected"><Check size={14} /></span>}
            {choosing && eligible && <span className="seat-choice-hint" aria-hidden="true">{selected ? '再次点击取消' : '点击选择'}</span>}
          </button>
          {snapshot.phase === 'setup' && secret?.presetRole === 'Drunk' && onDrunkRole && <button className={`seat-drunk-role${secret.presetPerceivedRole ? ' seat-drunk-role--ready' : ''}`} aria-label={`设置${seat.number}号酒鬼认知角色`} title={`酒鬼认知角色：${roleById(secret.presetPerceivedRole)?.name ?? '待设置'}`} disabled={!!selection || snapshot.paused} onClick={() => onDrunkRole(seat)}><Armchair size={15} /></button>}
          <div className="seat-labels" style={{ left: layout.positions[index]!.labelX - layout.positions[index]!.x + layout.seatSize / 2, top: layout.positions[index]!.labelY - layout.positions[index]!.y + layout.seatSize / 2 }}>
            <button className="seat-name" title={`${seat.number}号 · ${seat.name ?? '空座位'}${me ? '（我）' : ''}`} onClick={() => choosing ? eligible && onChoose(seat.id) : onManage(seat)} disabled={disabled}><span className="seat-name__number">{seat.number.toString().padStart(2, '0')}</span><span className="seat-name__text">{seat.name ?? '空座位'}</span>{me && <em>(我)</em>}</button>
            {role && <span className={`seat-role seat-role--${role.category}`} title={role.name}>{role.name}</span>}
          </div>
          {secret && (secret.drunk || secret.poisoned) && <span className="seat-status-tags">{secret.drunk && <b>醉</b>}{secret.poisoned && <b>毒</b>}</span>}
        </div>;
      })}
    </div>
    </div>
    <div className="table-legend"><span><i className="legend-dot" />存活</span><span><i className="legend-dot legend-dot--dead" />死亡</span><span><WifiOff size={12} />断线</span><span>1 号为起点，顺时针就座</span></div>
  </div>;
}

export function ScriptInfo({ snapshot, selection, choose }: { snapshot: RoomSnapshot; selection: Selection | null; choose(id: string): void }) {
  const script = scriptById(snapshot.scriptId); const [collapsed, setCollapsed] = useState<string[]>([]);
  if (!script) return <div className="game-empty"><CircleHelp size={36} /><h3>剧本尚未选定</h3><p>说书人选定剧本后，角色、能力与夜晚顺序将在这里展开。</p></div>;
  const roles = ROLES.filter(role => script.roles.includes(role.id));
  const card = (role: Role) => {
    const selecting = selection?.kind === 'roles'; const eligible = !selecting || selection.eligible.includes(role.id); const selected = selection?.selected.includes(role.id);
    return <button key={role.id} className={`script-role ${selecting && eligible ? 'script-role--eligible' : ''} ${selected ? 'script-role--selected' : ''}`} disabled={!eligible} onClick={() => selecting && choose(role.id)} aria-label={`${role.name}：${role.text}${selecting ? eligible ? '，可选择' : '，不可选' : ''}`}>
      <RoleIcon role={role} /><span className="script-role__identity"><strong>{role.name}</strong><small>{CATEGORY_NAMES[role.category]}</small></span><span className="script-role__text">{role.text}</span>{selected && <Check size={18} />}
    </button>;
  };
  return <div className="script-info"><div className="script-info__heading"><img src={script.icon} alt="" /><div><h2>{script.name}</h2><p>{script.subtitle}</p></div></div>
    {(Object.keys(CATEGORY_NAMES) as Category[]).map(category => <section className="role-group" key={category}><button className="role-group__title" onClick={() => setCollapsed(list => list.includes(category) ? list.filter(id => id !== category) : [...list, category])} aria-expanded={!collapsed.includes(category)}><span>{CATEGORY_NAMES[category]}<small>{roles.filter(role => role.category === category).length}</small></span><ChevronDown size={16} /></button>{!collapsed.includes(category) && <div className="role-group__roles">{roles.filter(role => role.category === category).map(card)}</div>}</section>)}
    <section className="night-order"><h3>夜晚行动顺序</h3>{(['first', 'other'] as const).map(type => <div key={type}><span>{type === 'first' ? '首个夜晚' : '其他夜晚'}</span><p>{roles.filter(role => role[type]).sort((a, b) => (a[type] ?? 0) - (b[type] ?? 0)).map(role => <span key={role.id}><RoleIcon role={role} size={27} />{role.name}</span>)}</p></div>)}</section>
    <section className="role-group" id="declaration-roles"><h3>白天公开声明角色</h3>{roles.some(role => role.declaration) ? <div className="role-group__roles">{roles.filter(role => role.declaration).map(card)}</div> : <p className="muted">本剧本没有公开声明角色。</p>}</section>
  </div>;
}
