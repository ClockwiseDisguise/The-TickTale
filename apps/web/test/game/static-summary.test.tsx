// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { StaticSummary } from '../../src/features/game/room/StaticSummary';
import type { RoomSnapshot } from '../../src/features/game/model';
import { hostSnapshot, playerSnapshot } from '../fixtures/snapshots';

afterEach(cleanup);

function withSeats(snapshot: RoomSnapshot, count: number): RoomSnapshot {
  return { ...snapshot, seats: Array.from({ length: count }, (_, index) => ({
    ...snapshot.seats[0]!, id: `s${index + 1}`, number: index + 1,
    playerId: undefined, name: undefined,
  })) };
}

function metrics(container: HTMLElement) {
  return Array.from(container.querySelectorAll('dl > div')).map(item => [
    item.querySelector('dt')?.textContent, item.querySelector('dd')?.textContent,
  ]);
}

it.each([
  [5, ['3', '0', '1', '1']],
  [8, ['5', '1', '1', '1']],
  [10, ['7', '0', '2', '1']],
  [15, ['9', '2', '3', '1']],
] as const)('shows the standard composition for %i seats instead of available role counts', (count, expected) => {
  const { container } = render(<StaticSummary snapshot={withSeats(hostSnapshot(), count)} tab="script" />);
  expect(metrics(container)).toEqual([
    ['镇民', expected[0]], ['外来者', expected[1]], ['爪牙', expected[2]], ['恶魔', expected[3]],
  ]);
});

it.each([hostSnapshot(), playerSnapshot()])('uses public seat counts for the $viewer even when private setup composition differs', snapshot => {
  const current = withSeats({ ...snapshot, distribution: {
    current: { townsfolk: 3, outsider: 3, minion: 1, demon: 1 },
    target: { townsfolk: 3, outsider: 3, minion: 1, demon: 1 },
  } }, 8);
  const { container } = render(<StaticSummary snapshot={current} tab="script" />);
  expect(metrics(container)).toEqual([['镇民', '5'], ['外来者', '1'], ['爪牙', '1'], ['恶魔', '1']]);
});

it('updates the composition immediately when the seat count changes', () => {
  const snapshot = hostSnapshot();
  const { container, rerender } = render(<StaticSummary snapshot={withSeats(snapshot, 8)} tab="script" />);
  rerender(<StaticSummary snapshot={withSeats(snapshot, 12)} tab="script" />);
  expect(metrics(container)).toEqual([['镇民', '7'], ['外来者', '2'], ['爪牙', '2'], ['恶魔', '1']]);
});

it('does not invent a composition before the seats or script are ready', () => {
  const { container, rerender } = render(<StaticSummary snapshot={withSeats(hostSnapshot(), 0)} tab="script" />);
  expect(container.querySelector('dl')).toBeNull();
  rerender(<StaticSummary snapshot={hostSnapshot({ script: null })} tab="script" />);
  expect(container.querySelector('dl')).toBeNull();
});
