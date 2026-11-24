// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ProfilePage } from '../../src/features/account/ProfilePage';
import { PlayerProfileModal } from '../../src/features/account/PlayerProfileModal';
import { GameHistory, GameStats } from '../../src/features/account/Records';
import { journalEntry, journalSummaryTexts } from '../fixtures/journal';
import { profile } from '../fixtures/snapshots';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const entry = { gameId: 'game-1', role: 'washerwoman', alignment: 'good', won: true, endedAt: 1730000000000, favorited: false };
const stats = { total: { games: 4, wins: 3 }, byAlignment: { good: { games: 4, wins: 3 }, evil: { games: 0, wins: 0 } }, byRole: [{ role: 'washerwoman', games: 4, wins: 3 }] };
function deferredResponse() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>(done => { resolve = done; });
  return { promise, resolve };
}
const recordViews = [
  { label: 'history', Component: GameHistory, refresh: '刷新记录', loading: '正在读取对局…', body: { recent: [entry], favorites: [] }, content: '.record-list' },
  { label: 'stats', Component: GameStats, refresh: '刷新统计', loading: '正在读取统计…', body: stats, content: '.records-totals' },
] as const;

it.each(recordViews)('keeps the same $label content mounted during a refresh', async ({ Component, refresh, loading, body, content }) => {
  const pending = deferredResponse();
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json(body)).mockReturnValueOnce(pending.promise));
  const view = render(<Component accountId="me" own />);
  await screen.findByText('洗衣妇');
  const existing = view.container.querySelector(content);
  const button = screen.getByRole('button', { name: refresh });
  fireEvent.click(button);
  expect(view.container.querySelector(content)).toBe(existing);
  expect(existing?.isConnected).toBe(true);
  expect(screen.queryByText(loading)).toBeNull();
  expect(view.container.querySelector('[aria-busy="true"]')).not.toBeNull();
  expect((button as HTMLButtonElement).disabled).toBe(true);
  const favorite = screen.queryByRole('button', { name: '收藏对局 game-1' });
  if (favorite) expect((favorite as HTMLButtonElement).disabled).toBe(true);
  await act(async () => { pending.resolve(Response.json(body)); });
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
  expect(view.container.querySelector(content)).toBe(existing);
});

it.each(recordViews)('shows initial $label loading feedback until its first response', async ({ Component, loading, body }) => {
  const pending = deferredResponse();
  vi.stubGlobal('fetch', vi.fn(() => pending.promise));
  render(<Component accountId="me" />);
  expect(screen.getByRole('status').textContent).toContain(loading);
  expect(screen.queryByText('还没有对局记录')).toBeNull();
  expect(screen.queryByText('还没有胜率统计')).toBeNull();
  await act(async () => { pending.resolve(Response.json(body)); });
  await screen.findByText('洗衣妇');
});

it('keeps history mounted and blocks stale favorite actions until the favorite refresh completes', async () => {
  const pending = deferredResponse();
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json({ recent: [entry], favorites: [] }))
    .mockResolvedValueOnce(Response.json({ ok: true })).mockReturnValueOnce(pending.promise));
  const view = render(<GameHistory accountId="me" own />);
  const favorite = await screen.findByRole('button', { name: '收藏对局 game-1' });
  const existing = view.container.querySelector('.record-list');
  fireEvent.click(favorite);
  await screen.findByText('已收藏对局');
  expect(view.container.querySelector('.record-list')).toBe(existing);
  expect(screen.queryByText('正在读取对局…')).toBeNull();
  expect((favorite as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole('button', { name: '刷新记录' }) as HTMLButtonElement).disabled).toBe(true);
  await act(async () => { pending.resolve(Response.json({ recent: [{ ...entry, favorited: true }], favorites: [{ ...entry, favorited: true }] })); });
  await screen.findByRole('button', { name: '取消收藏对局 game-1' });
  expect(view.container.querySelector('.record-list')).toBe(existing);
});

