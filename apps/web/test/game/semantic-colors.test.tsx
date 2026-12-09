// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { JournalList } from '../../src/features/game/journal/JournalList';
import { journalEntry } from '../fixtures/journal';
import { playerSnapshot } from '../fixtures/snapshots';

afterEach(cleanup);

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
