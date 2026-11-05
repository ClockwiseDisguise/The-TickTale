import type { LiveAccountProfileDto, LiveLogDto, LiveRoleDto, LiveRoomViewDto, LiveSnapshotDto } from '@ticktale/protocol';
import type { RoomSnapshot, Seat } from '../game/model';
import { roleById } from '../game/catalog';

export const roleAsset = (roles: LiveRoleDto[], id: string | undefined | null) => roles.find(role => role.id === id)?.icon;
export const roleName = (roles: LiveRoleDto[], id: string | undefined | null) => roles.find(role => role.id === id)?.name ?? id ?? '尚未分配';

/** 房主与说书人是可并存的职务；玩家/旁观者由是否落座决定。 */
export function memberRoleLabels(room: Pick<LiveRoomViewDto, 'hostId' | 'storytellerId' | 'members'>, accountId: string): string[] {
  const labels: string[] = [];
  if (room.hostId === accountId) labels.push('房主');
  if (room.storytellerId === accountId) labels.push('说书人');
  else {
    const seat = room.members.find(member => member.accountId === accountId)?.seat ?? null;
    labels.push(seat === null ? '旁观者' : `${seat}号玩家`);
  }
  return labels;
}
export function projectedSeats(snapshot: LiveSnapshotDto): Seat[] {
  return Array.from({ length: snapshot.room.seatCount }, (_, index) => {
    const seat = index + 1;
    const member = snapshot.room.members.find(member => member.seat === seat);
    const player = snapshot.game?.players.find(player => player.seat === seat);
    return { id: String(seat), number: seat, playerId: member?.accountId, name: member?.displayName, online: true,
      alive: player?.alive ?? true, deadVoteUsed: player?.deadVoteAvailable === false,
      revealedRole: roleAsset(snapshot.roles, player?.role), revealedFaction: player?.alignment };
  });
}

/** Display adapter only. Every role, life state, ballot and choice originates in the server projection. */
export function ringSnapshot(snapshot: LiveSnapshotDto, profile: LiveAccountProfileDto): RoomSnapshot {
  const game = snapshot.game;
  const host = snapshot.room.storytellerId === profile.id;
  const voting = game?.voting;
  const base = {
    viewer: host ? 'storyteller' as const : 'player' as const,
    phase: !game ? 'setup' as const : game.lifecycle === 'ended' ? 'finished' as const : game.phase,
    dayStage: voting ? 'vote' as const : 'nominations' as const, round: game?.dayNumber ?? 0,
    scriptId: 'tb', seats: projectedSeats(snapshot),
    selfSeatId: String(snapshot.room.members.find(member => member.accountId === profile.id)?.seat ?? ''),
    times: { night: 0, chat: 0, nomination: 0, debate: 0, vote: 5 }, paused: false, startedAt: snapshot.room.createdAt,
    deadline: voting?.deadline, checklist: [], godfather: 0, ownLogs: [], logs: [], messages: [],
    voteResults: [], nominated: [], nominators: [], candidateId: game?.pendingExecution ? String(game.pendingExecution) : null,
    visitPending: false, usedDeclarations: [],
    nomination: voting ? { actorId: String(voting.nominator), targetId: String(voting.nominee), order: voting.order.map(String), cursor: voting.cursor,
      votes: Object.fromEntries(voting.ballots.filter(ballot => ballot.counted !== undefined).map(ballot => [String(ballot.seat), ballot.counted!])),
      hands: Object.fromEntries(voting.ballots.map(ballot => [String(ballot.seat), { raised: ballot.raised, useDeadVote: false }])) } : undefined,
  };
  return host ? { ...base, viewer: 'storyteller', secretSeats: game?.players.map(player => ({ id: String(player.seat), trueRole: roleAsset(snapshot.roles, player.role),
    trueFaction: player.alignment ?? 'good', drunk: player.drunk ?? false, poisoned: player.poisoned ?? false })) ?? [], queue: [], decisions: [], publishLogs: false } : { ...base, viewer: 'player' };
}

function describe(value: unknown, roles: LiveRoleDto[]): string {
  if (value === null) return '无';
  if (typeof value === 'string') return value === 'good' ? '善良' : value === 'evil' ? '邪恶' : roleName(roles, value);
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.map(item => describe(item, roles)).join('、');
  if (typeof value !== 'object') return '';
  const data = value as Record<string, unknown>;
  if (data.type === 'evilRecognition') {
    const demon = data.demon as { seat?: number } | undefined;
    const minions = Array.isArray(data.minions) ? data.minions as { seat: number }[] : [];
    const bluffs = Array.isArray(data.bluffs) ? data.bluffs as string[] : [];
    return `邪恶互认：恶魔为${demon?.seat ?? '未知'}号；爪牙为${minions.map(player => `${player.seat}号`).join('、') || '无'}${bluffs.length ? `；你的三个伪装角色：${bluffs.map(role => roleName(roles, role)).join('、')}` : ''}`;
  }
  if (data.type === 'twoPlayersOneRole' && Array.isArray(data.players)) return `${data.players.map(player => {
    const item = player as { seat: number; alive: boolean }; return `${item.seat}号（${item.alive ? '存活' : '死亡'}）`;
  }).join('、')} 中有一位是${roleName(roles, String(data.role))}`;
  if (data.type === 'noOutsider') return '没有外来者在场';
  if (data.type === 'noMinion') return '没有爪牙在场';
  if (data.type === 'noTownsfolk') return '没有镇民在场';
  const labels: Record<string, string> = { seat: '座位', role: '角色', players: '玩家', roles: '角色', bluffs: '伪装', player: '玩家', target: '目标', source: '来源', information: '信息', query: '获知', answer: '答复', result: '结果', winner: '获胜阵营', reason: '原因', alive: '存活', alignment: '阵营', message: '消息', text: '内容', minions: '爪牙', demons: '恶魔', good: '善良', evil: '邪恶', type: '信息类型' };
  return Object.entries(data).map(([key, item]) => `${labels[key] ?? key}：${describe(item, roles)}`).join('；');
}
export function logText(log: LiveLogDto, roles: LiveRoleDto[]) {
  const names: Record<string, string> = { learned: '获知信息', learn: '获知信息', information: '获知信息', death: '死亡', execution: '处决', nomination: '提名', vote: '投票', phase: '阶段变化', gameStarted: '对局开始', gameEnded: '对局结束', roleChanged: '角色变化' };
  return `${names[log.type] ?? log.type} · ${describe(log.data, roles)}`;
}
export function assetRole(roles: LiveRoleDto[], id: string | undefined | null) { return roleById(roleAsset(roles, id)); }