it('blocks stale favorite actions after a failed favorite refresh until a successful retry', async () => {
  const pending = deferredResponse();
  const retry = deferredResponse();
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ recent: [entry], favorites: [] }))
    .mockResolvedValueOnce(Response.json({ ok: true })).mockReturnValueOnce(pending.promise).mockReturnValueOnce(retry.promise);
  vi.stubGlobal('fetch', fetcher);
  render(<GameHistory accountId="me" own />);
  const favorite = await screen.findByRole('button', { name: '收藏对局 game-1' });
  fireEvent.click(favorite);
  await screen.findByText('已收藏对局');
  await act(async () => { pending.resolve(Response.json({ error: { message: '服务暂不可用' } }, { status: 503 })); });
  await screen.findByRole('alert');
  expect((favorite as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(favorite);
  expect(fetcher.mock.calls.filter(([path]) => String(path).endsWith('/favorite'))).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: '重新加载' }));
  expect((favorite as HTMLButtonElement).disabled).toBe(true);
  await act(async () => { retry.resolve(Response.json({ recent: [{ ...entry, favorited: true }], favorites: [{ ...entry, favorited: true }] })); });
  const updated = await screen.findByRole('button', { name: '取消收藏对局 game-1' });
  expect((updated as HTMLButtonElement).disabled).toBe(false);
});

it.each(recordViews)('retains loaded $label on a temporary refresh failure and allows retry', async ({ Component, refresh, body, content }) => {
  const pending = deferredResponse();
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json(body)).mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce(Response.json(body)));
  const view = render(<Component accountId="other" />);
  await screen.findByText('洗衣妇');
  const existing = view.container.querySelector(content);
  fireEvent.click(screen.getByRole('button', { name: refresh }));
  await act(async () => { pending.resolve(Response.json({ error: { message: '服务暂不可用' } }, { status: 503 })); });
  await screen.findByRole('alert');
  expect(view.container.querySelector(content)).toBe(existing);
  fireEvent.click(screen.getByRole('button', { name: '重新加载' }));
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  expect(view.container.querySelector(content)).toBe(existing);
});

it.each(recordViews.flatMap(view => [403, 404].map(status => ({ ...view, status }))))('clears loaded $label after a $status refresh response', async ({ Component, refresh, body, content, status }) => {
  const pending = deferredResponse();
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json(body)).mockReturnValueOnce(pending.promise));
  const view = render(<Component accountId="other" />);
  await screen.findByText('洗衣妇');
  fireEvent.click(screen.getByRole('button', { name: refresh }));
  await act(async () => { pending.resolve(Response.json({ error: { message: '记录不可访问' } }, { status })); });
  await screen.findByRole('alert');
  expect(view.container.querySelector(content)).toBeNull();
  expect(screen.queryByText('洗衣妇')).toBeNull();
});

