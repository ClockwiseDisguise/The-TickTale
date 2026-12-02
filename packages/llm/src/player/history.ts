import type { PlayerActionRecord, PlayerChatSpeaker, PlayerInformation, PlayerLogEntry, PlayerPhase } from './types.js';

type Entry<T> = T extends PlayerInformation ? Omit<T, 'id' | 'day' | 'phase'> : never;
export type PlayerPromptSpeaker = number | { readonly kind: 'storyteller' | 'spectator'; readonly name: string };
type PromptLogEntry = PlayerInformation & (
  | { readonly kind: 'chat'; readonly channel?: 'evil'; readonly from: PlayerPromptSpeaker; readonly to?: PlayerPromptSpeaker }
  | { readonly kind: 'public' | 'death' }
);

export interface PlayerHistoryGroup<T extends PlayerInformation> {
  readonly day: number;
  readonly phase: PlayerPhase;
  readonly entries: readonly Entry<T>[];
}

export interface PlayerPromptHistory {
  readonly information: readonly PlayerHistoryGroup<PlayerInformation>[];
  readonly actions: readonly PlayerHistoryGroup<PlayerActionRecord>[];
  readonly publicLog: readonly PlayerHistoryGroup<PromptLogEntry>[];
  readonly privateLog: readonly PlayerHistoryGroup<PromptLogEntry>[];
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

export function extractOwnStatements(records: readonly PlayerLogEntry[], selfSeat: number): readonly PlayerOwnStatement[] {
  const statements: PlayerOwnStatement[] = [];
  for (const row of records) {
    if (row.kind !== 'chat' || row.from !== selfSeat) continue;
    const channel = row.channel === 'evil' ? 'evil' : row.to !== undefined ? 'direct' : 'public';
    statements.push({
      day: row.day,
      phase: row.phase,
      channel,
      ...(row.to === undefined ? {} : { to: promptSpeaker(row.to) }),
      text: row.text,
    });
  }
  return statements;
}

export function isPublicPlayerLogEntry(row: PlayerLogEntry): boolean {
  return row.kind === 'public' || row.kind === 'death'
    || (row.kind === 'chat' && row.channel !== 'evil' && row.to === undefined);
}

export function splitPlayerLog(records: readonly PlayerLogEntry[]): Pick<PlayerPromptHistory, 'publicLog' | 'privateLog'> {
  const publicRows: PlayerLogEntry[] = [];
  const privateRows: PlayerLogEntry[] = [];
  for (const row of records) {
    (isPublicPlayerLogEntry(row) ? publicRows : privateRows).push(row);
  }
  return { publicLog: groupPlayerLog(publicRows), privateLog: groupPlayerLog(privateRows) };
}

export function groupPlayerLog(records: readonly PlayerLogEntry[]): readonly PlayerHistoryGroup<PromptLogEntry>[] {
  const projected: PromptLogEntry[] = records.map(row => row.kind === 'chat' ? {
    ...row, from: promptSpeaker(row.from), ...(row.to === undefined ? {} : { to: promptSpeaker(row.to) }),
  } : row);
  return groupPlayerHistory(projected);
}

/** Only adjacent records share a header: late deliveries must keep their original position. */
export function groupPlayerHistory<T extends PlayerInformation>(records: readonly T[]): readonly PlayerHistoryGroup<T>[] {
  const groups: { day: number; phase: PlayerPhase; entries: Entry<T>[] }[] = [];
  for (const { id: _id, day, phase, ...entry } of records) {
    let group = groups.at(-1);
    if (!group || group.day !== day || group.phase !== phase) {
      group = { day, phase, entries: [] };
      groups.push(group);
    }
    group.entries.push(entry as Entry<T>);
  }
  return groups;
}
