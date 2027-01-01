import { useCopy } from '../../../shared/i18n';
import { Modal } from '../../../shared/ui/Modal';
import { RoleIcon } from '../../../shared/roles/RoleIcon';
import { roleById } from '../../../shared/roles/catalog';
import { playerName } from '../text/playerName';
import { regularSeats } from '../table-extras/table';
import { remoteWriteBlocked, type Command, type RoomMember, type RoomSnapshot, type Seat } from '../model';

export function SeatManageDialog({ snapshot, seat, member, host, live, canManageAiSeats, canRemoveAiSeats, onClose, onChooseAiSeat, onKickAi, onPreset, send, confirm }: {
  snapshot: RoomSnapshot;
  seat: Seat;
  member?: RoomMember;
  host: boolean;
  live: boolean;
  canManageAiSeats: boolean;
  canRemoveAiSeats: boolean;
  onClose(): void;
  onChooseAiSeat(seatId: string): void;
  onKickAi(member: RoomMember): void;
  onPreset(seat: Seat): void;
  send(command: Command, onSuccess?: () => void): boolean;
  confirm(title: string, body: string, action: () => void): void;
}) {
  const { t } = useCopy();
  const busy = remoteWriteBlocked(snapshot);
  return <Modal title={playerName(seat.number, seat.name ?? t('空座位'))} onClose={onClose}>
    <div className="game-stack">
      {snapshot.phase === 'setup' ? <>
        {canManageAiSeats && !seat.playerId && <button className="button button--secondary"
          disabled={busy || (snapshot.memberLimit !== undefined && snapshot.roomMembers.length >= snapshot.memberLimit)}
          onClick={() => { onClose(); onChooseAiSeat(seat.id); }}>在此座位添加 AI 玩家</button>}
        {canRemoveAiSeats && member?.aiControlled && <button className="button button--secondary" disabled={busy}
          onClick={() => { onClose(); onKickAi(member); }}>移除 AI 玩家</button>}
        {host ? <>
          <button className="button button--secondary" onClick={() => onPreset(seat)}>{t('选择 / 更换预设角色')}</button>
          <button className="button button--ghost" onClick={() => { send({ type: 'preset', id: seat.id, text: '' }); onClose(); }}>{t('清除角色预设')}</button>
          {!seat.playerId && snapshot.roomMembers.some(candidate => candidate.seat === null && !candidate.storyteller) && <div className="game-stack">
            <p className="muted">选择一名未落座成员坐到 {seat.number} 号座位：</p>
            {snapshot.roomMembers.filter(candidate => candidate.seat === null && !candidate.storyteller).map(candidate =>
              <button key={candidate.id} type="button" className="button button--secondary" aria-label={`安排${candidate.name}入座`} disabled={busy}
                onClick={() => { send({ type: 'assignSeat', id: candidate.id, value: seat.number }); onClose(); }}>安排「{candidate.name}」入座</button>)}
          </div>}
          {!live && seat.playerId && !member?.aiControlled && <button className="button button--secondary" onClick={() => {
            onClose();
            confirm('移出座位', `确认将 ${seat.name} 移出座位？玩家仍留在房间。`, () => send({ type: 'removePlayer', id: seat.id }));
          }}>{t('将玩家移出座位')}</button>}
          {!live && <button className="button button--danger" disabled={busy || regularSeats(snapshot).length <= 5} onClick={() => {
            onClose();
            confirm('移除座位', `确认${seat.playerId ? '移出玩家并' : ''}移除 ${seat.number} 号座位？该座位的角色预设将被清除，其余座位的配置会按新编号保留。`, () => send({ type: 'removeSeat', id: seat.id }));
          }}>{t('移除')}{seat.playerId ? '玩家及' : ''}{t('座位')}</button>}
        </> : seat.id === snapshot.selfSeatId
          ? <button className="button button--secondary" onClick={() => { send({ type: 'stand' }); onClose(); }}>{t('离开座位')}</button>
          : !(canRemoveAiSeats && member?.aiControlled) && <p className="muted">{seat.playerId ? '这个座位已有玩家。' : '点击圆形座位即可落座。'}</p>}
      </> : <>
        <div className="revealed-role">
          <RoleIcon role={roleById(seat.revealedRole)} size={90} />
          <h3>{roleById(seat.revealedRole)?.name}</h3>
          <p>{seat.revealedFaction === 'good' ? t('善良') : t('邪恶')}阵营 · {seat.alive ? t('存活') : '死亡'}</p>
          {seat.perceivedReveal && <p>自以为：{roleById(seat.perceivedReveal)?.name}</p>}
        </div>
        <p>{roleById(seat.revealedRole)?.text}</p>
      </>}
    </div>
  </Modal>;
}
