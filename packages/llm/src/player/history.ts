import type { PlayerActionRecord, PlayerInformation, PlayerLogEntry, PlayerPhase } from './types.js';

type Entry<T> = T extends PlayerInformation ? Omit<T, 'day' | 'phase'> : never;

export interface PlayerHistoryGroup<T extends PlayerInformation> {
  readonly day: number;
  readonly phase: PlayerPhase;
  readonly entries: readonly Entry<T>[];
}

export interface PlayerPromptHistory {
  readonly information: readonly PlayerHistoryGroup<PlayerInformation>[];
  readonly actions: readonly PlayerHistoryGroup<PlayerActionRecord>[];
  readonly log: readonly PlayerHistoryGroup<PlayerLogEntry>[];
}

/** Only adjacent records share a header: late deliveries must keep their original position. */
export function groupPlayerHistory<T extends PlayerInformation>(records: readonly T[]): readonly PlayerHistoryGroup<T>[] {
  const groups: { day: number; phase: PlayerPhase; entries: Entry<T>[] }[] = [];
  for (const { day, phase, ...entry } of records) {
    let group = groups.at(-1);
    if (!group || group.day !== day || group.phase !== phase) {
      group = { day, phase, entries: [] };
      groups.push(group);
    }
    group.entries.push(entry as Entry<T>);
  }
  return groups;
}
