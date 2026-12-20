import type { RoomTime } from '../roomTime';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Armchair, Check, Megaphone, Trophy, WifiOff } from 'lucide-react';
import { roleById } from '../../../shared/roles/catalog';
import { RoleIcon } from '../../../shared/roles/RoleIcon';
import { NominationDisplay } from '../day/NominationDisplay';
import { isStoryteller, type RoomSnapshot, type Seat, type SecretSeat } from '../model';
import { Clock } from '../panels/Clock';
import { phaseDeadline, phaseLabel } from '../room/phaseLabel';
import { canPick, type Selection } from '../selection/types';
import { TruthBadge } from '../selection/SelectionTokens';
import { circularSeatLayout } from './seatLayout';
import { SeatPortrait } from './SeatPortrait';
import { VoiceIndicator } from '../voice/VoiceRoom';
import { SeatLabels } from './SeatLabels';
import { seatListActive, type SeatView } from './seatView';
import { visibleSeatRole } from './visibleSeatRole';
import { hasSeatRoleChoice } from './perceivedRole';
import type { SeatNotesMap } from './useSeatNotes';
import { playerName } from '../text/playerName';

export function SeatRing({ snapshot, selection, onChoose, onSeat, onManage, onPerceivedRole, now, avatars = snapshot.viewer !== 'storyteller', seatView = null, review, compact, onSeatViewChange, seatNotes, onOpenPublicClaim }: {
  snapshot: RoomSnapshot; selection: Selection | null; onChoose(id: string): void; onSeat(seat: Seat): void; onManage(seat: Seat): void; onPerceivedRole?(seat: Seat): void; now: RoomTime; avatars?: boolean; seatView?: SeatView | null;
  review?: { selectedSeatId?: string; relatedSeats: readonly number[] };
  compact?: boolean;
  onSeatViewChange?(view: SeatView): void;
  seatNotes?: SeatNotesMap;
  onOpenPublicClaim?(): void;
}) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const mobileList = selection?.kind !== 'players' && seatListActive(seatView, snapshot.seats.length);
  const [availableSize, setAvailableSize] = useState({ width: 600, height: 600 });
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const observer = new ResizeObserver(entries => {
      const bounds = entries[0]?.contentRect;
      if (!bounds || bounds.width <= 0) return;
      // 列表网格由内容撑高，该高度不是圆桌画布，切换回圆桌时沿用此前的圆桌高度。
      const ring = viewport.firstElementChild;
      const listGrid = ring instanceof HTMLElement && getComputedStyle(ring).display === 'grid';
      setAvailableSize(current => {
        const height = !listGrid && bounds.height > 0 ? bounds.height : current.height;
        return current.width === bounds.width && current.height === height ? current : { width: bounds.width, height };
      });
    });
    observer.observe(viewport);
    return () => observer.disconnect();
  }, []);
  const layout = useMemo(() => circularSeatLayout(snapshot.seats.length, availableSize.width, availableSize.height, compact), [snapshot.seats.length, availableSize.width, availableSize.height, compact]);
  const ringStyle = { width: layout.width, height: layout.height, '--seat-size': `${layout.seatSize}px`, '--seat-label-width': `${layout.labelWidth}px`, '--seat-label-height': `${layout.labelHeight}px`, '--seat-name-font': `${layout.nameFont}px`, '--seat-role-font': `${layout.roleFont}px`, '--seat-name-line': `${layout.dense ? layout.labelHeight / 2 : 22}px`, '--seat-role-line': `${layout.dense ? layout.labelHeight / 2 : 20}px` } as CSSProperties;
  const host = isStoryteller(snapshot);
  const nomination = snapshot.phase === 'day' && ['debate', 'vote'].includes(snapshot.dayStage) ? snapshot.nomination : undefined;
  const ballots = nomination?.votes ?? (snapshot.phase === 'day' && snapshot.dayStage !== 'chat' ? snapshot.voteResults.at(-1)?.ballots : undefined);
  const votingId = snapshot.dayStage === 'vote' ? nomination?.order[nomination.cursor] : undefined;
  const name = (id: string) => { const seat = snapshot.seats.find(seat => seat.id === id); return seat ? playerName(seat.number, seat.name) : '玩家'; };
  const resultInHeader = layout.numberRadius < 50;
  const result = snapshot.phase === 'finished' && snapshot.seats.length > 0 && <div
    className={`settlement-table-result settlement-table-result--${snapshot.winner}${layout.numberRadius < 90 ? ' settlement-table-result--compact' : ''}`}
    style={resultInHeader ? undefined : { left: layout.center.x, top: layout.center.y }}>
    {!resultInHeader && <Trophy size={28} strokeWidth={1.25} aria-hidden="true" />}
    <strong>{snapshot.winner === 'good' ? '善良' : '邪恶'}获胜</strong><span>点击座位回顾经历</span>
  </div>;
  return <div className={`table-view table-view--${snapshot.phase}${mobileList ? ' table-view--mobile-list' : ''}`}>
    <div className="table-status">
      {snapshot.grimoire?.state === 'viewing' && snapshot.grimoire.players && <p role="status">{host ? '点击座位编辑本次展示的魔典' : '魔典查看中 · 只读'}</p>}
      <div className="table-status__identity"><h2>{!compact && <><span className="table-status__phase">{phaseLabel(snapshot)}</span><span className="table-status__separator" aria-hidden="true">·</span></>}<span className="table-status__script" title={snapshot.script?.name ?? '等待剧本选择'}>{snapshot.script?.name ?? '等待剧本选择'}</span></h2>
        {onOpenPublicClaim && <button type="button" className="table-public-claim-trigger" disabled={!!selection} onClick={onOpenPublicClaim}><Megaphone size={14} aria-hidden="true" /><span>发表公开声明</span></button>}
      </div>
      {resultInHeader && result}
      {!compact && snapshot.phase !== 'finished' && !snapshot.manualProgression && <Clock deadline={phaseDeadline(snapshot)} now={now} paused={snapshot.paused} disconnected={snapshot.network.connection !== 'connected'} />}
      {selection?.kind !== 'players' && onSeatViewChange && <div className="table-quick-view" role="group" aria-label="座位布局快捷切换">
        <button type="button" aria-pressed={!mobileList} onClick={() => onSeatViewChange('circle')}>圆桌</button>
        <button type="button" aria-pressed={mobileList} onClick={() => onSeatViewChange('list')}>列表</button>
      </div>}
    </div>
    {mobileList && nomination && <p className="seat-list-nomination">{name(nomination.actorId)} 提名 {name(nomination.targetId)}{votingId ? ` · 正在为 ${name(votingId)} 计票` : ''}</p>}
    <div ref={viewportRef} className="seat-ring-viewport" role="group" aria-label="顺时针座位圆环">
    <div className="seat-ring" style={ringStyle}>
      <NominationDisplay snapshot={snapshot} layout={layout} />
      {snapshot.seats.map((seat, index) => {
        const { numberX, numberY } = layout.positions[index]!;
        return <span key={seat.id} className="seat-ring__number" aria-hidden="true"
          style={{ left: numberX, top: numberY, fontSize: layout.numberFont }}>{seat.number}</span>;
      })}
      {!resultInHeader && result}
      {snapshot.seats.map((seat, index) => {
        const choosing = selection?.kind === 'players'; const eligible = !choosing || canPick(selection, seat.id); const selected = selection?.selected.includes(seat.id);
        const truthful = host && choosing && eligible && selection.truthfulId === seat.id;
        const authorized = snapshot.grimoire?.state === 'viewing' ? snapshot.grimoire.players?.find(item => item.seat === seat.number) : undefined;
        const secret: (Omit<SecretSeat, 'trueFaction'> & { trueFaction?: SecretSeat['trueFaction'] }) | undefined = authorized
          ? { id: seat.id, trueFaction: authorized.alignment ?? undefined, perceivedRole: authorized.role === null ? undefined : seat.perceivedReveal, drunk: authorized.drunk, poisoned: authorized.poisoned }
          : host ? snapshot.secretSeats.find(item => item.id === seat.id) : undefined;
        const role = visibleSeatRole(snapshot, seat);
        const note = !host && (snapshot.phase === 'night' || snapshot.phase === 'day') ? seatNotes?.[seat.id] : undefined;
        const notedRoles = !role && note?.roles.length ? note.roles.map(id => roleById(id)).filter((item): item is NonNullable<typeof item> => !!item) : [];
        const displayRole = role ?? notedRoles[0];
        const notedRoleLabel = !role && notedRoles.length > 1 ? notedRoles.map(item => item.name).join(' / ') : undefined;
        const displayAlignment = role ? seat.revealedFaction ?? authorized?.alignment ?? undefined : note?.alignment;
        const abilityChoice = role?.id === 'Alchemist' && host ? snapshot.setupChoices.find(choice => choice.seat === seat.number && choice.id === 'ability') : undefined;
        const perceivedRole = roleById(role?.id === 'Alchemist' ? abilityChoice?.value
          : snapshot.phase === 'setup' && !snapshot.rolesDealt ? secret?.presetPerceivedRole : secret?.perceivedRole ?? seat.perceivedReveal ?? secret?.presetPerceivedRole);
        const perceivedLabel = authorized ? '认知角色' : role ? `${role.name}${role.id === 'Alchemist' ? '能力' : '认知角色'}` : '';
        const perceived = hasSeatRoleChoice(role?.id);
        const canEditPerceived = perceived && host && snapshot.phase === 'setup' && !snapshot.rolesDealt && !!onPerceivedRole;
        // 酒鬼对局内保留认知角色；疯子与炼金术士的角标仅用于发牌前设置。
        const showPerceived = authorized ? !!authorized.perceivedRole : perceived && (role?.id === 'Drunk' || canEditPerceived);
        const PerceivedMarker = canEditPerceived ? 'button' : 'span';
        const me = seat.id === snapshot.selfSeatId;
        const disabled = choosing && !eligible;
        const hideVoteForBlind = nomination?.visibility === 'blind' && !host && !me;
        const confirmed = !hideVoteForBlind && !!ballots && Object.hasOwn(ballots, seat.id);
        const raised = hideVoteForBlind ? false : confirmed ? ballots![seat.id] : nomination?.hands?.[seat.id]?.raised;
        const seatVoteCount = hideVoteForBlind ? undefined : confirmed ? nomination?.voteCounts?.[seat.id] : nomination?.hands?.[seat.id]?.votes;
        return <div key={seat.id} className="seat-position" data-seat-id={seat.id} style={{ left: layout.positions[index]!.x, top: layout.positions[index]!.y }}>
          <button className={`game-seat ${!seat.playerId ? 'game-seat--empty' : ''} ${!seat.alive ? 'game-seat--dead' : ''} ${me ? 'game-seat--me' : ''} ${choosing && eligible ? 'game-seat--eligible' : ''} ${selected || review?.selectedSeatId === seat.id ? 'game-seat--selected' : ''} ${review?.relatedSeats.includes(seat.number) ? 'game-seat--review-related' : ''} ${votingId === seat.id ? 'game-seat--voting' : ''} ${nomination?.actorId === seat.id || snapshot.pendingDeclaration?.actor === seat.number ? 'game-seat--nominator' : ''} ${nomination?.targetId === seat.id || snapshot.pendingDeclaration?.target === seat.number ? 'game-seat--nominee' : ''}`} aria-pressed={choosing ? selected : review ? review.selectedSeatId === seat.id : undefined} disabled={disabled} onClick={() => choosing ? onChoose(seat.id) : onSeat(seat)} aria-label={`${seat.number}号，${seat.name ?? '空座位'}${displayRole ? `，${notedRoleLabel ?? displayRole.name}` : ''}${!seat.alive ? '，死亡' : ''}${!eligible ? '，不可选择' : ''}`}
            aria-description={truthful ? '真实结果' : undefined}>
            {!seat.playerId && !displayRole
              ? <Armchair className="seat-avatar-default seat-empty-number" aria-hidden="true" />
              : <SeatPortrait seat={seat} role={displayRole} avatars={selection?.showAvatars ?? avatars} />}
            <VoiceIndicator account={seat.playerId} />
            {truthful && <TruthBadge />}
            {!seat.online && <WifiOff className="seat-disconnected" size={15} />}
            {(confirmed || raised) && <span className={`seat-vote${raised ? '' : ' seat-vote--no'}`} role="img" aria-label={confirmed ? raised ? `已确认：举手${seatVoteCount && seatVoteCount > 1 ? `（${seatVoteCount}票）` : ''}` : '已确认：未举手' : `已举手${seatVoteCount && seatVoteCount > 1 ? `（${seatVoteCount}票）` : ''}，尚未确认`}><img src={`/grimoire/vote-${raised ? 'yes' : 'no'}.svg`} alt="" draggable={false} />{raised && seatVoteCount && seatVoteCount > 1 && <b className="seat-vote__count">×{seatVoteCount}</b>}</span>}
            {selected && <span className="seat-selected"><Check size={14} /></span>}
            {choosing && eligible && <span className="seat-choice-hint" aria-hidden="true">{selected ? '再次点击取消' : '点击选择'}</span>}
          </button>
          {showPerceived && <PerceivedMarker className={`seat-perceived-role${perceivedRole ? ' seat-perceived-role--ready' : ''}${layout.seatSize < 56 ? ' seat-perceived-role--compact' : ''}`} role={canEditPerceived ? undefined : 'img'} aria-label={canEditPerceived ? `设置${seat.number}号${perceivedLabel}` : `${seat.number}号${perceivedLabel}：${perceivedRole?.name ?? '未设置'}`} aria-describedby={`perceived-role-${seat.id}`} title={`${perceivedLabel}：${perceivedRole?.name ?? '待设置'}`} disabled={canEditPerceived ? !!selection || snapshot.paused : undefined} onClick={canEditPerceived ? () => onPerceivedRole?.(seat) : undefined}>
            <span className={`game-seat seat-perceived-role__portrait${perceivedRole ? '' : ' game-seat--empty'}`} aria-hidden="true">{perceivedRole ? <RoleIcon role={perceivedRole} size={36} /> : <Armchair size={21} />}</span>
            <span className="seat-perceived-role__name" id={`perceived-role-${seat.id}`}>{perceivedRole?.name ?? '待设置'}</span>
          </PerceivedMarker>}
          <SeatLabels seat={seat} role={notedRoleLabel ? undefined : displayRole} roleLabel={notedRoleLabel} alignment={displayAlignment} me={me} disabled={disabled}
            onClick={() => choosing ? eligible && onChoose(seat.id) : onManage(seat)}
            style={{ left: layout.positions[index]!.labelX - layout.positions[index]!.x + layout.seatSize / 2, top: layout.positions[index]!.labelY - layout.positions[index]!.y + layout.seatSize / 2 }} />
          {secret && (secret.drunk || secret.poisoned || secret.madness) ? <span className="seat-status-tags">
            {secret.poisoned && <span className="seat-status-tag seat-status-tag--poisoned" role="img" aria-label="中毒" title="中毒">毒</span>}
            {secret.drunk && <span className="seat-status-tag" role="img" aria-label="醉酒" title="醉酒">醉</span>}
            {secret.madness && <span className="seat-status-tag" role="img" aria-label={`疯狂：${secret.madness}`} title={`疯狂：${secret.madness}`}>疯</span>}
          </span> : note && (note.drunk || note.poisoned || note.mad) ? <span className="seat-status-tags">
            {note.poisoned && <span className="seat-status-tag seat-status-tag--poisoned" role="img" aria-label="备注：中毒" title="备注：中毒">毒</span>}
            {note.drunk && <span className="seat-status-tag" role="img" aria-label="备注：醉酒" title="备注：醉酒">醉</span>}
            {note.mad && <span className="seat-status-tag" role="img" aria-label="备注：疯狂" title="备注：疯狂">疯</span>}
          </span> : null}
        </div>;
      })}
    </div>
    </div>
  </div>;
}
