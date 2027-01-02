import { activeTableRole, afterSeat, MAX_TRAVELERS, tableRoles, type AccountId, type Alignment, type CharacterRegistry, type GameState, type TableExtras } from '@ticktale/core';
import type { GameSession } from '../game-session.js';
import type { Room } from '../room.js';
import { RoomError } from '../errors.js';

export interface Traveler {
  id: string;
  seat: number;
  accountId: AccountId;
  role: string;
  alignment: Alignment;
  virtual?: true;
}

export interface TableRoster {
  travelers: Traveler[];
  fabled: string[];
  order: number[];
  requests: AccountId[];
  exile?: NonNullable<TableExtras['exile']>;
  attempts?: { day: number; ids: string[] };
}

const ordinary = (room: Room) => Array.from({ length: room.seatCount }, (_, i) => i + 1);
export function tableFor(room: Room): TableRoster {
  return room.table ?? { travelers: [], fabled: [], requests: [], order: ordinary(room) };
}

export function supportsTable(registry: CharacterRegistry) {
  return tableRoles.some(role => role.category === 'traveler' && registry.get(role.id)?.team === role.category);
}

export function nextTravelerSeat(room: Room, reserved: NonNullable<TableExtras['reservations']> = []) {
  const table = tableFor(room);
  if (table.travelers.length + reserved.length >= MAX_TRAVELERS) return;
  for (let n = room.seatCount + 1; n <= 20; n++) {
    if (!table.order.includes(n) && !reserved.some(item => item.seat === n)) return n;
  }
}

export function canJoinRunningRoom(room: Room) {
  return room.status === 'playing' && room.storyteller.kind === 'human' && room.spectatorVisibility === 'public';
}

export function canApply(room: Room, actor?: AccountId) {
  if (room.storyteller.kind !== 'human' || (room.status !== 'lobby' && !canJoinRunningRoom(room))) return false;
  if (!actor) return true;
  const member = room.members.find(m => m.accountId === actor);
  return member?.seat === null && !member.ai && actor !== room.storyteller.accountId;
}

export function canWhisper(session: GameSession | undefined, from: number, to: number) {
  if (!session?.initialized || session.closed || !activeTableRole(session.state, 'matron')) return true;
  const order = afterSeat(session.state, from);
  return order[0]?.seat === to || order.at(-2)?.seat === to;
}

export function tableBusy(room: Room, session?: GameSession) {
  return room.status === 'playing' && (!session || !session.initialized || session.closed || session.busy ||
    session.pending.length > 0 || !!session.state.dayState.acceptedNomination || !!room.table?.exile);
}

export function activeTable(room: Room, state?: GameState): TableRoster {
  const table = tableFor(room);
  if (!state) return table;
  return { ...table, order: state.players.map(p => p.seat), travelers: table.travelers.map(t => {
    const current = state.players.find(p => p.seat === t.seat);
    return current ? { ...t, alignment: current.alignment, role: current.role } : t;
  }) };
}

/** Never spread a private roster into a room view. */
export function projectTable(room: Room, actor?: AccountId, session?: GameSession): TableExtras {
  const state = session?.initialized ? session.state : undefined;
  const table = activeTable(room, state);
  const host = room.storyteller.kind === 'human' && room.storyteller.accountId === actor;
  const manage = host && (room.status === 'lobby' || room.status === 'playing');
  const canRequest = canApply(room, actor);
  const attempts = table.attempts?.day === state?.dayNumber ? table.attempts?.ids : undefined;
  const reservations = manage && session ? session.nightReservations.list.filter(item => !table.order.includes(item.seat)) : [];
  const nextSeat = nextTravelerSeat(room, reservations);
  return {
    order: [...table.order], fabled: [...table.fabled],
    travelers: table.travelers.map(({ seat, accountId, id, role, alignment }) => ({
      seat, accountId, id, role, name: room.members.find(m => m.accountId === accountId)?.displayName ?? String(seat),
      ...(host || actor === accountId ? { alignment } : {}),
    })),
    ...(manage ? { canManage: true, requests: table.requests.filter(id => !reservations.some(r => r.accountId === id)),
      ...(nextSeat ? { nextSeat } : {}),
      ...(session?.nightReservations.available ? { canReserveTraveler: true } : {}),
      ...(reservations.length ? { reservations } : {}),
    } : {}),
    ...(canRequest ? { canRequest: true, ...(actor && table.requests.includes(actor) ? { requested: true } : {}) } : {}),
    ...(tableBusy(room, session) ? { locked: true } : {}),
    ...(table.exile ? { exile: structuredClone(table.exile) } : {}),
    ...(attempts ? { exiledToday: table.travelers.filter(t => attempts.includes(t.id)).map(t => t.seat) } : {}),
  };
}

/** After a normal lobby change, retain clockwise anchors by stable identity. */
export function reconcileLobby(before: Room, after: Room) {
  if (!after.table || after.status !== 'lobby') return;
  const table = after.table;
  const members = new Map(after.members.map(m => [m.accountId, m]));
  table.requests = table.requests.filter(id => canApply(after, id));
  if (after.storyteller.kind !== 'human') {
    if (table.travelers.length || table.fabled.length) throw new RoomError('role-conflict', '请先移除旅行者和传奇');
    delete after.table;
    return;
  }
  if (!before.table || !table.travelers.length) {
    if (!table.travelers.length) table.order = ordinary(after);
    return;
  }
  table.travelers = table.travelers.filter(t => members.has(t.accountId));
  const shift = after.seatCount - before.seatCount;
  const remap = new Map<number, number>();
  for (let i = 0; i < before.seatCount; i++) {
    const index = before.seatIds && after.seatIds ? after.seatIds.indexOf(before.seatIds[i]!) : i;
    if (index >= 0 && index < after.seatCount) remap.set(i + 1, index + 1);
  }
  for (const t of table.travelers) {
    const member = members.get(t.accountId)!;
    if (shift === 0 && member.seat !== t.seat) throw new RoomError('role-conflict', '请先安排旅行者离席');
    if (t.seat + shift > 20) throw new RoomError('invalid-player-count', '座位已满');
    remap.set(t.seat, t.seat + shift);
    member.seat = t.seat += shift;
  }
  table.order = table.order.flatMap(n => remap.get(n) ?? []);
  for (const n of ordinary(after)) if (!table.order.includes(n)) table.order.push(n);
}
