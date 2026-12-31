import { isTraveler, travelerDeparture, type Alignment, type JournalEntry } from '@ticktale/core';
import type { RoomSnapshot, Seat } from '../model';
import type { JournalReader } from '../journal/summaryText';

type Stay = {
  end?: number; name?: string; role?: string; alignment?: Alignment;
  roles: { seq: number; role: string }[];
};

// 只使用本视角已经获准的事件。普通旁观者没有发牌记录，仍可按公开离席公告分开两次入座。
export function tableHistory(entries: readonly JournalEntry[]) {
  const stays = new Map<number, Stay[]>();
  function current(seat: number) {
    let visits = stays.get(seat);
    if (!visits) stays.set(seat, visits = []);
    let last = visits.at(-1);
    if (!last || last.end !== undefined) {
      last = { roles: [] };
      visits.push(last);
    }
    return last;
  }

  for (const { event, seq, audience } of entries) {
    const left = audience.kind === 'public' && travelerDeparture(event);
    if (left) {
      const stay = current(left.seat);
      stay.end = seq;
      stay.name = left.name;
    } else if (event.type === 'identity.changed' && isTraveler(event.after)) {
      const stay = current(event.seat);
      stay.role ??= event.before;
      stay.roles.push({ seq, role: event.after });
    } else if (event.type === 'information.received' && event.channel === 'setup'
      && event.actualMessage.type === 'identity' && isTraveler(event.actualMessage.role)) {
      const { role, alignment } = event.actualMessage;
      let stay = current(event.recipientSeat);
      // 旧版记录可能没有离席事件。同一人的编辑会先有 identity.changed。
      if (stay.alignment && stay.roles.at(-1)?.role !== role) {
        stay.end = seq - 1;
        stay = current(event.recipientSeat);
      }
      stay.roles.push({ seq, role });
      stay.alignment = alignment;
    }
  }
  const at = (visits: Stay[], seq: number) => visits.find(stay => stay.end === undefined || stay.end >= seq);
  const currentSeat = (seat: number, seq: number) => !stays.get(seat)?.some(stay => stay.end !== undefined && seq <= stay.end);

  function read(seq: number, reader: JournalReader) {
    if (!stays.size) return reader;
    const roles = new Map(reader.eventRoles);
    let names: Map<number, string> | undefined;
    let selfSeat = reader.selfSeat;
    for (const [seat, visits] of stays) {
      const stay = at(visits, seq);
      if (!stay) continue;
      if (stay.end !== undefined) {
        names ??= new Map(reader.seatNames);
        if (stay.name) names.set(seat, stay.name);
        else names.delete(seat);
        if (seat === selfSeat) selfSeat = undefined;
        roles.delete(seat);
      }
      const role = stay.roles.findLast(change => change.seq <= seq)?.role ?? stay.role;
      if (reader.storyteller && role) roles.set(seat, role);
    }
    return { ...reader, selfSeat, seatNames: names ?? reader.seatNames, eventRoles: roles };
  }

  function colors(seq: number, original: ReadonlyMap<number, Alignment>, truth: boolean) {
    let colors: Map<number, Alignment> | undefined;
    for (const [seat, visits] of stays) {
      const stay = at(visits, seq);
      if (stay?.end === undefined) continue;
      colors ??= new Map(original);
      colors.delete(seat);
      if (truth && stay.alignment) colors.set(seat, stay.alignment);
    }
    return colors ?? original;
  }
  return { read, colors, currentSeat };
}

/** 只用于只读卡片。旧的座次可以引用离席前的公开昵称，不能引用新玩家的头像或身份。 */
export function historicalCardSnapshot(snapshot: RoomSnapshot, eventId?: string): RoomSnapshot {
  if (!eventId) return snapshot;
  const event = snapshot.journal.find(entry => entry.id === eventId);
  if (!event) return snapshot;
  const past = new Map<number, Seat>();
  for (const entry of snapshot.journal) {
    if (entry.seq < event.seq || entry.audience.kind !== 'public') continue;
    const left = travelerDeparture(entry.event);
    if (!left || past.has(left.seat)) continue;
    const current = snapshot.seats.find(seat => seat.number === left.seat);
    past.set(left.seat, { id: current?.id ?? String(left.seat), number: left.seat, name: left.name,
      alive: true, online: false, deadVoteUsed: false });
  }
  if (!past.size) return snapshot;
  const seats = [...snapshot.seats.filter(seat => !past.has(seat.number)), ...past.values()];
  if ('secretSeats' in snapshot) {
    const ids = new Set(Array.from(past.values(), seat => seat.id));
    return { ...snapshot, seats, secretSeats: snapshot.secretSeats.filter(seat => !ids.has(seat.id)) };
  }
  return { ...snapshot, seats };
}
