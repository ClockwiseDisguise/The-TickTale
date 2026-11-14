// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ProfilePage } from '../../src/features/account/ProfilePage';
import { PlayerProfileModal } from '../../src/features/account/PlayerProfileModal';
import { profile } from '../fixtures/snapshots';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const entry = { gameId: 'game-1', role: 'washerwoman', alignment: 'good', won: true, endedAt: 1730000000000, favorited: false };
const stats = { total: { games: 4, wins: 3 }, byAlignment: { good: { games: 4, wins: 3 }, evil: { games: 0, wins: 0 } }, byRole: [{ role: 'washerwoman', games: 4, wins: 3 }] };
function ownPage() {
  return render(<ProfilePage profile={profile} transport={{ updateProfile: vi.fn() }} onUpdate={() => {}} onHome={() => {}} activeRoom={null} onResume={() => {}} notify={() => {}} />);
}
it('loads real history, persists a favorite, and calculates rates without inventing zero-game rates', async () => {
  let saved = false;
  const fetcher = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/api/ai-presets') return Response.json({ presets: [] });
    if (path === '/api/accounts/me/ai-settings') return Response.json({ entries: [], updatedAt: null });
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
    if (path === '/api/ai-presets') return Response.json({ presets: [] });
    if (path === '/api/accounts/me/ai-settings') return Response.json({ entries: [], updatedAt: null });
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
