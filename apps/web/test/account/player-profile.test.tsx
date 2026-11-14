// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PlayerProfileModal } from '../../src/features/account/PlayerProfileModal';
import { ProfilePage } from '../../src/features/account/ProfilePage';
import { RoomMembersPanel } from '../../src/features/game/room/RoomMembersPanel';
import type { UserProfile } from '../../src/shared/types';
import { playerSnapshot, profile } from '../fixtures/snapshots';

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
  const links = screen.getAllByRole('button', { name: '个人主页' });
  fireEvent.click(links[0]!);
  expect(view).toHaveBeenCalledWith(expect.objectContaining({ id: 'p2', name: '玩家2' }));
});

it('opens the friends page from the room roster to invite players', () => {
  const invite = vi.fn();
  render(<RoomMembersPanel snapshot={playerSnapshot()} canArrange={false} canKick={false} canDisband={false}
    canLeave={false} busy={false} onArrange={() => {}} onUnseat={() => {}} onKick={() => {}}
    onDisband={() => {}} onLeaveRoom={() => {}} onViewProfile={() => {}} onInvite={invite} />);
  fireEvent.click(screen.getByRole('button', { name: '邀请好友入房' }));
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
  expect(screen.queryByText('该玩家未向你公开对局记录与统计')).toBeNull();
  unmount();

  const privateView = render(<PlayerProfileModal accountId="private" fallbackName="私密玩家" onClose={() => {}} />);
  await screen.findByText('@private');
  expect(screen.getByText('该玩家未向你公开对局记录与统计')).toBeTruthy();
  privateView.unmount();

  render(<PlayerProfileModal accountId="missing" fallbackName="隐身玩家" onClose={() => {}} />);
  await screen.findByText('暂时无法查看该玩家主页');
});

it('scopes the own records to everyone, friends or self', async () => {
  const onUpdate = vi.fn();
  const transport = {
    updateProfile: vi.fn(async (_current: UserProfile, patch: { displayName?: string; avatar?: string; recordsVisibility?: 'public' | 'friends' | 'private' }): Promise<UserProfile> => ({ ...profile, ...patch })),
  };
  render(<ProfilePage profile={profile} transport={transport} onUpdate={onUpdate} onHome={() => {}}
    activeRoom={null} onResume={() => {}} notify={() => {}} />);
  fireEvent.click(screen.getByRole('radio', { name: '仅好友' }));
  await waitFor(() => expect(transport.updateProfile).toHaveBeenCalledWith(profile, { recordsVisibility: 'friends' }));
  expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({ recordsVisibility: 'friends' }));
  fireEvent.click(screen.getByRole('radio', { name: '仅自己' }));
  await waitFor(() => expect(transport.updateProfile).toHaveBeenCalledWith(profile, { recordsVisibility: 'private' }));
});
