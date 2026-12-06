import { expect, it, vi } from 'vitest';
import { createJournalSync } from '../../src/features/game/adapter/journalSync';
import { journalEntry } from '../fixtures/journal';
import { networkSnapshot } from '../fixtures/snapshots';

function fixture() {
  const rows = Array.from({ length: 1200 }, (_, index) => {
    const day = index < 200 ? 0 : index < 700 ? 1 : 3;
    const phase = index >= 700 && index < 950 ? 'day' as const : 'night' as const;
    return journalEntry(index + 1, { type: 'phase.changed', phase, stage: phase }, { day, phase });
  });
  const snapshot = networkSnapshot();
  snapshot.game = { id: 'game', actions: [], lifecycle: 'running', busy: false, phase: 'night', dayNumber: 3,
    players: [{ seat: 1, alive: true }], self: { seat: 1, role: 'chef', alignment: 'good' },
    journalHead: rows.length, journalEpoch: 'game:seat1', decisions: [], voting: null, nominations: [],
    pendingExecution: null, executionResolved: false, verdict: null };
  const read = vi.fn(async (afterOffset: number, epoch: string) => ({
    entries: rows.slice(afterOffset, afterOffset + 500), epoch, head: rows.length, hasMore: afterOffset + 500 < rows.length,
  }));
  const sync = createJournalSync('p1', read, () => true, () => {});
  return { rows, snapshot, read, sync };
}

it('starts with the recent window and leaves older phases unloaded', async () => {
  const { snapshot, read, sync } = fixture();
  sync.receiveSnapshot(snapshot); sync.pull();
  await vi.waitFor(() => expect(sync.view().loading).toBe(false));
  expect(read.mock.calls.map(([offset]) => offset)).toEqual([700]);
  expect(sync.view().entries).toHaveLength(500);
  expect(sync.view().hasEarlier).toBe(true);
  sync.dispose();
});

it('loads a requested past phase and keeps live delivery order without duplicates', async () => {
  const { rows, snapshot, read, sync } = fixture();
  sync.receiveSnapshot(snapshot); sync.pull();
  await vi.waitFor(() => expect(sync.view().loading).toBe(false));
  sync.loadEarlier('N2');
  await vi.waitFor(() => expect(sync.view().entries).toHaveLength(1000));
  expect(read.mock.calls.map(([offset]) => offset)).toEqual([700, 200]);
  sync.loadEarlier('N2');
  expect(read).toHaveBeenCalledTimes(2);
  rows.push(journalEntry(1201, { type: 'game.started' }, { day: 3, phase: 'night' }));
  snapshot.game!.journalHead = 1201;
  sync.receiveSnapshot(snapshot); sync.pull();
  await vi.waitFor(() => expect(sync.view().entries).toHaveLength(1001));
  expect(read.mock.calls.at(-1)?.[0]).toBe(1200);
  expect(sync.view().entries.map(row => row.id)).toEqual(rows.slice(200).map(row => row.id));
  sync.dispose();
});

it('loads one older page on demand and clears the window when authority changes', async () => {
  const { snapshot, read, sync } = fixture();
  sync.receiveSnapshot(snapshot); sync.pull();
  await vi.waitFor(() => expect(sync.view().loading).toBe(false));
  sync.loadEarlier();
  await vi.waitFor(() => expect(sync.view().entries).toHaveLength(1000));
  expect(read).toHaveBeenCalledTimes(2);
  snapshot.game!.journalEpoch = 'game:public'; snapshot.game!.journalHead = 0;
  sync.receiveSnapshot(snapshot);
  expect(sync.view().entries).toEqual([]);
  expect(sync.view().hasEarlier).toBe(false);
  sync.dispose();
});

it('fills byte-limited historical pages before advancing the older window', async () => {
  const { rows, snapshot, read, sync } = fixture();
  read.mockImplementation(async (afterOffset, epoch) => ({ entries: rows.slice(afterOffset, afterOffset + (afterOffset < 700 ? 100 : 500)), epoch,
    head: rows.length, hasMore: afterOffset + (afterOffset < 700 ? 100 : 500) < rows.length }));
  sync.receiveSnapshot(snapshot); sync.pull();
  await vi.waitFor(() => expect(sync.view().entries.length).toBeGreaterThanOrEqual(500));
  sync.loadEarlier('N2');
  await vi.waitFor(() => expect(sync.view().entries).toHaveLength(1000));
  expect(sync.view().entries.map(row => row.id)).toEqual(rows.slice(200).map(row => row.id));
  expect(read.mock.calls.filter(([offset]) => offset < 700).map(([offset]) => offset)).toEqual([200, 300, 400, 500, 600]);
  sync.dispose();
});
