import { useCopy, getCopy } from '../../../shared/i18n';
import type { RoomTime } from '../roomTime';
import { Armchair, Check, Megaphone, Trophy, WifiOff } from 'lucide-react';
import { roleById } from '../../../shared/roles/catalog';
import { RoleIcon } from '../../../shared/roles/RoleIcon';
import { NominationDisplay } from '../day/NominationDisplay';
import { isStoryteller, type RoomSnapshot, type Seat, type SecretSeat } from '../model';
import { Clock } from '../panels/Clock';
import { phaseDeadline, phaseLabel } from '../room/phaseLabel';
import { canPick, type Selection } from '../selection/types';
import { TruthBadge } from '../selection/SelectionTokens';
import { SeatConditions, SeatNumbers, SeatViewToggle, useSeatBoard } from './SeatBoard';
import { SeatPortrait } from './SeatPortrait';
import { VoiceIndicator } from '../voice/VoiceRoom';
import { SeatLabels } from './SeatLabels';
import { SquareTabletop } from './SquareTabletop';
import { longTablePosition, seatListActive, type SeatView } from './seatView';
import { visibleSeatRole } from './visibleSeatRole';
import { seatRoleChoice } from './perceivedRole';
import type { SeatNotesMap } from './useSeatNotes';
import { playerName, STORYTELLER_ID } from '../text/playerName';
import { ExilePoll } from '../table-extras/Exile';
import { PlacementDock, PlacementTargets, usePlacement } from '../table-extras/Placement';
import { TableBadges, TableFooter } from '../table-extras/TableHeader';
import type { TableControls } from '../table-extras/useTableExtras';
import './long-table.css';

