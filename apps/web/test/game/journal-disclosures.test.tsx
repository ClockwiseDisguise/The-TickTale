// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { JournalList } from '../../src/features/game/journal/JournalList';
import { MyRolePanel } from '../../src/features/game/panels/MyRolePanel';
import { journalEntry } from '../fixtures/journal';
import { playerSnapshot, room, targetAction } from '../fixtures/snapshots';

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

it('puts current actions first and displays receipts before the personal timeline', () => {
  const snapshot = playerSnapshot({ myAction: targetAction('Poisoner'), nightInformation: [{ id: 'receipt', channel: 'ability', messageType: 'evilNeighborCount', sourceRoleId: 'Empath', round: 1, playerIds: [], value: 0, text: '没有邪恶邻居' }] });
  render(<MyRolePanel room={room} snapshot={snapshot} send={() => true} begin={() => {}} now={0} />);
  const expand = screen.getByRole('button', { name: '展开能力说明' });
  expect(expand.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(expand);
  expect(screen.getByRole('button', { name: '收起能力说明' }).getAttribute('aria-expanded')).toBe('true');
  const action = screen.getByRole('heading', { name: '技能操作', level: 3 });
  const receipts = screen.getByRole('region', { name: '收到的信息' });
  const timeline = screen.getByRole('heading', { name: '能力与身份记录', level: 3 });
  expect(action.compareDocumentPosition(receipts) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(receipts.compareDocumentPosition(timeline) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(within(receipts).getByText('0')).toBeTruthy();
});
