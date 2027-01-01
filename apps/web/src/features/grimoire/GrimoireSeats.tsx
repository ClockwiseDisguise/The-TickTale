import { useCopy, getCopy } from '../../shared/i18n';
import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { roomRoleById } from '../../shared/roles/roomCatalog';
import { RoleIcon } from '../../shared/roles/RoleIcon';
import { SeatConditions, SeatNumbers, SeatViewToggle, useSeatBoard, useSeatView } from '../game/seats/SeatBoard';
import { SeatLabels } from '../game/seats/SeatLabels';
import { SeatPortrait } from '../game/seats/SeatPortrait';
import { seatListActive } from '../game/seats/seatView';
import { GameText } from '../game/text/GameText';
import { voteLabel, type PlayerNames, type ViewedBook } from './grimoireEntries';

type Row = ViewedBook['players'][number];

function seatSummary(row: Row) {
  const parts: string[] = [];
  if (row.role) {
    if (row.alignment) parts.push(row.alignment === 'good' ? getCopy().t('善良') : getCopy().t('邪恶'));
    if (row.perceivedRole) parts.push('认知为' + (roomRoleById(row.perceivedRole)?.name ?? row.perceivedRole));
    if (row.poisoned) parts.push('中毒');
    if (row.drunk) parts.push('醉酒');
  }
  if (!row.alive) parts.push('已死亡', voteLabel(row.deadVoteAvailable));
  return parts.join(' · ');
}

export function GrimoireSeats({ book, names, onRelated }: {
  book: ViewedBook; names: PlayerNames; onRelated(seat: number): void;
}) {
  const { t } = useCopy();
  const { players } = book;
  const [view, setView] = useSeatView(players.length);
  const [selected, setSelected] = useState<number>();
  const list = seatListActive(view, players.length);
  const { viewportRef, layout, ringStyle } = useSeatBoard(players.length, true);
  const current = players.find(row => row.seat === selected);
  return <div className={`grimoire-table${list ? ' grimoire-table--list' : ''}`}>
    <div className="table-view table-view--night">
      <div className="table-status">
        <h2>{players.length} 人 · {players.filter(row => row.alive).length} {t('人存活')}</h2>
        <SeatViewToggle list={list} onChange={setView} />
      </div>
      <div className="seat-ring-viewport" ref={viewportRef} role="group" aria-label={t('魔典座位')}>
        <div className="seat-ring" style={list ? undefined : ringStyle}>
          {!list && <SeatNumbers numbers={players.map(row => row.seat)} layout={layout} />}
          {players.map((row, index) => {
            const number = row.seat;
            const name = names.find(item => item.number === number)?.name || `玩家${number}`;
            const seat = { number, name, playerId: String(number) };
            const role = roomRoleById(row.role ?? undefined);
            const perceived = row.role && row.perceivedRole ? roomRoleById(row.perceivedRole) : undefined;
            const me = number === book.actorSeat;
            const chosen = selected === number;
            const select = () => setSelected(chosen ? undefined : number);
            const { x, y, labelX, labelY } = layout.positions[index]!;
            const label = role?.name ?? row.role ?? '身份已遮挡';
            return <div key={number} className="seat-position" style={list ? undefined : { left: x, top: y }}>
              <button type="button" aria-label={`${number}号，${name}，${label}${row.alive ? '' : '，死亡'}`}
                className={`game-seat${row.alive ? '' : ' game-seat--dead'}${me ? ' game-seat--me' : ''}${chosen ? ' game-seat--selected' : ''}`}
                aria-pressed={chosen} onClick={select}>
                <SeatPortrait seat={seat} role={role} avatars={false} />
              </button>
              {perceived && <span role="img" aria-label={`${number}号认知角色：${perceived.name}`}
                className={`seat-perceived-role seat-perceived-role--ready${layout.seatSize < 56 ? ' seat-perceived-role--compact' : ''}`}>
                <span className="game-seat seat-perceived-role__portrait" aria-hidden="true"><RoleIcon role={perceived} size={36} /></span>
                <span className="seat-perceived-role__name">{perceived.name}</span>
              </span>}
              <SeatLabels seat={seat} role={role} roleLabel={label} me={me} onClick={select}
                alignment={list && row.role ? row.alignment ?? undefined : undefined}
                style={list ? undefined : { left: labelX - x + layout.seatSize / 2, top: labelY - y + layout.seatSize / 2 }} />
              {row.role && <SeatConditions poisoned={row.poisoned} drunk={row.drunk} />}
            </div>;
          })}
        </div>
      </div>
    </div>
    <div className="grimoire-note" aria-live="polite">
      {current ? <>
        <div><b>{current.seat}号 · {roomRoleById(current.role ?? undefined)?.name ?? current.role ?? '身份已遮挡'}</b>
          <span><GameText text={seatSummary(current)} /></span>
        </div>
        <button type="button" onClick={() => onRelated(current.seat)}>{t('相关日志')}<ChevronRight size={15} /></button>
      </> : t('点座位可查看状态和相关日志')}
    </div>
  </div>;
}