export function SeatRing({ snapshot, selection, onChoose, onSeat, onManage, onPerceivedRole, now, avatars = snapshot.viewer !== 'storyteller', seatView = null, review, compact, onSeatViewChange, seatNotes, onOpenPublicClaim, tableControls }: {
  snapshot: RoomSnapshot; selection: Selection | null; onChoose(id: string): void; onSeat(seat: Seat): void; onManage(seat: Seat): void; onPerceivedRole?(seat: Seat): void; now: RoomTime; avatars?: boolean; seatView?: SeatView | null;
  review?: { selectedSeatId?: string; relatedSeats: readonly number[] };
  compact?: boolean;
  onSeatViewChange?(view: SeatView): void;
  seatNotes?: SeatNotesMap;
  onOpenPublicClaim?(): void;
  tableControls?: TableControls;
}) {
  const { t } = useCopy();
  const list = seatListActive(seatView, snapshot.seats.length);
  const square = list && compact === false;
  const mobileList = list && !square;
  const trial = usePlacement(selection, snapshot.seats, onChoose);
  const travelers = new Map(snapshot.extras?.travelers.map(person => [person.seat, person]));
  const { viewportRef, layout, ringStyle } = useSeatBoard(snapshot.seats.length, compact, square);
  const host = isStoryteller(snapshot);
  const nomination = snapshot.phase === 'day' && ['debate', 'vote'].includes(snapshot.dayStage) ? snapshot.nomination : undefined;
  const ballots = nomination?.votes ?? (snapshot.phase === 'day' && snapshot.dayStage !== 'chat' ? snapshot.voteResults.at(-1)?.ballots : undefined);
  const votingId = snapshot.dayStage === 'vote' ? nomination?.order[nomination.cursor] : undefined;
  const name = (id: string) => {
    if (id === STORYTELLER_ID) return t('说书人');
    const seat = snapshot.seats.find(seat => seat.id === id);
    return seat ? playerName(seat.number, seat.name) : t('玩家');
  };
  const resultInHeader = mobileList || layout.numberRadius < 50;
  const result = snapshot.phase === 'finished' && snapshot.seats.length > 0 && <div
    className={`settlement-table-result settlement-table-result--${snapshot.winner}${layout.numberRadius < 90 ? ' settlement-table-result--compact' : ''}`}
    style={resultInHeader ? undefined : { left: layout.center.x, top: layout.center.y }}>
    {!resultInHeader && <Trophy size={28} strokeWidth={1.25} aria-hidden="true" />}
    <strong>{snapshot.winner === 'good' ? t('善良') : t('邪恶')}{t('获胜')}</strong><span>{t('点击座位回顾经历')}</span>
  </div>;
  return <div data-arranging={trial ? 'true' : undefined} className={`table-view table-view--${snapshot.phase}${mobileList ? ' table-view--mobile-list' : square ? ' table-view--square' : ''}${snapshot.extras ? ' table-extras' : ''}`}>
    <div className="table-status">
      {snapshot.grimoire?.state === 'viewing' && snapshot.grimoire.players && <p role="status">{host ? '点击座位编辑本次展示的魔典' : '魔典查看中 · 只读'}</p>}
      <div className="table-status__identity"><h2>{compact === undefined && <><span className="table-status__phase">{phaseLabel(snapshot)}</span><span className="table-status__separator" aria-hidden="true">·</span></>}<span className="table-status__script" title={snapshot.script ? getCopy().scriptName(snapshot.script.id, snapshot.script.name) : t('等待剧本选择')}>{snapshot.script ? getCopy().scriptName(snapshot.script.id, snapshot.script.name) : t('等待剧本选择')}</span></h2>
        {onOpenPublicClaim && <button type="button" className="table-public-claim-trigger" disabled={!!selection} onClick={onOpenPublicClaim}><Megaphone size={14} aria-hidden="true" /><span>{t('发表公开声明')}</span></button>}
      </div>
      {resultInHeader && result}
      {tableControls && <TableBadges controls={tableControls} />}
      {!compact && snapshot.phase !== 'finished' && !snapshot.manualProgression && <Clock deadline={phaseDeadline(snapshot)} now={now} paused={snapshot.paused} disconnected={snapshot.network.connection !== 'connected'} />}
      {trial ? <span className="extras-instruction" role="status">{trial.hint}</span>
        : onSeatViewChange && <SeatViewToggle list={list} listLabel={compact === false ? t('方桌') : t('长桌')} onChange={onSeatViewChange} />}
    </div>
    {tableControls && <ExilePoll snapshot={snapshot} send={tableControls.send} />}
    {mobileList && nomination && <p className="seat-list-nomination">{name(nomination.actorId)} {t('提名')} {name(nomination.targetId)}{votingId ? ` · 正在为 ${name(votingId)} 计票` : ''}</p>}
    <div ref={viewportRef} className="seat-ring-viewport" role="group" aria-label={t('顺时针座位')}>
    <div className="seat-ring" style={ringStyle} onPointerLeave={trial ? () => trial.preview() : undefined}>
      {layout.tabletop
        ? <SquareTabletop bounds={layout.tabletop}
            actor={nomination && name(nomination.actorId)} target={nomination && name(nomination.targetId)}
            voter={votingId && name(votingId)} />
        : <NominationDisplay snapshot={snapshot} layout={layout} />}
      <SeatNumbers numbers={snapshot.seats.map(seat => seat.number)} layout={layout} travelers={new Set(travelers.keys())} />
      {!resultInHeader && result}
      {snapshot.seats.map((seat, index) => {
        const visitor = travelers.get(seat.number);
        const choosing = !trial && selection?.kind === 'players';
        const eligible = !choosing || canPick(selection, seat.id);
        const selected = !trial && selection?.selected.includes(seat.id);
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
        const choice = seatRoleChoice(snapshot, seat.number);
        const perceivedRole = roleById(choice ? choice.value ?? secret?.presetPerceivedRole
          : secret?.perceivedRole ?? seat.perceivedReveal ?? secret?.presetPerceivedRole);
        const perceivedLabel = authorized ? '认知角色' : role ? `${role.name}${choice?.id === 'ability' ? '能力' : '认知角色'}` : '';
        const canEditPerceived = !!role && !!choice && (choice.id !== 'ability' || choice.candidates.length > 0) && !!onPerceivedRole;
        // 交回设备后，说书人可在进入首夜前核对实际发出的身份。
        const reviewingDeal = host && snapshot.phase === 'setup' && snapshot.rolesDealt && !snapshot.grimoire
          && !!perceivedRole && perceivedRole.id !== role?.id;
        const showPerceived = authorized ? !!authorized.perceivedRole : role?.id === 'Drunk' || canEditPerceived || reviewingDeal;
        const PerceivedMarker = canEditPerceived ? 'button' : 'span';
        const me = seat.id === snapshot.selfSeatId;
        const disabled = choosing && !eligible;
        const hideVoteForBlind = nomination?.visibility === 'blind' && !host && !me;
        const confirmed = !hideVoteForBlind && !!ballots && Object.hasOwn(ballots, seat.id);
        const raised = hideVoteForBlind ? false : confirmed ? ballots![seat.id] : nomination?.hands?.[seat.id]?.raised;
        const seatVoteCount = hideVoteForBlind ? undefined : confirmed ? nomination?.voteCounts?.[seat.id] : nomination?.hands?.[seat.id]?.votes;
        const position = mobileList ? longTablePosition(index, snapshot.seats.length) : undefined;
        const point = layout.positions[index]!;
        // 角标名最多 80px。靠右边界或左下方座号时，让文字向左展开。
        const markerX = point.x + layout.seatSize * .4;
        const insetName = (canEditPerceived || reviewingDeal) && !list && (markerX + 40 > layout.width
          || (point.x < layout.center.x && point.y > layout.center.y && markerX + 40 + layout.numberFont / 2 > point.numberX));
        const placement = trial?.seatProps(seat.number);
        const pressed = trial ? placement?.['data-mark'] === 'neighbor' && !trial.hovering
          : choosing ? selected : review ? review.selectedSeatId === seat.id : undefined;
        return <div key={seat.id} className="seat-position" data-seat-id={seat.id} data-table-side={position?.side}
          data-visitor={visitor ? (host ? visitor.alignment ?? 'public' : 'public') : undefined} {...placement}
          style={{ left: point.x, top: point.y, gridRow: position?.row }}>
          <button className={`game-seat ${!seat.playerId ? 'game-seat--empty' : ''} ${!seat.alive ? 'game-seat--dead' : ''} ${me ? 'game-seat--me' : ''} ${choosing && eligible ? 'game-seat--eligible' : ''} ${selected || review?.selectedSeatId === seat.id ? 'game-seat--selected' : ''} ${review?.relatedSeats.includes(seat.number) ? 'game-seat--review-related' : ''} ${votingId === seat.id ? 'game-seat--voting' : ''} ${nomination?.actorId === seat.id || snapshot.pendingDeclaration?.actor === seat.number ? 'game-seat--nominator' : ''} ${nomination?.targetId === seat.id || snapshot.pendingDeclaration?.target === seat.number ? 'game-seat--nominee' : ''}`} aria-pressed={pressed} disabled={disabled} onClick={() => choosing ? onChoose(seat.id) : onSeat(seat)} aria-label={`${seat.number}号，${seat.name ?? t('空座位')}${displayRole ? `，${notedRoleLabel ?? displayRole.name}` : ''}${!seat.alive ? '，死亡' : ''}${!eligible ? '，不可选择' : ''}`}
            aria-description={truthful ? t('真实结果') : undefined}>
            {!seat.playerId && !displayRole
              ? <Armchair className="seat-avatar-default seat-empty-number" aria-hidden="true" />
              : <SeatPortrait seat={seat} role={displayRole} avatars={visitor ? false : selection?.showAvatars ?? avatars} />}
            <VoiceIndicator account={seat.playerId} />
            {truthful && <TruthBadge />}
            {!seat.online && <WifiOff className="seat-disconnected" size={15} />}
            {(confirmed || raised) && <span className={`seat-vote${raised ? '' : ' seat-vote--no'}`} role="img" aria-label={confirmed ? raised ? `已确认：举手${seatVoteCount && seatVoteCount > 1 ? `（${seatVoteCount}票）` : ''}` : '已确认：未举手' : `已举手${seatVoteCount && seatVoteCount > 1 ? `（${seatVoteCount}票）` : ''}，尚未确认`}><img src={`/grimoire/vote-${raised ? 'yes' : 'no'}.svg`} alt="" draggable={false} />{raised && seatVoteCount && seatVoteCount > 1 && <b className="seat-vote__count">×{seatVoteCount}</b>}</span>}
            {selected && <span className="seat-selected"><Check size={14} /></span>}
            {choosing && eligible && <span className="seat-choice-hint" aria-hidden="true">{selected ? '再次点击取消' : '点击选择'}</span>}
          </button>
          {showPerceived && <PerceivedMarker className={`seat-perceived-role${perceivedRole ? ' seat-perceived-role--ready' : ''}${layout.seatSize < 56 ? ' seat-perceived-role--compact' : ''}`} role={canEditPerceived ? undefined : 'img'} aria-label={canEditPerceived ? `设置${seat.number}号${perceivedLabel}` : `${seat.number}号${perceivedLabel}：${perceivedRole?.name ?? '未设置'}`} aria-describedby={`perceived-role-${seat.id}`} title={`${perceivedLabel}：${perceivedRole?.name ?? '待设置'}`} disabled={canEditPerceived ? !!selection || snapshot.paused : undefined} onClick={canEditPerceived ? () => onPerceivedRole?.(seat) : undefined}>
            <span className={`game-seat seat-perceived-role__portrait${perceivedRole ? '' : ' game-seat--empty'}`} aria-hidden="true">{perceivedRole ? <RoleIcon role={perceivedRole} size={36} /> : <Armchair size={21} />}</span>
            <span className="seat-perceived-role__name" style={insetName ? { transform: 'translateX(-100%)' } : undefined}
              id={`perceived-role-${seat.id}`}>{perceivedRole?.name ?? '待设置'}</span>
          </PerceivedMarker>}
          <SeatLabels seat={seat} role={notedRoleLabel ? undefined : displayRole} roleLabel={notedRoleLabel} alignment={displayAlignment} me={me} disabled={disabled}
            onClick={() => choosing ? eligible && onChoose(seat.id) : onManage(seat)}
            style={{ left: layout.positions[index]!.labelX - layout.positions[index]!.x + layout.seatSize / 2, top: layout.positions[index]!.labelY - layout.positions[index]!.y + layout.seatSize / 2 }} />
          {secret && (secret.drunk || secret.poisoned || secret.madness) ? <SeatConditions poisoned={secret.poisoned} drunk={secret.drunk} madness={secret.madness} /> : note && (note.drunk || note.poisoned || note.mad) ? <span className="seat-status-tags">
            {note.poisoned && <span className="seat-status-tag seat-status-tag--poisoned" role="img" aria-label="备注：中毒" title="备注：中毒">{t('毒')}</span>}
            {note.drunk && <span className="seat-status-tag" role="img" aria-label="备注：醉酒" title="备注：醉酒">{t('醉')}</span>}
            {note.mad && <span className="seat-status-tag" role="img" aria-label="备注：疯狂" title="备注：疯狂">{t('疯')}</span>}
          </span> : null}
        </div>;
      })}
      {trial && <PlacementTargets trial={trial} layout={mobileList ? undefined : layout} />}
    </div>
    </div>
    {tableControls && (trial ? <PlacementDock controls={tableControls} trial={trial} />
      : <TableFooter controls={tableControls} viewport={viewportRef} />)}
  </div>;
}
