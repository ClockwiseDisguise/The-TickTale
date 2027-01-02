import type { TableAction, TableExtras, TravelerView } from '@ticktale/core';
import { isPreparing, type RoomSnapshot, type Seat } from '../model';

export function regularSeats({ seats, extras }: Pick<RoomSnapshot, 'seats' | 'extras'>) {
  if (!extras?.travelers.length) return seats;
  const visitors = new Set(extras.travelers.map(person => person.seat));
  return seats.filter(seat => !visitors.has(seat.number));
}

export function travelerAt(snapshot: RoomSnapshot, seat: Seat) {
  return snapshot.extras?.travelers.find(person => person.seat === seat.number);
}

export function candidates(snapshot: RoomSnapshot) {
  return snapshot.roomMembers.filter(member => !member.storyteller && !member.aiControlled && member.seat === null
    && (isPreparing(snapshot) || snapshot.extras?.requests?.includes(member.id)));
}

type Admission = Omit<Extract<TableAction, { kind: 'admit' }>, 'after'> & { name: string; seat: number };
export type Placement = {
  candidate: Admission | (TravelerView & { kind: 'move' });
  order: readonly number[];
  requested?: boolean;
};
type Origin = 'manager' | 'history';
export type TablePanel =
  | { page: 'manage' | 'fabled' | 'library' | 'all' }
  | { page: 'legend'; id: string; origin?: Origin }
  | { page: 'person' | 'leave' | 'edit'; id: string; origin?: Origin }
  | { page: 'add'; request?: string; draft?: Admission };

export function placementAvailable(snapshot: RoomSnapshot, { candidate, order, requested }: Placement) {
  const table = snapshot.extras;
  if (!table?.canManage || snapshot.viewer !== 'storyteller' || snapshot.phase === 'finished') return false;
  if (table.locked && !(candidate.kind === 'admit' && table.canReserveTraveler)) return false;
  if (order.length !== table.order.length || order.some((seat, index) => seat !== table.order[index])) return false;
  if (candidate.kind === 'move') return table.travelers.some(person => person.id === candidate.id && person.seat === candidate.seat);
  if (table.nextSeat !== candidate.seat || table.travelers.some(person => person.role === candidate.role)
    || table.reservations?.some(person => person.role === candidate.role)) return false;
  return !candidate.accountId || (candidates(snapshot).some(member => member.id === candidate.accountId)
    && (!requested || table.requests?.includes(candidate.accountId)));
}

// 预览只引用原座序中相邻的两个位置。移动时，原位两边的空隙都不能作为新位置。
export function gaps(order: readonly number[], moving: number) {
  return order.flatMap((after, index) => {
    const next = order[(index + 1) % order.length]!;
    return after === moving || next === moving ? [] : [{ after, next, index }];
  });
}

export function placementCommand({ candidate }: Placement, after: number): TableAction {
  if (candidate.kind === 'move') return { kind: 'move', id: candidate.id, after };
  const { accountId, name, role, alignment } = candidate;
  return { kind: 'admit', after, role, alignment, ...(accountId ? { accountId } : { name }) };
}

// 撤销只发送反向操作。座次、人员、角色或传奇已发生其他变化时不再提供撤销。
export function inverseChange(table: TableExtras, action: TableAction) {
  switch (action.kind) {
    case 'move': {
      const person = table.travelers.find(item => item.id === action.id);
      if (!person) return;
      const index = table.order.indexOf(person.seat);
      const previous = table.order[(index + table.order.length - 1) % table.order.length]!;
      const order = table.order.filter(number => number !== person.seat);
      order.splice(order.indexOf(action.after) + 1, 0, person.seat);
      const next = order[(order.indexOf(person.seat) + 1) % order.length];
      return {
        message: `${person.seat}号 ${person.name} 已移至${action.after}号与${next}号之间`,
        undo: { ...action, after: previous }, expected: fingerprint({ ...table, order }),
      };
    }
    case 'fabled': return {
      message: '本局传奇已更新', undo: { ...action, roles: table.fabled },
      expected: fingerprint({ ...table, fabled: action.roles }),
    };
  }
}

export function fingerprint(table: TableExtras) {
  return JSON.stringify([table.order, table.travelers.map(item => [item.id, item.role]), table.fabled]);
}
