import { useCopy } from '../../../shared/i18n';
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { Eye, Moon, Sun } from 'lucide-react';
import { roomRoleById } from '../../../shared/roles/roomCatalog';
import { RoleIcon } from '../../../shared/roles/RoleIcon';
import { Modal } from '../../../shared/ui/Modal';
import { ActionDeck } from '../../game/actions/ActionDeck';
import { playerPhaseGroups, type PlayerTimelineItem } from '../../game/actions/playerTimeline';
import { remoteWriteBlocked, type RoomSnapshot, type Seat } from '../../game/model';
import { InformationContent } from '../../game/night/NightInformation';
import { playerName } from '../../game/text/playerName';
import { useLive } from './context';
import type { Presentation } from './presentation';
import { ShowInformation } from './ShowInformation';

type Phase = PlayerTimelineItem['phaseKey'];
type Receipt = { id: string; phaseKey: Phase; entry?: Presentation };

/** Both the tutorial and actual review use the same read-only phase deck. */
export function SeatTimeline({ entries, phase, demo }: {
  entries: Presentation[]; phase: Phase; demo?: boolean;
}) {
  const cards = entries.flatMap(entry => entry.info?.phaseKey
    ? [{ id: entry.info.id, phaseKey: entry.info.phaseKey, entry }] : []);
  const groups = playerPhaseGroups<Receipt>(cards, phase, phaseKey => ({ id: 'empty-' + phaseKey, phaseKey }));
  const current = groups.find(group => group.id === phase)?.cards.at(-1);
  return <ActionDeck groups={groups} label="玩家信息时间线" current={current && { groupId: phase, cardId: current.id }}
    render={({ entry, phaseKey }) => {
      const Icon = phaseKey.startsWith('N') ? Moon : Sun;
      if (!entry?.info) return <div className="seat-history__empty">
        <Icon size={24} aria-hidden="true" />本阶段没有收到信息
      </div>;
      return <>
        <div className="seat-history__receipt">
          <InformationContent info={entry.info} seats={entry.seats}
            showDescription={entry.info.value === undefined && entry.info.messageType !== 'identity'} />
        </div>
        {!demo ? <ShowInformation seat={entry.seat} phaseKey={phaseKey} cardId={entry.info.id}
          messageKey={entry.messageKey} />
          : <div className="live-show"><button type="button" className="live-hold" disabled>
              <Eye size={18} />按住给 {entry.seat} 号看
            </button></div>}
      </>;
    }} />;
}

export function SeatHistoryDialog({ directSeatId, snapshot, close, renderActions }: {
  directSeatId?: string; snapshot: RoomSnapshot; close(): void;
  renderActions?(seat: Seat): ReactNode;
}) {
  const { t } = useCopy();
  const live = useLive()!;
  const [pickedSeatId, setPickedSeatId] = useState<string>();
  const seatId = pickedSeatId ?? directSeatId;
  const players = snapshot.seats.filter(seat => seat.playerId).sort((a, b) => a.number - b.number);
  const seat = players.find(player => player.id === seatId);
  const setup = snapshot.phase === 'setup';
  const title = seat ? playerName(seat.number, seat.name) + (setup ? '' : ' · 信息回看') : t('选择玩家');
  // 每行最多五席，尽量均分，避免六人桌单独留下一人。
  const rows = Math.ceil(players.length / 5);
  const columns = rows ? Math.ceil(players.length / rows) : 1;
  return <Modal title={title} period="theme" footer={seat && renderActions?.(seat)}
    onClose={seat && pickedSeatId ? () => setPickedSeatId(undefined) : close}>
    {!seat && <div className="live-seats" style={{ '--columns': columns } as CSSProperties}>
      {players.map(player => <button type="button" key={player.id} aria-label={player.number + '号'}
        disabled={live.busy || remoteWriteBlocked(snapshot)} onClick={() => setPickedSeatId(player.id)}>
        {player.number}
      </button>)}
    </div>}
    {seat && setup && <div className="live-deal-identity">
      <ShowInformation key={seat.id} identity seat={seat.number} showAbility />
    </div>}
    {seat && !setup && <SeatHistory key={seat.id} seat={seat} snapshot={snapshot} />}
  </Modal>;
}

function SeatHistory({ seat, snapshot }: { seat: Seat; snapshot: RoomSnapshot }) {
  const { t } = useCopy();
  const { read, isShielded } = useLive()!;
  const [entries, setEntries] = useState<Presentation[]>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    // The live session serializes requests. Don't read from discarded StrictMode mounts.
    void Promise.resolve().then(async () => {
      if (!active || isShielded()) return;
      const delivered = await read(seat.number);
      if (active && !isShielded()) setEntries(delivered.filter(item => item.info && !item.book));
    }).catch(cause => {
      if (active) setError(cause instanceof Error ? cause.message : '读取失败，请重试。');
    });
    return () => { active = false; };
  }, [read, isShielded, seat.number, attempt]);

  const identity = entries?.find(entry => entry.info?.id === 'current-identity')?.info;
  const role = roomRoleById(identity?.roleId);
  const day = snapshot.phase === 'day';
  return <div className="seat-history">
    {error ? <div role="alert">{error} <button type="button" className="text-button"
      onClick={() => { setError(''); setAttempt(value => value + 1); }}>{t('重试')}</button></div>
      : !entries ? <p role="status">{t('正在读取…')}</p> : <>
        {identity && role && <div className="seat-history__role">
          <RoleIcon role={role} size={44} />
          <div><h3 data-visitor={role.category === 'traveler' ? identity.alignment : undefined}>{role.name}</h3>
            <span>{identity.alignment === 'evil' ? t('邪恶阵营') : t('善良阵营')}</span></div>
          <ShowInformation identity seat={seat.number} />
        </div>}
        {role?.category === 'traveler' && <p className="extras-history-ability">{role.text}</p>}
        <SeatTimeline entries={entries} phase={`${day ? 'D' : 'N'}${snapshot.round}`} />
      </>}
  </div>;
}
