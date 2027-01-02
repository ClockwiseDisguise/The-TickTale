import {
  activeTableRole, isVisibleText, tableRole, type AccountId, type TableAction, type TableUpdate,
} from '@ticktale/core';
import type { Room } from '../room.js';
import type { GameSession } from '../game-session.js';
import type { RoomManagerDeps } from '../manager/types.js';
import { requireMember, requireStoryteller, isHumanStoryteller } from '../lobby.js';
import { RoomError } from '../errors.js';
import { activeTable, canApply, nextTravelerSeat, tableBusy, tableFor, type TableRoster } from './roster.js';

function reject(message: string): never { throw new RoomError('command-not-allowed', message); }

export function requestSeat(room: Room, actor: AccountId, add: boolean) {
  requireMember(room, actor);
  if (!canApply(room, actor)) throw new RoomError('forbidden', '只有未入座的旁观者可以申请入座');
  const table = room.table = tableFor(room);
  if (table.requests.includes(actor) === add) return false;
  if (add) table.requests.push(actor);
  else table.requests = table.requests.filter(id => id !== actor);
  return true;
}

function insert(order: number[], seat: number, after: number) {
  const others = order.filter(s => s !== seat);
  const anchor = others.indexOf(after);
  if (anchor < 0) throw new RoomError('invalid-seat', '请重新选择入座位置');
  others.splice(anchor + 1, 0, seat);
  return others;
}

function exile(room: Room, actor: AccountId, action: Extract<TableAction, { kind: 'support' | 'settleExile' | 'exile' }>,
  table: TableRoster, session: GameSession | undefined, manual: boolean) {
  if (!session?.initialized || session.state.phase !== 'day' || session.state.dayState.dayEnded) reject('仅在白天可发起流放');
  const { state } = session;
  const member = requireMember(room, actor);
  const host = isHumanStoryteller(room, actor);
  if (action.kind === 'settleExile') {
    requireStoryteller(room, actor);
    const poll = table.exile;
    if (!poll) reject('当前没有流放表决');
    const { seat, threshold, supporters } = poll;
    const passed = supporters.length >= threshold;
    if (action.spare && activeTableRole(state, 'deviant')?.seat !== seat) reject('该旅行者无法免于流放');
    const killed = passed && !action.spare;
    delete table.exile;
    return { fact: { key: 'table.exileResult', seat, value: { votes: supporters.length, passed, killed } },
      announcement: seat + '号的流放表决有 ' + supporters.length + ' 人支持，' +
      (killed ? '流放通过。' : passed ? '流放通过，但该玩家没有死亡。' : '流放未通过。'), ...(killed ? { exiled: seat } : {}) };
  }
  if (member.seat === null && !(host && manual)) throw new RoomError('forbidden', '只有玩家可以参与流放');
  if (action.kind === 'exile') {
    if (table.exile) reject('请先结算当前流放表决');
    const traveler = table.travelers.find(t => t.id === action.id);
    if (!traveler || !state.players.some(p => p.seat === traveler.seat && p.alive)) reject('请选择存活的旅行者');
    if (table.attempts?.day !== state.dayNumber) table.attempts = { day: state.dayNumber, ids: [] };
    if (table.attempts.ids.includes(action.id)) reject('今天已对该旅行者发起过流放');
    table.attempts.ids.push(action.id);
    table.exile = { seat: traveler.seat, proposer: member.seat ?? 0, threshold: Math.ceil(state.players.length / 2), supporters: [] };
    return { fact: { key: 'table.exile', seat: traveler.seat, value: member.seat ?? 0 },
      announcement: (member.seat ? member.seat + '号' : '说书人') + '发起了对' + traveler.seat + '号的流放表决。' };
  }
  const poll = table.exile;
  if (!poll) reject('当前没有流放表决');
  const seat = action.seat ?? member.seat;
  if (seat === null || !table.order.includes(seat) || (seat !== member.seat && !(host && manual))) {
    throw new RoomError('forbidden', '只能更改自己的表决');
  }
  poll.supporters = poll.supporters.filter(n => n !== seat);
  if (action.support) poll.supporters.push(seat);
  return { announcement: '' };
}

