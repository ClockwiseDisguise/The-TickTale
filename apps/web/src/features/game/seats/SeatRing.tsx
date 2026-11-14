import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Armchair, Check, WifiOff } from 'lucide-react';
import { roleById } from '../../../shared/roles/catalog';
import { RoleIcon } from '../../../shared/roles/RoleIcon';
import { NominationDisplay } from '../day/NominationDisplay';
import { isStoryteller, type RoomSnapshot, type Seat, type SecretSeat } from '../model';
import { Clock } from '../panels/Clock';
import { phaseLabel } from '../room/phaseLabel';
import type { Selection } from '../selection/types';
import { circularSeatLayout } from './seatLayout';
import { SeatPortrait } from './SeatPortrait';
import { seatListActive, type SeatView } from './seatView';
import { visibleSeatRole } from './visibleSeatRole';

export function SeatRing({ snapshot, selection, onChoose, onSeat, onManage, onDrunkRole, now, avatars = snapshot.viewer !== 'storyteller', seatView = null }: {
  snapshot: RoomSnapshot; selection: Selection | null; onChoose(id: string): void; onSeat(seat: Seat): void; onManage(seat: Seat): void; onDrunkRole?(seat: Seat): void; now: number; avatars?: boolean; seatView?: SeatView | null;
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
