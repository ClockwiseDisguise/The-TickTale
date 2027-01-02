// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { AdminGameRecordSummaryDto } from '@ticktale/protocol';
import { FilteredGames, GameArchive } from '../../src/features/records/GameArchive';
import { mockDialogMethods } from '../fixtures/dialog';

const startedAt = Date.parse('2026-01-01T00:00:00+08:00');
const game = {
  gameId: 'one', roomId: '123456', title: '周末小镇', source: 'room', roster: 'human', storytellerType: 'human',
  status: 'interrupted', interruptionReason: 'guest-expired', startedAt, endedAt: startedAt + 86_400_000,
  winner: null, revealed: false, incomplete: false, guest: { identity: 'guest', codes: ['ABCD'] },
  depth: { day: 2, night: true, nominations: 4, votes: 3, executions: 1, alive: 3, reachedThree: true },
  activity: { bins: { 0: 3, 2: 2 }, lastAt: startedAt + 11 * 60_000 },
} satisfies AdminGameRecordSummaryDto;
const page = (items: AdminGameRecordSummaryDto[], nextCursor: unknown = null) => Response.json({ items, nextCursor });
const params = (path: string) => Object.fromEntries(new URL(path, location.href).searchParams);
const field = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('后台的起止日期成对提交，最多覆盖 90 个自然日，变更进度条件后回到第一页', async () => {
  const read = vi.fn(async (_path: string) => page([game], { at: startedAt, gameId: game.gameId }));
  vi.stubGlobal('fetch', read);
  render(<GameArchive onDebug={vi.fn()} />);
  await screen.findByText(game.title);
  field('快捷日期', 'week');
  await screen.findByText(game.title);
  const calls = read.mock.calls.length;
  field('起始日期', '2026-01-01');
  field('结束日期', '2026-04-01');
  expect(screen.getByRole('alert').textContent).toContain('90 天');
  field('结束日期', '2025-12-31');
  expect(screen.getByRole('alert').textContent).toContain('不能早于');
  expect(read).toHaveBeenCalledTimes(calls);
  field('结束日期', '2026-03-31');
  field('房号', '#123456');
  field('操作分布', 'multiple');
  field('时长', 'brief');
  field('剩余人数', '3');
  field('最少天数', '2');
  fireEvent.click(await screen.findByRole('button', { name: '下一页' }));
  await screen.findByText(game.title);
  expect(params(read.mock.calls.at(-1)![0])).toMatchObject({ afterGameId: game.gameId });
  field('阶段', 'openThree');
  await screen.findByText(game.title);
  expect(params(read.mock.calls.at(-1)![0])).toEqual({
    fromDate: '2026-01-01', toDate: '2026-03-31', roomId: '123456', activity: 'multiple',
    span: 'brief', alive: '3', minDay: '2', stage: 'openThree',
  });
  field('快捷日期', 'today');
  await screen.findByText(game.title);
  expect(params(read.mock.calls.at(-1)![0])).not.toHaveProperty('fromDate');
  fireEvent.click(screen.getByRole('button', { name: '清除筛选' }));
  await screen.findByText(game.title);
  expect(read.mock.calls.at(-1)![0]).toBe('/api/admin/games');
});

it('数据中心明细保留所有条件和分页，按实际结算或最后操作计算时长，能查看同房号其他局', async () => {
  const finished = { ...game, gameId: 'two', title: '午后小镇', status: 'finished' as const,
    interruptionReason: undefined, endedAt: startedAt + 3_600_000 };
  const read = vi.fn(async (path: string) => {
    if (path === '/api/admin/games/one') return Response.json({ ...game, participants: [] });
    if (path === '/api/admin/games/two') return Response.json({ ...finished, participants: [] });
    if (params(path).roomId) return page([game, finished]);
    return page([game], { at: startedAt, gameId: game.gameId });
  });
  vi.stubGlobal('fetch', read);
  const analytics = { dealt: true, identity: 'guest', source: 'room', fromDate: '2026-01-01', toDate: '2026-01-07',
    stage: 'openThree', seats: 8, script: '暗流涌动', role: 'imp' } as const;
  const back = vi.fn();
  render(<FilteredGames filter={{ view: 'games', analytics, title: '剩 3 人未结算', period: 'week' }}
    onBack={back} onDebug={vi.fn()} onDenied={vi.fn()} />);
  expect(screen.getByRole('heading', { name: '剩 3 人未结算' })).toBeTruthy();
  const table = within(await screen.findByRole('table'));
  expect(table.getByText('第 2 天')).toBeTruthy();
  expect(table.getByText('存活 3 人 · 提名 4 次')).toBeTruthy();
  expect(table.getByText('11 分钟')).toBeTruthy();
  expect(table.getByRole('img', { name: /每格 5 分钟，5 次 · 2 个时段/ })).toBeTruthy();
  expect(table.getByTitle(/5–10 分钟 · 0 次操作/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '下一页' }));
  fireEvent.click(await screen.findByRole('button', { name: /查看对局/ }));
  expect(params(read.mock.calls[1]![0])).toEqual({ ...analytics, dealt: 'true', seats: '8', afterAt: String(startedAt), afterGameId: game.gameId });
  await screen.findByText('发牌至最后有效操作');
  expect(screen.getByText('11 分钟')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '同房号其他对局' }));
  const next = await screen.findByRole('button', { name: /午后小镇/ });
  expect(screen.getByText(/可能被复用/)).toBeTruthy();
  expect(params(read.mock.calls.at(-1)![0])).toEqual({ roomId: '123456', source: 'room' });
  fireEvent.click(next);
  await screen.findByText('发牌至结算');
  expect(screen.getByText('1 小时')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '返回原对局' }));
  await screen.findByText(game.title);
  fireEvent.click(screen.getByRole('button', { name: '返回对局列表' }));
  await screen.findByText('第 2 页');
  fireEvent.click(screen.getByRole('button', { name: '返回数据中心' }));
  expect(back).toHaveBeenCalledOnce();
});

it('窄屏区别没有动作与没有数据，长间隔的操作图保留首尾和省略提示', async () => {
  mockDialogMethods();
  vi.stubGlobal('matchMedia', (media: string) => ({
    matches: media === '(max-width: 900px)', media, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }));
  const read = vi.fn(async (_path: string) => page([
    { ...game, activity: undefined }, { ...game, gameId: 'idle', activity: { bins: {}, lastAt: null } },
    { ...game, gameId: 'long', activity: { bins: { 0: 3, 100_000: 1 }, lastAt: startedAt + 100_000 * 300_000 } },
  ]));
  vi.stubGlobal('fetch', read);
  render(<GameArchive onDebug={vi.fn()} />);
  await screen.findByText('操作分布未知');
  expect(screen.getAllByText('时长未知')).toHaveLength(2);
  expect(screen.getByText('无有效操作')).toBeTruthy();
  const chart = screen.getByRole('img', { name: /中间省略/ });
  expect(chart.childElementCount).toBeLessThan(50);
  expect(within(chart).getByTitle(/500000–500005 分钟 · 1 次操作/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '筛选' }));
  field('起始日期', '2026-01-01');
  const submit = screen.getByRole('button', { name: '查看结果' }) as HTMLButtonElement;
  expect(submit.disabled).toBe(true);
  field('结束日期', '2026-01-01');
  field('剩余人数', '0');
  expect(read).toHaveBeenCalledOnce();
  fireEvent.click(submit);
  await screen.findByText('操作分布未知');
  expect(params(read.mock.calls.at(-1)![0])).toEqual({ fromDate: '2026-01-01', toDate: '2026-01-01', alive: '0' });
});
