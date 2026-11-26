// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PlayerProfileModal } from '../../src/features/account/PlayerProfileModal';
import { RoomMembersPanel } from '../../src/features/game/room/RoomMembersPanel';
import { playerSnapshot } from '../fixtures/snapshots';

beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.setAttribute('open', ''); } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.removeAttribute('open'); } });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('opens the profile of another member from the room roster', () => {
  const view = vi.fn();
  render(<RoomMembersPanel snapshot={playerSnapshot()} canArrange={false} canKick={false} canDisband={false}
    canLeave={false} busy={false} onArrange={() => {}} onUnseat={() => {}} onKick={() => {}}
    onDisband={() => {}} onLeaveRoom={() => {}} onViewProfile={view} />);
  fireEvent.click(screen.getByRole('button', { name: '玩家2更多操作' }));
  fireEvent.click(screen.getByRole('menuitem', { name: '个人主页' }));
  expect(view).toHaveBeenCalledWith(expect.objectContaining({ id: 'p2', name: '玩家2' }));
});

it('opens the friends page from the room roster to invite players', () => {
  const invite = vi.fn();
  render(<RoomMembersPanel snapshot={playerSnapshot()} canArrange={false} canKick={false} canDisband={false}
    canLeave={false} busy={false} onArrange={() => {}} onUnseat={() => {}} onKick={() => {}}
    onDisband={() => {}} onLeaveRoom={() => {}} onViewProfile={() => {}} onInvite={invite} />);
  fireEvent.click(screen.getByRole('button', { name: '邀请好友' }));
  expect(invite).toHaveBeenCalledTimes(1);
});

it('shows a public profile without email, keeps basic info when records are hidden, and falls back when unavailable', async () => {
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    if (path === '/api/accounts/p2/profile') {
      return new Response(JSON.stringify({ visible: true, recordsHidden: false, profile: { id: 'p2', username: 'player2', displayName: '玩家2', avatar: null, createdAt: 1 } }));
    }
    if (path === '/api/accounts/private/profile') {
      return new Response(JSON.stringify({ visible: true, recordsHidden: true, profile: { id: 'private', username: 'private', displayName: '私密玩家', avatar: null, createdAt: 1 } }));
    }
    return new Response(JSON.stringify({ visible: false }));
  }));

  const { unmount } = render(<PlayerProfileModal accountId="p2" fallbackName="玩家2" onClose={() => {}} />);
  await screen.findByText('@player2');
  expect(screen.queryByText('player2@example.com')).toBeNull();
  expect(screen.queryByText('该玩家未向你公开胜率统计')).toBeNull();
  expect(screen.queryByRole('tab', { name: '对局回顾' })).toBeNull();
  await waitFor(() => expect(vi.mocked(fetch).mock.calls.map(([path]) => path)).toContain('/api/accounts/p2/stats'));
  expect(vi.mocked(fetch).mock.calls.map(([path]) => path).some(path => String(path).includes('/games'))).toBe(false);
  unmount();

  const privateView = render(<PlayerProfileModal accountId="private" fallbackName="私密玩家" onClose={() => {}} />);
  await screen.findByText('@private');
  expect(screen.getByText('该玩家未向你公开胜率统计')).toBeTruthy();
  privateView.unmount();

  render(<PlayerProfileModal accountId="missing" fallbackName="隐身玩家" onClose={() => {}} />);
  await screen.findByText('暂时无法查看该玩家主页');
});
