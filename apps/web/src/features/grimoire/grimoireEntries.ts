import { grimoireEventSeats } from '@ticktale/core';
import type { GameDto } from '@ticktale/protocol';
import { journalGroups } from '../game/journal/journalGroups';
import { renderInformation } from '../game/journal/journalRendering';
import { joinNames, seatName } from '../game/journal/summaryText';

type Grant = NonNullable<GameDto['grimoire']>;
export type ViewedBook = Grant & { state: 'viewing'; id: string; players: NonNullable<Grant['players']> };
export type PlayerNames = readonly { number: number; name?: string }[];

export function canViewBook(book: Grant | undefined, seat: number): book is ViewedBook {
  return book?.state === 'viewing' && !!book.id && book.actorSeat === seat && !!book.players?.length;
}

export function voteLabel(available: boolean) {
  return available ? '仍有死亡票' : '已用死亡票';
}

// 这里仅显示查看时仍有效的状态。双目标标记没有被告知的角色或判断结果。
export function grimoireStatus(book: ViewedBook, names: PlayerNames, filter?: number) {
  const reader = { seatNames: new Map(names.flatMap(item => item.name ? [[item.number, item.name] as const] : [])) };
  const name = (seat: number) => seatName(seat, reader);
  const rows = book.players.filter(row => filter === undefined || row.seat === filter);
  const status: string[] = [];
  for (const condition of ['poisoned', 'drunk'] as const) {
    const seats = rows.filter(row => row.role && row[condition]).map(row => row.seat);
    if (seats.length) status.push(`${joinNames(seats, reader)}${condition === 'poisoned' ? '中毒' : '醉酒'}。`);
  }
  for (const row of rows) {
    if (!row.alive) status.push(`${name(row.seat)}已死亡，${voteLabel(row.deadVoteAvailable)}。`);
  }
  for (const record of book.records ?? []) {
    if (record.kind === 'bluffs' && (!filter || filter === record.sourceSeat)) {
      status.push(`${name(record.sourceSeat)} · ${renderInformation({ type: 'demonBluffs', bluffs: record.roles })}`);
    }
    if (record.kind === 'pair' && (!filter || filter === record.sourceSeat || record.targets.includes(filter))) {
      status.push(`${name(record.sourceSeat)}的线索指向${joinNames(record.targets, reader)}。`);
    }
  }
  return status;
}

// 与对局日志共用整句生成和行动合并。history 也只能来自本次授权，不能回读房间日志。
export function grimoireGroups(book: ViewedBook, names: PlayerNames, filter?: number) {
  const entries = book.timeline ?? [];
  const seats = book.players.map(row => ({
    number: row.seat, name: names.find(item => item.number === row.seat)?.name,
    revealedRole: row.role ?? undefined, revealedFaction: row.role ? row.alignment ?? undefined : undefined,
  }));
  const groups = journalGroups(entries, seats, { storyteller: true }, entries);
  return groups.map(group => ({
    ...group,
    rows: group.rows.filter(row => {
      if (row.entries.every(entry => entry.category === 'process')) return false;
      return filter === undefined || row.entries.some(({ actorSeat, event }) =>
        actorSeat === filter || grimoireEventSeats(event)?.includes(filter));
    }),
  })).filter(group => group.rows.length).reverse();
}
