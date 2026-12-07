// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { JournalList } from '../../src/features/game/journal/JournalList';
import { MyRolePanel } from '../../src/features/game/panels/MyRolePanel';
import { journalEntry } from '../fixtures/journal';
import { playerSnapshot, room } from '../fixtures/snapshots';

afterEach(cleanup);

it('highlights only visible role, seat and status words while preserving the full journal text', () => {
  const entries = [
    journalEntry(1, { type: 'identity.changed', seat: 10, before: 'scarlet-woman', after: 'imp' }),
    journalEntry(2, { type: 'information.received', recipientSeat: 1, channel: 'ability', displayRole: 'undertaker', actualMessage: { type: 'executedRole', player: { seat: 2 }, role: 'monk' } }),
    journalEntry(3, { type: 'status.changed', seat: 10, before: { drunk: false, poisoned: false }, after: { drunk: false, poisoned: true } }),
  ];
  const { container } = render(<JournalList entries={entries} seats={[]} reader={{ storyteller: true }} />);
  expect(screen.getByText('红唇女郎').classList.contains('game-text--evil')).toBe(true);
  expect(screen.getByText('小恶魔').classList.contains('game-text--evil')).toBe(true);
  expect(screen.getByText('僧侣').classList.contains('game-text--good')).toBe(true);
  expect(container.querySelector('.game-text--seat')?.textContent).toBe('10号');
  expect(screen.getByText('中毒').classList.contains('game-text--poisoned')).toBe(true);
  expect(container.querySelector('.journal-summary')?.textContent).toBe('10号由红唇女郎变为小恶魔。');
  expect(container.textContent).not.toMatch(/投毒者|间谍/);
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
  expect(screen.getByText('小恶魔').classList.contains('game-text--evil')).toBe(true);
  expect(screen.queryByText('恶魔')).toBeNull();
  expect(screen.getByText('12号').classList.contains('game-text--seat')).toBe(true);
  expect(container.querySelector('img')).toBeNull();
  expect(container.textContent).toContain(text);
  expect(container.querySelector('.game-text--warning')).toBeNull();
});

it('gives the current role and historical identity changes the same role colors', () => {
  const journal = [
    journalEntry(1, { type: 'information.received', recipientSeat: 1, channel: 'setup', actualMessage: { type: 'identity', role: 'scarlet-woman', alignment: 'evil' } }),
    journalEntry(2, { type: 'information.received', recipientSeat: 1, channel: 'setup', actualMessage: { type: 'identity', role: 'imp', alignment: 'evil' } }),
  ];
  const snapshot = playerSnapshot({ myRole: { roleId: 'Imp', faction: 'evil' }, journal, myAction: undefined });
  const { container } = render(<MyRolePanel room={room} snapshot={snapshot} begin={() => {}} send={() => true} now={0} />);
  expect(container.querySelector('.my-role-heading h2 .game-text--evil')?.textContent).toBe('小恶魔');
  const history = screen.getByRole('heading', { name: '能力日志' }).closest('details')!;
  expect(history.querySelectorAll('.game-text--evil').length).toBeGreaterThanOrEqual(3);
});
