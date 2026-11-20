import type { JournalEntry } from '@ticktale/core';
import { describe, expect, it } from 'vitest';
import { journalPage, journalPageSize } from '../src/journal-page.js';

const plain = (seq: number): JournalEntry => ({
  id: `j${seq}`, seq, day: 0, phase: 'day', category: 'process',
  audience: { kind: 'public' }, event: { type: 'game.started' },
} as JournalEntry);

/** 单条约 58KB：1000 张选票是条目允许的最大规模之一。 */
const bulky = (seq: number): JournalEntry => ({
  id: `j${seq}`, seq, day: 1, phase: 'day', category: 'publicAction',
  audience: { kind: 'public' },
  event: {
    type: 'vote.cast', nominee: 1,
    casts: Array.from({ length: 1000 }, (_, index) => ({ voter: index % 50 + 1, inFavor: index % 2 === 0, deadVoteConsumed: false })),
  },
} as JournalEntry);

describe('journal page bounds', () => {
  it('clamps the requested limit to the history page size', () => {
    expect(journalPageSize(0)).toBe(1);
    expect(journalPageSize(1000)).toBe(200);
    const page = journalPage(Array.from({ length: 201 }, (_, index) => plain(index + 1)), 1000);
    expect(page.entries).toHaveLength(200);
    expect(page.hasMore).toBe(true);
    expect(page.entries.at(-1)?.seq).toBe(200);
  });

  it('stops at the byte budget even when more entries fit the count limit', () => {
    const page = journalPage([bulky(1), bulky(2), bulky(3), bulky(4), bulky(5)], 10);
    expect(page.entries.map(entry => entry.seq)).toEqual([1, 2, 3, 4]);
    expect(page.hasMore).toBe(true);
  });
});