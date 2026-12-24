// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ArchiveEvents } from '../../src/features/records/ArchiveEvents';
import { journalEntry, journalSummaryTexts } from '../fixtures/journal';

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });
const game = { gameId: 'g1', roomId: 'r1', title: '月下小镇', source: 'room' as const, roster: 'mixed' as const,
  storytellerType: 'ai' as const, startedAt: 100, endedAt: null, status: 'running' as const,
  winner: null, revealed: false, incomplete: false, participants: [] };
const chat = (order: number, text: string) => ({ id: `chat-${order}`, order, payload: { kind: 'chat', entry: {
  seq: order, at: 120 + order, body: text, sender: { accountId: 'other', displayName: '村民' },
} } });
const night = { id: 'night', order: 1, payload: { kind: 'journal', entry: journalEntry(1, { type: 'game.started' }) } };
const day = { id: 'day', order: 5, payload: { kind: 'journal', entry: journalEntry(2,
  { type: 'phase.changed', phase: 'day', stage: 'dawn' }, { phase: 'day', day: 1 }) } };

it.each(['full', 'visible'] as const)('未产生模拟行动的提线木偶只在完整归档中标注真实角色（%s）', async scope => {
  const participant = { actorId: 'p5', kind: 'player', actorType: 'human', accountId: null, seat: 5, displayName: '小五',
    role: 'marionette', alignment: 'evil', alive: true, won: false } as const;
  const entries = [
    journalEntry(1, { type: 'information.received', recipientSeat: 5, channel: 'setup',
      actualMessage: { type: 'identity', role: 'soldier', alignment: 'good' } }),
    journalEntry(2, { type: 'nomination.made', nominator: 1, nominee: 5 }, { phase: 'day', day: 1 }),
  ];
  const items = entries.map(entry => ({ id: entry.id, order: entry.seq, payload: { kind: 'journal', entry } }));
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ scope, items, nextCursor: null })));
  render(<ArchiveEvents admin={false} game={{ ...game, status: 'finished', participants: [participant] }} onDenied={vi.fn()} />);
  await screen.findByRole('heading', { name: '第 1 天' });
  const text = journalSummaryTexts().join('');
  if (scope === 'full') expect(text).toContain('提名了5号 小五（提线木偶）');
  else expect(text).not.toContain('提线木偶');
});

it('groups consecutive public messages into independent disclosures without reordering the journal', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ scope: 'visible',
    items: [night, chat(2, '昨晚很安静'), chat(3, '我有线索'), day, chat(6, '今天先听发言')], nextCursor: null })));
  render(<div className="archive-workspace"><ArchiveEvents admin={false} game={game} onDenied={vi.fn()} /></div>);
  await screen.findByText('昨晚很安静');
  expect(screen.getAllByRole('heading', { level: 4 }).map(heading => heading.textContent?.replace(/\d+ 条$/, '')))
    .toEqual(['第 1 夜', '公开对话', '第 1 天', '公开对话']);
  const sections = screen.getAllByRole('heading', { name: '公开对话' }).map(heading => heading.closest('details')!);
  expect(within(sections[0]!).getByText('2 条')).toBeTruthy();
  expect(within(sections[0]!).getByText('我有线索')).toBeTruthy();
  fireEvent.click(sections[0]!.querySelector('summary')!);
  await waitFor(() => expect(sections[0]!.open).toBe(false));
  expect(sections[1]!.open).toBe(true);
});

it('retains a collapsed conversation when polling appends messages and a new journal phase', async () => {
  let reads = 0;
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ scope: 'visible',
    items: ++reads === 1 ? [night, chat(2, '已有发言')] : reads === 2 ? [chat(3, '稍后到达的发言'), day] : [], nextCursor: null })));
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  render(<div className="archive-workspace"><ArchiveEvents admin={false} game={game} onDenied={vi.fn()} /></div>);
  const heading = await screen.findByRole('heading', { name: '公开对话' });
  const section = heading.closest('details')!;
  fireEvent.click(section.querySelector('summary')!);
  await waitFor(() => expect(section.open).toBe(false));
  await act(async () => { vi.advanceTimersByTime(3000); });
  await screen.findByRole('heading', { name: '第 1 天' });
  expect(section.open).toBe(false);
  expect(within(section).getByText('2 条')).toBeTruthy();
  fireEvent.click(section.querySelector('summary')!);
  await waitFor(() => expect(section.open).toBe(true));
  expect(within(section).getByText('稍后到达的发言')).toBeTruthy();
});
