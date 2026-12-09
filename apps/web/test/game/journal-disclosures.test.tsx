// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { JournalList } from '../../src/features/game/journal/JournalList';
import { journalEntry } from '../fixtures/journal';
import { playerSnapshot } from '../fixtures/snapshots';

afterEach(cleanup);

it('groups chronological phases into independent disclosures and retains a collapsed phase when new rows arrive', async () => {
  const entries = [
    journalEntry(1, { type: 'game.started' }),
    journalEntry(2, { type: 'phase.changed', phase: 'day', stage: 'dawn' }, { phase: 'day', day: 1 }),
  ];
  const props = { entries, seats: [] };
  const view = render(<JournalList {...props} />);
  const night = screen.getByRole('heading', { name: '第 1 夜' }).closest('details')!;
  const day = screen.getByRole('heading', { name: '第 1 天' }).closest('details')!;
  expect(night).not.toBeNull();
  expect(day).not.toBeNull();
  expect(night.open).toBe(true);
  fireEvent.click(night.querySelector('summary')!);
  await vi.waitFor(() => expect(night.open).toBe(false));
  expect(day.open).toBe(true);
  view.rerender(<JournalList {...props} entries={[...entries,
    journalEntry(3, { type: 'public.claim', seat: 2, claim: { type: 'statement', text: '新增发言' } }, { phase: 'day', day: 1 }),
  ]} />);
  expect(night.open).toBe(false);
  expect(within(day).getByText(/新增发言/)).toBeTruthy();
});

it('opens the phase containing a newly selected review entry', async () => {
  const entries = [journalEntry(1, { type: 'game.started' })];
  const view = render(<JournalList entries={entries} seats={[]} />);
  const group = screen.getByRole('heading', { name: '第 1 夜' }).closest('details')!;
  expect(group).not.toBeNull();
  fireEvent.click(group.querySelector('summary')!);
  await vi.waitFor(() => expect(group.open).toBe(false));
  view.rerender(<JournalList entries={entries} seats={[]} selectedEntryId="j1" />);
  await vi.waitFor(() => expect(group.open).toBe(true));
});

it('names journal actors and targets with their seat and nickname while preserving quoted player statements', () => {
  const seats = playerSnapshot().seats;
  const entries = [
    journalEntry(1, { type: 'nomination.made', nominator: 1, nominee: 2 }),
    journalEntry(2, { type: 'public.claim', seat: 1, claim: { type: 'statement', text: '2号说自己是僧侣' } }),
  ];
  const { container } = render(<JournalList entries={entries} seats={seats} />);
  const summaries = [...container.querySelectorAll('.journal-summary')].map(row => row.textContent);
  expect(summaries).toEqual(['1号 玩家1提名了2号 玩家2。', '1号 玩家1声明「2号说自己是僧侣」。']);
});

it('keeps player-authored HTML inert and matches whole role names and multi-digit seats', () => {
  const text = '我是小恶魔，12号未中毒。<img src=x onerror=alert(1)>';
  const { container } = render(<JournalList seats={[]} entries={[
    journalEntry(1, { type: 'public.claim', seat: 1, claim: { type: 'statement', text } }),
  ]} />);
  expect(screen.queryByText('恶魔')).toBeNull();
  expect(container.querySelector('img')).toBeNull();
  expect(container.textContent).toContain(text);
});
