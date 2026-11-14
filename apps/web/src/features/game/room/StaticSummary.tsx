import type { RoomSnapshot } from '../model';
import { roomMembersOf } from './roomMembers';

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
