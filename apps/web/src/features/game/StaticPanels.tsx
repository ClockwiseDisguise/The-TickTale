import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { CSSProperties, RefObject } from 'react';
import { Armchair, Check, ChevronDown, CircleHelp, Settings2, UserPlus, UserRound, WifiOff, X } from 'lucide-react';
import { CATEGORY_NAMES, roleById, scriptById } from './catalog';
import type { Role } from './catalog';
import type { Category } from './model';
import type { RoomMember, RoomSnapshot, Seat, SecretSeat } from './model';
import { isStoryteller } from './model';
import { circularSeatLayout } from './seatLayout';
import { PanelBanner } from './PanelBanner';
import { NominationDisplay } from './NominationDisplay';
import { RoleIcon } from './RoleIcon';

export interface Selection {
  decisionId?: string;
  roleField?: 'role' | 'perceivedRole';
  presetSeat?: number;
  kind: 'players' | 'roles'; eligible: string[]; count: number; selected: string[]; title: string;
  complete(ids: string[]): void;
}
export type BeginSelection = (request: Omit<Selection, 'selected'>) => void;
export function visibleSeatRole(snapshot: RoomSnapshot, seat: Seat) {
  const secret = isStoryteller(snapshot) ? snapshot.secretSeats.find(item => item.id === seat.id) : undefined;
  return roleById(seat.revealedRole ?? secret?.trueRole ?? secret?.presetRole);
}
export function SeatPortrait({ seat, role, avatars = true }: { seat: Seat; role?: Role; avatars?: boolean }) {
  const [failedAvatar, setFailedAvatar] = useState<string>();
  if (avatars && seat.playerId) return seat.avatar && failedAvatar !== seat.avatar
    ? <img src={seat.avatar} alt="" onError={() => setFailedAvatar(seat.avatar)} />
    : <UserRound className="seat-avatar-default" aria-hidden="true" />;
  return role ? <RoleIcon role={role} size={60} /> : seat.playerId ? <span className="seat-monogram">{seat.name?.slice(0, 1)}</span> : <span className="seat-empty-number">{seat.number.toString().padStart(2, '0')}</span>;
}
export function Clock({ deadline, now, paused, disconnected, label }: { deadline?: number; now: number; paused?: boolean; disconnected?: boolean; label?: string }) {
  const seconds = deadline ? Math.max(0, Math.ceil((deadline - now) / 1000)) : null;
  return <div className={`game-clock ${seconds !== null && seconds <= 10 ? 'game-clock--urgent' : ''}`}><span>{label ?? '剩余时间'}</span><strong>{disconnected ? '连接中断，等待同步' : paused ? '已暂停，等待声明裁定' : seconds === null ? '— : —' : `${Math.floor(seconds / 60).toString().padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}`}</strong></div>;
}
export const phaseLabel = (snapshot: RoomSnapshot) => snapshot.phase === 'setup' ? '准备阶段' : snapshot.phase === 'night' ? `第 ${snapshot.round} 夜` : snapshot.phase === 'finished' ? '对局结算' : `第 ${snapshot.round} 天`;
function roomMembersOf(snapshot: RoomSnapshot): RoomMember[] {
  if (snapshot.roomMembers) return snapshot.roomMembers;
  return snapshot.seats.flatMap(seat => seat.playerId
    ? [{ id: seat.playerId, name: seat.name ?? '', seat: seat.number, host: false, storyteller: false, self: seat.id === snapshot.selfSeatId }]
    : []);
}
export function StaticSummary({ snapshot, tab }: { snapshot: RoomSnapshot; tab: 'status' | 'script' | 'members' }) {
  if (tab === 'script' && !snapshot.script) return null;
  const members = roomMembersOf(snapshot);
  const occupied = members.filter(member => member.seat !== null).length;
  const metrics: { label: string; title?: string; value: number }[] = tab === 'script'
    ? [{ label: '座位', value: snapshot.seats.length }, { label: '可用角色', value: snapshot.roles.filter(role => role.enabled).length }]
    : tab === 'members' ? [
      { label: '成员', value: members.length },
      { label: '已落座', value: occupied },
      { label: '未落座', value: members.length - occupied },
      { label: '空座位', value: Math.max(0, snapshot.seats.length - occupied) },
    ] : [
      { label: '座位', value: snapshot.seats.length },
      { label: '已落座', value: snapshot.seats.filter(seat => seat.playerId).length },
      { label: '存活', value: snapshot.seats.filter(seat => seat.playerId && seat.alive).length },
      { label: '死亡票', title: '剩余死亡票', value: snapshot.seats.filter(seat => seat.playerId && !seat.alive && !seat.deadVoteUsed).length },
    ];
  return <dl className="game-panel-summary" aria-label={tab === 'script' ? '剧本人数配置' : tab === 'members' ? '房间成员概况' : '对局人数概况'}>{metrics.map(metric => <div key={metric.label}><dt title={metric.title}>{metric.label}</dt><dd>{metric.value}</dd></div>)}</dl>;
}
export function RoomMembersPanel({ snapshot, canArrange, canKick, canDisband, canLeave, busy, onArrange, onUnseat, onKick, onDisband, onLeaveRoom, onViewProfile, onInvite }: {
  snapshot: RoomSnapshot; canArrange: boolean; canKick: boolean; canDisband: boolean; canLeave: boolean; busy: boolean;
  onArrange(member: RoomMember): void; onUnseat(member: RoomMember): void; onKick(member: RoomMember): void; onDisband(): void; onLeaveRoom(): void;
  onViewProfile(member: RoomMember): void; onInvite?(): void;
}) {
  const members = [...roomMembersOf(snapshot)].sort((a, b) => a.seat === null ? b.seat === null ? 0 : -1 : b.seat === null ? 1 : a.seat - b.seat);
  const heading = <div className="section-heading member-roster__heading">
    <p className="muted">{canArrange || canKick ? '说书人可安排成员入座或移出座位，房主可将成员移出房间。' : '房间内的全部成员。'}</p>
    {onInvite && <button type="button" className="button button--secondary" onClick={onInvite}><UserPlus size={16} />邀请好友入房</button>}
  </div>;
  if (!members.length) return <div className="game-panel-body"><div className="game-stack">{heading}<div className="game-empty"><UserRound size={36} /><h3>房间里还没有成员</h3><p>成员加入后会显示在这里。</p></div></div></div>;
  const interactive = canArrange || canKick;
  return <div className="game-panel-body"><div className="game-stack">
    {heading}
    <ul className="member-roster">
      {members.map(member => {
        const canSeat = canArrange && !member.storyteller;
        const canRemove = canKick && !member.self && !member.host && !member.storyteller;
        return <li key={member.id} className={member.self ? 'member-roster__row--self' : undefined}>
          <div className="member-roster__identity">
            <span className="member-roster__name">{member.name}{member.self && <em>（我）</em>}</span>
            <span className="member-roster__badges">
              {member.host && <span className="pill">房主</span>}
              {member.storyteller && <span className="pill">说书人</span>}
              <span className="muted">{member.seat === null ? '未落座' : `${member.seat} 号座位`}</span>
              {!member.self && <button type="button" className="text-button member-roster__profile" onClick={() => onViewProfile(member)}>个人主页</button>}
            </span>
          </div>
          {interactive && (canSeat || canRemove) && <div className="member-roster__actions">
            {canSeat && (member.seat === null
              ? <button type="button" className="button button--secondary" aria-label={`安排${member.name}入座`} disabled={busy} onClick={() => onArrange(member)}>安排入座</button>
              : <button type="button" className="button button--secondary" aria-label={`将${member.name}移出座位`} disabled={busy} onClick={() => onUnseat(member)}>移出座位</button>)}
            {canRemove && <button type="button" className="button button--danger" aria-label={`将${member.name}移出房间`} disabled={busy} onClick={() => onKick(member)}>移出房间</button>}
          </div>}
        </li>;
      })}
    </ul>
    {canLeave && <section className="game-section">
      <h3>离开房间</h3>
      <p className="muted">离开后你不再是房间成员，房间内其他成员会继续留在房间。</p>
      <button type="button" className="button button--secondary" disabled={busy} onClick={onLeaveRoom}>离开房间</button>
    </section>}
    {canDisband && <section className="game-section">
      <h3>解散房间</h3>
      <p className="muted">解散后所有成员将回到大厅，房间不再可用。</p>
      <button type="button" className="button button--danger" disabled={busy} onClick={onDisband}>解散房间</button>
    </section>}
  </div></div>;
}
export function SelectionBanner({ selection, cancel, contentRef, exiting = false, onExited }: { selection: Selection; cancel(): void; contentRef: RefObject<HTMLDivElement | null>; exiting?: boolean; onExited?(): void }) {
  return <PanelBanner title={selection.title} detail={`已选择 ${selection.selected.length} / ${selection.count} · 点击高亮项`} actionLabel="取消" actionIcon={<X size={16} />} onAction={cancel} contentRef={contentRef} compact measurementKey={selection.kind} exiting={exiting} onExited={onExited} />;
}
function seatListActive(seatView: 'circle' | 'list' | null, seatCount: number) {
  return seatView === 'list' || seatView === null && seatCount >= 10;
}
export function SeatDisplaySettings({ avatars, onAvatarsChange, seatView, seatCount, onSeatViewChange }: {
  avatars: boolean; onAvatarsChange(value: boolean): void; seatView: 'circle' | 'list' | null; seatCount: number; onSeatViewChange(value: 'circle' | 'list'): void;
}) {
  const [settings, setSettings] = useState(false);
  const settingsId = useId();
  const listView = seatListActive(seatView, seatCount);
  return <div className="table-config">
    <button className="icon-button" aria-label="座位显示设置" aria-controls={settingsId} aria-expanded={settings} onClick={() => setSettings(value => !value)}><Settings2 size={18} /></button>
    {settings && <div id={settingsId} className="table-config__popover">
      <div className="table-config__row table-config__layout"><span id={`${settingsId}-layout`}>座位布局</span><div className="seat-view-switch" role="group" aria-labelledby={`${settingsId}-layout`}>
        <button type="button" aria-pressed={!listView} onClick={() => onSeatViewChange('circle')}>圆桌</button>
        <button type="button" aria-pressed={listView} onClick={() => onSeatViewChange('list')}>座位列表</button>
      </div></div>
      <div className="table-config__row"><span id={`${settingsId}-label`}>显示玩家头像</span><button type="button" className="table-avatar-switch" role="switch" aria-labelledby={`${settingsId}-label`} aria-checked={avatars} onClick={() => onAvatarsChange(!avatars)}><span className="table-avatar-switch__track" aria-hidden="true"><span className="table-avatar-switch__thumb" /></span></button></div>
    </div>}
  </div>;
}
export function SeatRing({ snapshot, selection, onChoose, onSeat, onManage, onDrunkRole, now, avatars = snapshot.viewer !== 'storyteller', seatView = null }: {
  snapshot: RoomSnapshot; selection: Selection | null; onChoose(id: string): void; onSeat(seat: Seat): void; onManage(seat: Seat): void; onDrunkRole?(seat: Seat): void; now: number; avatars?: boolean; seatView?: 'circle' | 'list' | null;
}) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const mobileList = selection?.kind !== 'players' && seatListActive(seatView, snapshot.seats.length);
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
  const nomination = snapshot.phase === 'day' && ['debate', 'vote'].includes(snapshot.dayStage) ? snapshot.nomination : undefined;
  const ballots = nomination?.votes ?? (snapshot.phase === 'day' && snapshot.dayStage !== 'chat' ? snapshot.voteResults.at(-1)?.ballots : undefined);
  const votingId = snapshot.dayStage === 'vote' ? nomination?.order[nomination.cursor] : undefined;
  return <div className={`table-view table-view--${snapshot.phase}${mobileList ? ' table-view--mobile-list' : ''}`}>
    <div className="table-status">
      {snapshot.grimoire?.state === 'viewing' && snapshot.grimoire.players && <p role="status">魔典查看中 · 只读</p>}
      <div className="table-status__identity"><h2><span className="table-status__phase">{phaseLabel(snapshot)}</span><span className="table-status__separator" aria-hidden="true">·</span><span className="table-status__script" title={snapshot.script?.name ?? '等待剧本选择'}>{snapshot.script?.name ?? '等待剧本选择'}</span></h2>
      </div>
      <Clock deadline={host ? queue.find(a => a.status === 'active')?.deadline ?? snapshot.deadline : action?.deadline ?? snapshot.deadline} now={now} paused={snapshot.paused} disconnected={snapshot.network.connection !== 'connected'} />
    </div>
    {mobileList && nomination && <p className="seat-list-nomination">{snapshot.seats.find(seat => seat.id === nomination.actorId)?.number} 号提名 {snapshot.seats.find(seat => seat.id === nomination.targetId)?.number} 号{votingId ? ` · 当前轮到 ${snapshot.seats.find(seat => seat.id === votingId)?.number} 号投票` : ''}</p>}
    <div ref={viewportRef} className="seat-ring-viewport" role="group" aria-label="顺时针座位圆环">
    <div className="seat-ring" style={ringStyle}>
      <NominationDisplay snapshot={snapshot} layout={layout} />
      {snapshot.seats.map((seat, index) => {
        const choosing = selection?.kind === 'players'; const eligible = !choosing || selection.eligible.includes(seat.id); const selected = selection?.selected.includes(seat.id);
        const authorized = snapshot.grimoire?.players?.find(item => item.seat === seat.number);
        const secret: SecretSeat | undefined = host ? snapshot.secretSeats.find(item => item.id === seat.id)
          : authorized ? { id: seat.id, trueFaction: authorized.alignment, perceivedRole: seat.perceivedReveal, drunk: authorized.drunk, poisoned: authorized.poisoned } : undefined;
        const role = visibleSeatRole(snapshot, seat);
        const perceivedRole = roleById(snapshot.phase === 'setup' && !snapshot.rolesDealt ? secret?.presetPerceivedRole : secret?.perceivedRole ?? seat.perceivedReveal ?? secret?.presetPerceivedRole);
        const canEditDrunk = host && snapshot.phase === 'setup' && !snapshot.rolesDealt && !!onDrunkRole;
        const DrunkMarker = canEditDrunk ? 'button' : 'span';
        const me = seat.id === snapshot.selfSeatId;
        const disabled = choosing && !eligible;
        const confirmed = !!ballots && Object.hasOwn(ballots, seat.id);
        const raised = confirmed ? ballots![seat.id] : nomination?.hands?.[seat.id]?.raised;
        return <div key={seat.id} className="seat-position" style={{ left: layout.positions[index]!.x, top: layout.positions[index]!.y }}>
          <button className={`game-seat ${!seat.playerId ? 'game-seat--empty' : ''} ${!seat.alive ? 'game-seat--dead' : ''} ${me ? 'game-seat--me' : ''} ${choosing && eligible ? 'game-seat--eligible' : ''} ${selected ? 'game-seat--selected' : ''} ${votingId === seat.id ? 'game-seat--voting' : ''} ${nomination?.actorId === seat.id || snapshot.pendingDeclaration?.actor === seat.number ? 'game-seat--nominator' : ''} ${nomination?.targetId === seat.id || snapshot.pendingDeclaration?.target === seat.number ? 'game-seat--nominee' : ''}`} disabled={disabled} onClick={() => choosing ? onChoose(seat.id) : onSeat(seat)} aria-label={`${seat.number}号，${seat.name ?? '空座位'}${role ? `，${role.name}` : ''}${!seat.alive ? '，死亡' : ''}${!eligible ? '，不可选择' : ''}`}>
            <SeatPortrait seat={seat} role={role} avatars={avatars} />
            {!seat.online && <WifiOff className="seat-disconnected" size={15} />}
            {(confirmed || raised) && <span className={`seat-vote${raised ? '' : ' seat-vote--no'}`} role="img" aria-label={confirmed ? raised ? '已确认：举手' : '已确认：未举手' : '已举手，尚未确认'}><img src={`/grimoire/vote-${raised ? 'yes' : 'no'}.svg`} alt="" draggable={false} /></span>}
            {selected && <span className="seat-selected"><Check size={14} /></span>}
            {choosing && eligible && <span className="seat-choice-hint" aria-hidden="true">{selected ? '再次点击取消' : '点击选择'}</span>}
          </button>
          {role?.id === 'Drunk' && <DrunkMarker className={`seat-drunk-role${perceivedRole ? ' seat-drunk-role--ready' : ''}${layout.seatSize < 56 ? ' seat-drunk-role--compact' : ''}`} role={canEditDrunk ? undefined : 'img'} aria-label={canEditDrunk ? `设置${seat.number}号酒鬼认知角色` : `${seat.number}号酒鬼认知角色：${perceivedRole?.name ?? '未设置'}`} aria-describedby={`drunk-role-${seat.id}`} title={`酒鬼认知角色：${perceivedRole?.name ?? '待设置'}`} disabled={canEditDrunk ? !!selection || snapshot.paused : undefined} onClick={canEditDrunk ? () => onDrunkRole?.(seat) : undefined}>
            <span className={`game-seat seat-drunk-role__portrait${perceivedRole ? '' : ' game-seat--empty'}`} aria-hidden="true">{perceivedRole ? <RoleIcon role={perceivedRole} size={36} /> : <Armchair size={21} />}</span>
            <span className="seat-drunk-role__name" id={`drunk-role-${seat.id}`}>{perceivedRole?.name ?? '待设置'}</span>
          </DrunkMarker>}
          <div className="seat-labels" style={{ left: layout.positions[index]!.labelX - layout.positions[index]!.x + layout.seatSize / 2, top: layout.positions[index]!.labelY - layout.positions[index]!.y + layout.seatSize / 2 }}>
            <button className="seat-name" title={`${seat.number}号 · ${seat.name ?? '空座位'}${me ? '（我）' : ''}`} onClick={() => choosing ? eligible && onChoose(seat.id) : onManage(seat)} disabled={disabled}><span className="seat-name__number">{seat.number.toString().padStart(2, '0')}</span><span className="seat-name__text">{seat.name ?? '空座位'}</span>{me && <em>(我)</em>}</button>
            {role && <span className={`seat-role seat-role--${role.category}`} title={role.name}>{role.name}{authorized ? ` · ${authorized.alignment === 'good' ? '善良' : '邪恶'}` : ''}</span>}
          </div>
          {secret && (secret.drunk || secret.poisoned || secret.madness) && <span className="seat-status-tags">
            {secret.poisoned && <span className="seat-status-tag seat-status-tag--poisoned" role="img" aria-label="中毒" title="中毒">毒</span>}
            {secret.drunk && <span className="seat-status-tag" role="img" aria-label="醉酒" title="醉酒">醉</span>}
            {secret.madness && <span className="seat-status-tag" role="img" aria-label={`疯狂：${secret.madness}`} title={`疯狂：${secret.madness}`}>疯</span>}
          </span>}
        </div>;
      })}
    </div>
    </div>
  </div>;
}

