import type { AdminRoomHistoryResponse, AdminRoomListResponse } from '@ticktale/protocol';
import { ChevronRight } from 'lucide-react';
import { CompactMenu } from '../../shared/ui/CompactControls';
import { beijingTime } from './activity';
import './room-history.css';

type Room = AdminRoomHistoryResponse['rooms'][number];
type OpenGame = (gameId: string) => void;
export const historyStatus = { closed: '已关闭', interrupted: '已中断', archived: '仅有对局记录' };

export function RoomOverview({ total, overview }: { total: number; overview: AdminRoomHistoryResponse['overview'] | AdminRoomListResponse['overview'] }) {
  if (!overview) return null;
  const metrics = {
    房间: total,
    ...('games' in overview ? { 已发牌对局: overview.games } : { 进行中: overview.playing, 成员: overview.members }),
    含游客: overview.guests, 账号与游客同桌: overview.mixed, '含 AI': overview.ai,
  };
  return <dl className="room-overview" aria-label="筛选结果概览">
    {Object.entries(metrics).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
  </dl>;
}

export function RoomGames({ ids, open }: { ids: string[]; open: OpenGame }) {
  return ids.length ? <div className="room-games">
    {ids.map((id, index) => <button key={id} type="button" className="text-button" onClick={() => open(id)}>
      {ids.length === 1 ? '查看对局' : `第 ${index + 1} 局`}
    </button>)}
  </div> : <span className="admin-table__muted">未发牌</span>;
}

function composition(room: Room) {
  const identity = !room.hasGuests ? '无游客' : room.mixed === null ? '含游客' : room.mixed ? '账号与游客同桌' : '仅游客';
  return [identity, room.peakGuests && `游客峰值 ${room.peakGuests}`,
    room.peakAi ? `AI 玩家峰值 ${room.peakAi}` : room.hasAi && '含 AI'].filter(Boolean).join(' · ');
}

function roomTime(at: number | null) {
  return at !== null && Number.isFinite(new Date(at).getTime()) ? beijingTime(at) : '未知';
}

function times(room: Room) {
  if (room.status === 'archived') return <>发牌 {roomTime(room.lastSeen)}</>;
  return <>创建 {roomTime(room.createdAt)}<small>{room.status === 'interrupted'
    ? `最后更新 ${roomTime(room.lastSeen)}` : `关闭 ${roomTime(room.closedAt)}`}</small></>;
}

function peak(room: Room) {
  return room.peakMembers === null ? '峰值未知' : `峰值 ${room.peakMembers} 人`;
}

export function RoomHistory({ rows, open, compact }: { rows: Room[]; open: OpenGame; compact: boolean }) {
  if (compact) return <ul className="management-rows">
    {rows.map(room => <li key={room.instanceId}>
      <CompactMenu title={room.title || '#' + room.roomId} className="management-row" trigger={<>
        <span><strong>{room.title || '房名未知'} · #{room.roomId}</strong>
          <small>{historyStatus[room.status]} · {roomTime(room.lastSeen)}</small>
          <small>{peak(room)} · {composition(room)}</small></span>
        <small>{room.gameIds.length} 局</small><ChevronRight size={15} />
      </>}>
        <p>#{room.roomId} · {historyStatus[room.status]}</p>
        <p className="room-history-time">{times(room)}</p>
        <p>房主 {room.hostDisplayName || '未知'}{room.starterDisplayName && ' · 开局人 ' + room.starterDisplayName}</p>
        <p>{room.scriptName || '剧本未知'} · {room.seatCount} 座</p>
        <p>{peak(room)} · {composition(room)}</p>
        <RoomGames ids={room.gameIds} open={open} />
      </CompactMenu>
    </li>)}
  </ul>;
  return <div className="admin-table-wrap"><table className="admin-table admin-rooms" aria-label="历史房间">
    <thead><tr><th>房间 / 房主</th><th>状态 / 时间</th><th>剧本 / 开局人</th><th>成员</th><th>同桌对局</th></tr></thead>
    <tbody>{rows.map(room => <tr key={room.instanceId}>
      <td><strong className="admin-table__primary">{room.title || '房名未知'}</strong>
        <small>#{room.roomId} · 房主 {room.hostDisplayName || '未知'}</small></td>
      <td><span className="admin-badge">{historyStatus[room.status]}</span><div className="room-history-time">{times(room)}</div></td>
      <td>{room.scriptName || '—'}{room.seatCount && ` · ${room.seatCount} 座`}
        {room.starterDisplayName && <small>开局人 <b className="archive-starter">{room.starterDisplayName}</b></small>}</td>
      <td>{peak(room)}<small>{composition(room)}</small></td>
      <td>{room.gameIds.length} 局<RoomGames ids={room.gameIds} open={open} /></td>
    </tr>)}</tbody>
  </table></div>;
}