it.each(recordViews)('hides the previous account’s $label immediately and ignores its late response', async ({ Component, refresh, body, loading, content }) => {
  const oldRefresh = deferredResponse();
  const nextAccount = deferredResponse();
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json(body)).mockReturnValueOnce(oldRefresh.promise)
    .mockReturnValueOnce(nextAccount.promise));
  const view = render(<Component accountId="first" />);
  await screen.findByText('洗衣妇');
  fireEvent.click(screen.getByRole('button', { name: refresh }));
  view.rerender(<Component accountId="second" />);
  expect(view.container.querySelector(content)).toBeNull();
  expect(screen.getByRole('status').textContent).toContain(loading);
  const nextBody = 'recent' in body ? { recent: [], favorites: [] } : { total: { games: 0, wins: 0 }, byAlignment: { good: { games: 0, wins: 0 }, evil: { games: 0, wins: 0 } }, byRole: [] };
  await act(async () => { nextAccount.resolve(Response.json(nextBody)); });
  await screen.findByText('recent' in body ? '还没有对局记录' : '还没有胜率统计');
  await act(async () => { oldRefresh.resolve(Response.json(body)); });
  expect(screen.queryByText('洗衣妇')).toBeNull();
});
const gameDetail = { gameId: 'game-1', winner: 'good', endedAt: 1730000000000, players: [
  { seat: 1, displayName: '阿明', role: 'washerwoman', alignment: 'good', won: true, alive: true },
  { seat: 2, displayName: '小夜', role: 'imp', alignment: 'evil', won: false, alive: false },
] };
function stubDialog() {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.open = false; } });
}
it('opens a history game detail and lists every participant', async () => {
  stubDialog();
  const fetcher = vi.fn(async (path: string) => path.endsWith('/games/game-1')
    ? Response.json(gameDetail)
    : Response.json({ recent: [entry], favorites: [] }));
  vi.stubGlobal('fetch', fetcher);
  render(<GameHistory accountId="me" own />);
  fireEvent.click(await screen.findByRole('button', { name: '查看对局 game-1 详情' }));
  await screen.findByText('小夜');
  expect(fetcher).toHaveBeenCalledWith('/api/accounts/me/games/game-1', expect.objectContaining({ credentials: 'include' }));
  expect(screen.getByText('善良阵营胜利')).toBeTruthy();
  expect(screen.getByText('小恶魔')).toBeTruthy();
  expect(screen.getByText('存活')).toBeTruthy();
  expect(screen.getByText('出局')).toBeTruthy();
});
it('retries a failed game detail request', async () => {
  stubDialog();
  let fails = true;
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    if (!path.endsWith('/games/game-1')) return Response.json({ recent: [entry], favorites: [] });
    if (fails) { fails = false; return Response.json({ error: { message: '服务暂不可用' } }, { status: 503 }); }
    return Response.json(gameDetail);
  }));
  render(<GameHistory accountId="me" own />);
  fireEvent.click(await screen.findByRole('button', { name: '查看对局 game-1 详情' }));
  await screen.findByText('暂时无法读取对局详情，请稍后重试。');
  fireEvent.click(screen.getByRole('button', { name: '重新加载' }));
  await screen.findByText('小夜');
});
it('explains when a game detail is no longer visible', async () => {
  stubDialog();
  vi.stubGlobal('fetch', vi.fn(async (path: string) => path.endsWith('/games/game-1')
    ? Response.json({ error: { code: 'game-record-not-found', message: 'game record not found' } }, { status: 404 })
    : Response.json({ recent: [entry], favorites: [] })));
  render(<GameHistory accountId="me" own />);
  fireEvent.click(await screen.findByRole('button', { name: '查看对局 game-1 详情' }));
  await screen.findByText('该对局记录不可见或已不在保留范围内。');
  expect(screen.queryByRole('button', { name: '重新加载' })).toBeNull();
});
it('loads the action journal on demand and pages with the seq cursor', async () => {
  stubDialog();
  const pageOne = {
    gameId: 'game-1',
    entries: [
      journalEntry(1, { type: 'game.started' }),
      journalEntry(2, { type: 'phase.changed', phase: 'night', stage: 'night' }),
    ],
    hasMore: true,
  };
  const pageTwo = {
    gameId: 'game-1',
    entries: [journalEntry(3, { type: 'game.ended', winner: 'good', reason: '测试终局' })],
    hasMore: false,
  };
  const fetcher = vi.fn(async (path: string) => {
    if (path.includes('/journal')) return Response.json(path.includes('afterSeq=2') ? pageTwo : pageOne);
    if (path.endsWith('/games/game-1')) return Response.json(gameDetail);
    return Response.json({ recent: [entry], favorites: [] });
  });
  vi.stubGlobal('fetch', fetcher);
  render(<GameHistory accountId="me" own />);
  fireEvent.click(await screen.findByRole('button', { name: '查看对局 game-1 详情' }));
  await screen.findByText('小夜');
  // 懒加载：详情打开时不请求日志，展开后才拉首页。
  expect(fetcher.mock.calls.filter(([path]) => String(path).includes('/journal'))).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: '查看行动日志' }));
  await screen.findByText('对局开始。');
  expect(fetcher).toHaveBeenCalledWith('/api/accounts/me/games/game-1/journal?afterSeq=0', expect.objectContaining({ credentials: 'include' }));
  fireEvent.click(screen.getByRole('button', { name: '加载更多' }));
  await waitFor(() => expect(journalSummaryTexts().join('')).toContain('测试终局。善良阵营获胜。'));
  expect(fetcher).toHaveBeenCalledWith('/api/accounts/me/games/game-1/journal?afterSeq=2', expect.objectContaining({ credentials: 'include' }));
  expect(screen.queryByRole('button', { name: '加载更多' })).toBeNull();
});

it('explains when the action journal is restricted to participants', async () => {
  stubDialog();
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    if (path.includes('/journal')) return Response.json({ error: { code: 'game-record-forbidden', message: 'restricted' } }, { status: 403 });
    if (path.endsWith('/games/game-1')) return Response.json(gameDetail);
    return Response.json({ recent: [entry], favorites: [] });
  }));
  render(<GameHistory accountId="me" own />);
  fireEvent.click(await screen.findByRole('button', { name: '查看对局 game-1 详情' }));
  await screen.findByText('小夜');
  fireEvent.click(screen.getByRole('button', { name: '查看行动日志' }));
  await screen.findByText('仅对局参与者可查看行动日志。');
  expect(screen.queryByRole('button', { name: '重新加载' })).toBeNull();
});