export function ScriptInfo({ snapshot, selection, choose, collapsedCategories, onToggleCategory }: { snapshot: RoomSnapshot; selection: Selection | null; choose(id: string): void; collapsedCategories?: Category[]; onToggleCategory?(category: Category): void }) {
  const script = snapshot.script; const [localCollapsed, setLocalCollapsed] = useState<Category[]>([]);
  const collapsed = collapsedCategories ?? localCollapsed;
  const toggleCategory = (category: Category) => {
    if (onToggleCategory) onToggleCategory(category);
    else setLocalCollapsed(list => list.includes(category) ? list.filter(id => id !== category) : [...list, category]);
  };
  const groupId = useId();
  if (!script) return <div className="game-empty"><CircleHelp size={36} /><h3>剧本尚未选定</h3><p>说书人选定剧本后，角色、能力与夜晚顺序将在这里展开。</p></div>;
  const roles = snapshot.roles.filter(role => (script.roles.includes(role.icon) || (selection?.kind === 'roles' && selection.eligible.includes(role.icon)))).map(role => roleById(role.icon) ?? { id: role.icon, name: role.name, category: role.team, text: '请按服务器提供的行动提示操作。', icon: `/char-avatar/${role.icon}.webp` });
  const card = (role: Role) => {
    const selecting = selection?.kind === 'roles'; const eligible = !selecting || selection.eligible.includes(role.id); const selected = selection?.selected.includes(role.id);
    return <button key={role.id} className={`script-role ${selecting && eligible ? 'script-role--eligible' : ''} ${selected ? 'script-role--selected' : ''}`} disabled={!eligible} onClick={() => selecting && choose(role.id)} aria-label={`${role.name}：${role.text}${selecting ? eligible ? '，可选择' : '，不可选' : ''}`}>
      <RoleIcon role={role} /><span className="script-role__identity"><strong>{role.name}</strong><small>{CATEGORY_NAMES[role.category]}</small></span><span className="script-role__text">{role.text}</span>{selected && <Check size={18} />}
    </button>;
  };
  const artwork = scriptById(script.id)?.icon;
  return <div className="script-info"><div className="script-info__heading">{artwork ? <img src={artwork} alt="" /> : <CircleHelp className="script-info__icon" size={48} aria-hidden="true" />}<div><h2>{script.name}</h2><p>{`${script.minPlayers}–${script.maxPlayers} 人`}</p></div></div>
    {(Object.keys(CATEGORY_NAMES) as Category[]).map(category => {
      const closed = collapsed.includes(category);
      const contentId = `${groupId}-${category}`;
      return <section className="role-group" key={category}>
        <button className="role-group__title" id={`${contentId}-title`} aria-controls={contentId} aria-expanded={!closed} onClick={() => toggleCategory(category)}><span>{CATEGORY_NAMES[category]}<small>{roles.filter(role => role.category === category).length}</small></span><ChevronDown size={16} aria-hidden="true" /></button>
        <div id={contentId} className={`role-group__content${closed ? ' role-group__content--collapsed' : ''}`} role="region" aria-labelledby={`${contentId}-title`} aria-hidden={closed} inert={closed}>
          <div className="role-group__clip"><div className="role-group__roles">{roles.filter(role => role.category === category).map(card)}</div></div>
        </div>
      </section>;
    })}
  </div>;
}
