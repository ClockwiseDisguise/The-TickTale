import type {
  PlayerChatSpeaker, PlayerInformation, PlayerPhase, PrivateChatEntry, PublicChatEntry,
} from './types.js';

export type PlayerPromptSpeaker = number | { readonly kind: 'storyteller' | 'spectator'; readonly name: string };

export interface PromptPublicChatEntry {
  readonly from: PlayerPromptSpeaker;
  readonly text: string;
}

export interface PromptPrivateChatEntry {
  readonly channel: 'direct' | 'evil';
  readonly from: PlayerPromptSpeaker;
  readonly to?: PlayerPromptSpeaker;
  readonly text: string;
}

export interface PlayerHistoryGroup<T> {
  readonly day: number;
  readonly phase: PlayerPhase;
  readonly entries: readonly T[];
}

export interface PlayerOwnStatement {
  readonly day: number;
  readonly phase: PlayerPhase;
  readonly channel: 'public' | 'direct' | 'evil';
  readonly to?: PlayerPromptSpeaker;
  readonly text: string;
}

export function promptSpeaker(speaker: PlayerChatSpeaker): PlayerPromptSpeaker {
  return typeof speaker === 'number' ? speaker : { kind: speaker.kind, name: speaker.name };
}

/** Fold a long day in 25-message blocks without changing yesterday's prefix as today grows. */
function retainedPublicChat(records: readonly PublicChatEntry[], minDay: number): PublicChatEntry[] {
  const remaining = new Map<number, number>();
  for (const row of records) {
    if (row.day >= minDay) remaining.set(row.day, (remaining.get(row.day) ?? 0) + 1);
  }
  for (const [day, count] of remaining) remaining.set(day, Math.max(0, Math.ceil((count - 60) / 25)) * 25);
  return records.filter(row => {
    const drop = remaining.get(row.day);
    if (drop === undefined) return false;
    if (drop === 0) return true;
    remaining.set(row.day, drop - 1);
    return false;
  });
}

function conversationPeer(speaker: PlayerChatSpeaker | undefined) {
  return typeof speaker === 'object' ? JSON.stringify([speaker.kind, speaker.id]) : String(speaker);
}

/** Both directions share one quota. Preserve delivery order across conversations. */
function retainedPrivateChat(records: readonly PrivateChatEntry[], minDay: number): PrivateChatEntry[] {
  const counts = new Map<string, number>();
  const retained: PrivateChatEntry[] = [];
  for (let i = records.length - 1; i >= 0; i--) {
    const row = records[i]!;
    if (row.day < minDay) continue;
    const key = row.channel === 'evil' ? 'evil'
      : JSON.stringify([conversationPeer(row.from), conversationPeer(row.to)].sort());
    const count = counts.get(key) ?? 0;
    if (count >= 12) continue;
    counts.set(key, count + 1);
    retained.push(row);
  }
  return retained.reverse();
}

export function selectPublicChatForPrompt(
  records: readonly PublicChatEntry[],
  currentDay: number,
): readonly PlayerHistoryGroup<PromptPublicChatEntry>[] {
  const retained = retainedPublicChat(records, Math.max(0, currentDay - 1));
  return groupByDayPhase(retained.map(row => ({
    id: row.id,
    day: row.day,
    phase: row.phase,
    from: promptSpeaker(row.from),
    text: row.text,
  })));
}

export function selectPrivateChatForPrompt(
  records: readonly PrivateChatEntry[],
  currentDay: number,
): readonly PlayerHistoryGroup<PromptPrivateChatEntry>[] {
  const retained = retainedPrivateChat(records, Math.max(0, currentDay - 1));
  return groupByDayPhase(retained.map(row => ({
    id: row.id,
    day: row.day,
    phase: row.phase,
    channel: row.channel,
    from: promptSpeaker(row.from),
    ...(row.to === undefined ? {} : { to: promptSpeaker(row.to) }),
    text: row.text,
  })));
}

export function extractOwnStatements(
  publicChat: readonly PublicChatEntry[],
  privateChat: readonly PrivateChatEntry[],
  selfSeat: number,
  minChatDay = 0,
): readonly PlayerOwnStatement[] {
  const statements: PlayerOwnStatement[] = [];
  for (const row of retainedPublicChat(publicChat, minChatDay)) {
    if (row.from !== selfSeat) continue;
    statements.push({ day: row.day, phase: row.phase, channel: 'public', text: row.text });
  }
  for (const row of retainedPrivateChat(privateChat, minChatDay)) {
    if (row.from !== selfSeat) continue;
    statements.push({
      day: row.day,
      phase: row.phase,
      channel: row.channel,
      ...(row.to === undefined ? {} : { to: promptSpeaker(row.to) }),
      text: row.text,
    });
  }
  return statements;
}

export function extractRecentOpenings(
  publicChat: readonly PublicChatEntry[],
  selfSeat: number,
  limit = 3,
): readonly string[] {
  const openings: string[] = [];
  const starts = new Map<string, number>();
  for (let i = publicChat.length - 1; i >= 0; i--) {
    const row = publicChat[i]!;
    if (row.from !== selfSeat) continue;
    const chars = [...row.text.trim()];
    const prefix = chars.slice(0, 6).join('');
    if (openings.length < limit && prefix && !openings.includes(prefix)) openings.push(prefix);
    if (chars.length >= 4) {
      const start = chars.slice(0, 4).join('');
      starts.set(start, (starts.get(start) ?? 0) + 1);
    }
  }
  // Keep all recent six-character cues, plus up to two repeated stems even
  // when only the ending changed or the speaker took a break.
  const repeated = [...starts.keys()].filter(key => starts.get(key)! >= 2 && !openings.includes(key));
  return limit > 0 ? [...openings, ...repeated.slice(0, 2)] : [];
}

/** Only adjacent records share a header: late deliveries must keep their original position. */
export function groupPlayerHistory<T extends PlayerInformation>(
  records: readonly T[],
): readonly PlayerHistoryGroup<Omit<T, 'id' | 'day' | 'phase'>>[] {
  return groupByDayPhase(records);
}

function groupByDayPhase<T extends { readonly id: string; readonly day: number; readonly phase: PlayerPhase }>(
  records: readonly T[],
): readonly PlayerHistoryGroup<Omit<T, 'id' | 'day' | 'phase'>>[] {
  const groups: { day: number; phase: PlayerPhase; entries: Omit<T, 'id' | 'day' | 'phase'>[] }[] = [];
  for (const { id: _id, day, phase, ...entry } of records) {
    let group = groups.at(-1);
    if (!group || group.day !== day || group.phase !== phase) {
      group = { day, phase, entries: [] };
      groups.push(group);
    }
    group.entries.push(entry as Omit<T, 'id' | 'day' | 'phase'>);
  }
  return groups;
}
