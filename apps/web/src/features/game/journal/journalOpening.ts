import { demonNotice } from '@ticktale/core';
import { tableHistory } from '../table-extras/history';
import type { GameInformation, JournalEntry, JournalEvent } from '@ticktale/core';
import { journalRoleName } from './journalRendering';
import { joinList, seatName, type JournalReader } from './summaryText';

type Receipt = Extract<JournalEvent, { type: 'information.received' }>;
type Team = Extract<GameInformation, { type: 'teamRecognition' }>;

/** Reconstruct the real roster at the event. A deal may describe a perceived role. */
export function rolesAt(history: readonly JournalEntry[], reader: JournalReader, seq: number) {
  const roles = new Map<number, string>();
  if (!reader.storyteller) return roles;
  for (const { event, actorSeat } of history) {
    if (event.type === 'setup.applied' && event.rule === 'disguise' && actorSeat !== undefined)
      roles.set(actorSeat, event.role);
    // 发牌记录可能只有认知身份。模拟行动的 sourceRole 记录了当时的真实角色。
    if (event.type === 'action.started' && event.mode === 'simulated' && event.sourceRole && actorSeat !== undefined)
      roles.set(actorSeat, event.sourceRole);
    if (event.type === 'information.received' && event.channel === 'setup'
      && event.actualMessage.type === 'identity' && !roles.has(event.recipientSeat))
      roles.set(event.recipientSeat, event.actualMessage.role);
  }
  for (const [seat, role] of reader.seatRoles ?? []) roles.set(seat, role);
  const changed = new Set<number>();
  for (const { event, seq: at } of history) {
    if (event.type !== 'identity.changed') continue;
    if (at <= seq || !changed.has(event.seat)) roles.set(event.seat, at <= seq ? event.after : event.before);
    changed.add(event.seat);
  }
  return roles;
}

/** Build once per history. Only authorized views can label seats with real roles. */
export function journalReaders(history: readonly JournalEntry[], reader: JournalReader) {
  const table = tableHistory(history);
  if (!reader.storyteller || (!reader.seatCount && !reader.seatNames?.size && !reader.seatRoles?.size))
    return (seq: number) => table.read(seq, reader);
  const initial = rolesAt(history, reader, 0);
  const snapshots = [{ seq: 0, roles: initial }];
  for (const { seq, event } of history) {
    if (event.type !== 'identity.changed') continue;
    const roles = new Map(snapshots.at(-1)!.roles);
    roles.set(event.seat, event.after);
    snapshots.push({ seq, roles });
  }
  return (seq: number): JournalReader => table.read(seq, {
    ...reader, eventRoles: snapshots.findLast(snapshot => snapshot.seq <= seq)?.roles ?? initial,
  });
}

export function teamRecognitionText(receipts: Receipt[], roles: ReadonlyMap<number, string>, reader: JournalReader) {
  const label = (seat: number) => {
    const role = roles.get(seat);
    return seatName(seat, reader) + (role && !reader.eventRoles?.has(seat) ? `（${journalRoleName(role)}）` : '');
  };
  const names = (seats: number[]) => joinList(seats.map(label));
  const shown = (players: Team['minions']) => names(players.map(player => player.seat));
  const teams = receipts.flatMap(({ recipientSeat, actualMessage }) => actualMessage.type === 'teamRecognition'
    ? [{ seat: recipientSeat, message: actualMessage }] : []);
  const recipients = (audience: Team['audience']) => [...new Set(teams.filter(t => t.message.audience === audience).map(t => t.seat))];
  const demons = recipients('demon');
  const minions = recipients('minions');
  const matches = (players: Team['minions'], seats: number[]) =>
    players.length === seats.length && seats.every(seat => players.some(player => player.seat === seat));

  const parts: string[] = [];
  if (demons.length && minions.length && teams.every(({ message }) =>
    !message.groupRole && matches(message.minions, minions) &&
    (message.audience === 'demon' || matches(message.demons, demons)))) {
    parts.push(`${names([...demons, ...minions])}互认`);
  } else if (teams.length && teams.every(({ message }) => message.groupRole === 'legion'
    && matches(message.demons, teams.map(team => team.seat)))) {
    parts.push(`${names(teams.map(team => team.seat))}互认`);
  } else {
    // A Magician, Legion or an incomplete delivery can give each side a different view.
    const views = new Map<string, number[]>();
    for (const { seat, message } of teams) {
      const view = demonNotice(message) ? '得知恶魔是' + shown(message.demons)
        : message.groupRole === 'legion' ? `认出了同组的军团玩家${shown(message.demons)}`
        : message.audience === 'demon'
          ? message.minions.length ? `看到的爪牙候选是${shown(message.minions)}` : '没有看到爪牙'
          : message.demons.length ? `看到的恶魔候选是${shown(message.demons)}` : '没有看到恶魔';
      const seats = views.get(view) ?? [];
      if (!seats.includes(seat)) seats.push(seat);
      views.set(view, seats);
    }
    for (const [view, seats] of views) {
      const group = teams.find(team => team.seat === seats[0])?.message;
      if (group?.groupRole === 'legion' && matches(group.demons, seats))
        parts.push(names(seats) + (seats.length === 1 ? '单独醒来' : '同组互认'));
      else parts.push(names(seats) + view);
    }
  }
  const goodLists = new Map<string, number[]>();
  for (const { recipientSeat, actualMessage } of receipts) {
    if (actualMessage.type !== 'alignmentPlayers' || actualMessage.alignment !== 'good') continue;
    const list = shown(actualMessage.players) || '无人';
    goodLists.set(list, [...(goodLists.get(list) ?? []), recipientSeat]);
  }
  for (const [list, seats] of goodLists) parts.push(`${names(seats)}收到的善良玩家名单为${list}`);
  const bluffs = new Map<string, number[]>();
  for (const { recipientSeat, actualMessage } of receipts) {
    if (actualMessage.type !== 'demonBluffs') continue;
    const text = actualMessage.bluffs.length ? (teams.length ? '可以伪装成' : '得知，伪装角色是') + actualMessage.bluffs.map(journalRoleName).join('、') : '未获得伪装角色';
    const seats = bluffs.get(text) ?? [];
    if (!seats.includes(recipientSeat)) seats.push(recipientSeat);
    bluffs.set(text, seats);
  }
  for (const [text, seats] of bluffs) {
    const role = seats.length === 1 && demons.length === 1 && demons[0] === seats[0] ? roles.get(seats[0]!) : undefined;
    parts.push((role ? journalRoleName(role) : names(seats)) + text);
  }
  return parts.join('，') + '。';
}