it('shows a placeholder for games archived without an action journal', async () => {
  stubDialog();
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    if (path.includes('/journal')) return Response.json({ gameId: 'game-1', entries: [], hasMore: false });
    if (path.endsWith('/games/game-1')) return Response.json(gameDetail);
    return Response.json({ recent: [entry], favorites: [] });
  }));
  render(<GameHistory accountId="me" own />);
  fireEvent.click(await screen.findByRole('button', { name: '查看对局 game-1 详情' }));
  await screen.findByText('小夜');
  fireEvent.click(screen.getByRole('button', { name: '查看行动日志' }));
  await screen.findByText('该对局没有可用的行动日志。');
});

function ownPage() {
  return render(<ProfilePage profile={profile} transport={{ updateProfile: vi.fn() }} onUpdate={() => {}} onHome={() => {}} activeRoom={null} onResume={() => {}} notify={() => {}} />);
}
it('loads real history, persists a favorite, and calculates rates without inventing zero-game rates', async () => {
  let saved = false;
  const fetcher = vi.fn(async (path: string, init?: RequestInit) => {
    if (path.endsWith('/favorite')) { saved = init?.method === 'PUT'; return Response.json({ ok: true }); }
    if (path.endsWith('/stats')) return Response.json(stats);
    return Response.json({ recent: [{ ...entry, favorited: saved }], favorites: saved ? [{ ...entry, favorited: true }] : [] });
  });
  vi.stubGlobal('fetch', fetcher);
  ownPage();
  fireEvent.click(screen.getByRole('tab', { name: '对局回顾' }));
  await screen.findByText('洗衣妇');
  fireEvent.click(screen.getByRole('button', { name: '收藏对局 game-1' }));
  await screen.findByRole('button', { name: '取消收藏对局 game-1' });
  expect(fetcher).toHaveBeenCalledWith('/api/accounts/me/games/game-1/favorite', expect.objectContaining({ method: 'PUT', credentials: 'include' }));
  fireEvent.click(screen.getByRole('tab', { name: '胜率统计' }));
  await screen.findByText('角色足迹');
  expect(screen.getAllByText('75%').length).toBeGreaterThan(0);
  expect(screen.getByLabelText('邪恶阵营胜率').textContent).toContain('—');
});
it('shows a retryable history error and recovers', async () => {
  let fail = true;
  const fetcher = vi.fn(async (path: string) => {
    if (path === '/api/avatar-frames') return Response.json({ frames: [] });
    if (path === '/api/bubble-themes') return Response.json({ themes: [] });
    if (fail) { fail = false; return Response.json({ error: { message: '网络暂不可用' } }, { status: 503 }); }
    return Response.json({ recent: [], favorites: [] });
  });
  vi.stubGlobal('fetch', fetcher);
  ownPage(); fireEvent.click(screen.getByRole('tab', { name: '对局回顾' }));
  await screen.findByText('暂时无法读取战绩，请稍后重试。');
  fireEvent.click(screen.getByRole('button', { name: '重新加载' }));
  await screen.findByText('还没有对局记录');
});
it('never fetches hidden records', async () => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.open = false; } });
  const fetcher = vi.fn(async (path: string) => path.endsWith('/profile')
    ? Response.json({ visible: true, recordsHidden: true, profile: { id: 'other', username: 'other', displayName: '他人', avatar: null, createdAt: 1 } })
    : Response.json(stats));
  vi.stubGlobal('fetch', fetcher);
  render(<PlayerProfileModal accountId="other" fallbackName="他人" onClose={() => {}} />);
  await screen.findByText('该玩家未向你公开对局记录与统计');
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole('tab', { name: '胜率统计' })).toBeNull();
});

it('shows another player’s public records without favorite controls and handles revoked visibility', async () => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.open = false; } });
  let hidden = false;
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    if (path.endsWith('/profile')) return Response.json({ visible: true, recordsHidden: false, profile: { id: 'other', username: 'other', displayName: '他人', avatar: null, createdAt: 1 } });
    if (hidden) return Response.json({ error: { code: 'forbidden', message: 'stats are hidden' } }, { status: 403 });
    return Response.json(path.endsWith('/stats') ? stats : { recent: [entry], favorites: [] });
  }));
  render(<PlayerProfileModal accountId="other" fallbackName="他人" onClose={() => {}} />);
  await screen.findByText('洗衣妇');
  expect(screen.queryByRole('button', { name: '收藏对局 game-1' })).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: '胜率统计' }));
  await screen.findByText('角色足迹');
  hidden = true;
  fireEvent.click(screen.getByRole('button', { name: '刷新统计' }));
  await screen.findByText('该玩家未向你公开对局记录与统计');
  expect(screen.queryAllByText('75%')).toHaveLength(0);
});