export function changeTable(room: Room, session: GameSession | undefined, actor: AccountId,
  action: Exclude<TableAction, { kind: 'request' | 'withdraw' }>, deps: RoomManagerDeps, now: number,
  reservedSeat?: number): TableUpdate {
  const state = session?.initialized ? session.state : undefined;
  const settlement = action.kind === 'support' || action.kind === 'settleExile';
  const nightAdmission = action.kind === 'admit' && action.afterAction && reservedSeat && state?.phase === 'night';
  if (tableBusy(room, session) && !nightAdmission && !(settlement && room.table?.exile && !session?.busy && state))
    throw new RoomError('game-busy', '请等当前行动或表决结束后再试');
  const table = room.table = activeTable(room, state);
  const change = (): Pick<TableUpdate, 'announcement' | 'exiled' | 'fact'> => {
    if (action.kind === 'exile' || action.kind === 'support' || action.kind === 'settleExile')
      return exile(room, actor, action, table, session, !!deps.manualProgression);
    requireStoryteller(room, actor);
    if (action.kind === 'fabled') {
      if (new Set(action.roles).size !== action.roles.length || action.roles.some(id => tableRole(id)?.category !== 'fabled'))
        reject('请选择有效且不重复的传奇角色');
      const added = action.roles.filter(r => !table.fabled.includes(r));
      const dropped = table.fabled.filter(r => !action.roles.includes(r));
      table.fabled = [...action.roles];
      const names = (ids: string[]) => ids.map(id => tableRole(id)!.name).join('、');
      return { announcement: [added.length ? '加入传奇角色' + names(added) : '', dropped.length ? '移除传奇角色' + names(dropped) : ''].filter(Boolean).join('，') };
    }
    if (action.kind === 'admit' || action.kind === 'edit') {
      if (tableRole(action.role)?.category !== 'traveler' || deps.registry.get(action.role)?.team !== 'traveler'
        || table.travelers.some(t => t.role === action.role && (action.kind === 'admit' || action.id !== t.id)))
        throw new RoomError('invalid-role-assignment', '请选择一名未在场的旅行者');
    }
    if (action.kind === 'admit') {
      const seat = reservedSeat ?? nextTravelerSeat(room);
      if (!seat || table.order.includes(seat)) throw new RoomError('room-full', '旅行者座位已满');
      const accountId = action.accountId as AccountId;
      if (!accountId || !['good', 'evil'].includes(action.alignment)) reject('请确认入座玩家和阵营');
      const virtual = deps.manualProgression && /^traveler-actor-[a-f0-9]{32}$/.test(accountId)
        && !room.members.some(m => m.accountId === accountId);
      if (virtual) {
        if (!action.name || !isVisibleText(action.name, 24)) reject('请填写有效的昵称');
        if (room.members.length >= room.memberLimit) throw new RoomError('room-full', '房间已满');
        room.members.push({ accountId, displayName: action.name, joinedAt: now, seat: null });
      }
      const member = requireMember(room, accountId);
      if (member.seat !== null || member.ai || isHumanStoryteller(room, accountId) ||
        (!virtual && !canApply(room, accountId)) ||
        (room.status === 'playing' && !virtual && !table.requests.includes(accountId)))
        throw new RoomError('role-conflict', '请从待入座的玩家中选择');
      member.seat = seat;
      table.requests = table.requests.filter(id => id !== accountId);
      table.travelers.push({ seat, accountId, id: 'traveler-' + (room.version + 1), role: action.role, alignment: action.alignment, ...(virtual ? { virtual: true } : {}) });
      table.order = insert(table.order, seat, action.after);
      return { fact: { key: 'table.arrive', seat, value: action.role },
        announcement: seat + '号以旅行者「' + tableRole(action.role)!.name + '」入座。' };
    }
    const guest = table.travelers.find(t => t.id === action.id);
    if (!guest) throw new RoomError('invalid-seat', '该旅行者已离席');
    if (action.kind === 'move') {
      table.order = insert(table.order, guest.seat, action.after);
      return { fact: { key: 'table.move', seat: guest.seat, value: action.after },
        announcement: guest.seat + '号移至' + action.after + '号的顺时针下一席。' };
    }
    if (action.kind === 'edit') {
      guest.role = action.role;
      return { fact: { key: 'table.edit', seat: guest.seat, value: action.role },
        announcement: guest.seat + '号的旅行者角色为「' + tableRole(guest.role)!.name + '」。' };
    }
    if (action.kind !== 'depart') reject('不支持的操作');
    const name = requireMember(room, guest.accountId).displayName;
    if (guest.virtual) room.members = room.members.filter(m => m.accountId !== guest.accountId);
    else requireMember(room, guest.accountId).seat = null;
    table.order = table.order.filter(seat => seat !== guest.seat);
    table.travelers = table.travelers.filter(t => t !== guest);
    return { fact: { key: 'table.leave', seat: guest.seat, value: name },
      announcement: guest.seat + '号旅行者已离席。' };
  };
  const result = change();
  return { ...result, polling: !!table.exile, order: table.order, fabled: table.fabled, travelers: table.travelers.map(({seat, role, alignment}) => ({seat, role, alignment})) };
}
