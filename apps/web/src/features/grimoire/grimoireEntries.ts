import type { GameDto } from '@ticktale/protocol';
import { roleById } from '../../shared/roles/catalog';

type Grant = NonNullable<GameDto['grimoire']>;
export type ViewedBook = Grant & { state: 'viewing'; id: string; players: NonNullable<Grant['players']> };
export type PlayerNames = readonly { number: number; name?: string }[];

export function canViewBook(book: Grant | undefined, seat: number): book is ViewedBook {
  return book?.state === 'viewing' && !!book.id && book.actorSeat === seat && !!book.players?.length;
}

export function voteLabel(available: boolean) {
  return available ? '仍有死亡票' : '已用死亡票';
}

function joinNames(names: string[], last: string) {
  return names.length < 2 ? names.join('') : names.slice(0, -1).join('、') + last + names.at(-1);
}

// 魔典只读本次展示的座位和获准记录。副本没有记录时也不能从房间日志补全。
export function grimoireEntries(book: ViewedBook, filter?: number) {
  const visible = new Map(book.players.filter(row => row.role).map(row => [row.seat, row]));
  const status: string[] = [];
  const records: string[] = [];
  const rows = book.players.filter(row => filter === undefined || row.seat === filter);
  for (const condition of ['poisoned', 'drunk'] as const) {
    const seats = rows.filter(row => row.role && row[condition]).map(row => `${row.seat}号`);
    if (seats.length) status.push(`${joinNames(seats, '和')}${condition === 'poisoned' ? '中毒' : '醉酒'}。`);
  }
  for (const row of rows) {
    if (!row.alive) status.push(`${row.seat}号已死亡，${voteLabel(row.deadVoteAvailable)}。`);
  }
  const roleName = (id: string) => roleById(id)?.name ?? id;
  for (const record of book.records ?? []) {
    const row = visible.get(record.sourceSeat);
    if (!row?.role) continue;
    const targets = record.kind === 'pair' ? record.targets : record.kind === 'bluffs' ? [] : [record.targetSeat];
    if (!targets.every(seat => visible.has(seat))) continue;
    if (filter !== undefined && row.seat !== filter && !targets.includes(filter)) continue;
    const role = record.kind === 'pair' ? row.perceivedRole ?? row.role : row.role;
    const actor = `${row.seat}号${roleName(role)}`;
    switch (record.kind) {
      case 'pair': records.push(`${actor}的线索指向${record.targets[0]}号和${record.targets[1]}号。`); break;
      case 'master': records.push(`${actor}选择了${record.targetSeat}号作为主人。`); break;
      case 'redHerring': records.push(`${actor}的干扰项是${record.targetSeat}号。`); break;
      case 'protection': records.push(`${actor}正在保护${record.targetSeat}号。`); break;
      case 'bluffs': records.push(`${actor}可伪装成${joinNames(record.roles.map(roleName), '或')}。`); break;
    }
  }
  return [{ title: '当前状态', lines: status }, { title: '角色记录', lines: records }].filter(group => group.lines.length);
}
