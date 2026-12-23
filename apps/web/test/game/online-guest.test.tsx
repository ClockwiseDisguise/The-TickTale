// @vitest-environment jsdom
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GameRoom } from '../../src/features/game/GameRoom';
import { mockDialogMethods } from '../fixtures/dialog';
import { cleanupGameRoom } from '../fixtures/gameRoom';
import { hostSnapshot, networkSnapshot, room, snapshotStore } from '../fixtures/snapshots';

beforeEach(mockDialogMethods);
afterEach(cleanupGameRoom);

it('lets an online guest host use temporary scripts, room controls and chat without account requests', async () => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const request = vi.fn(async (path: string) => Response.json(
    path.endsWith('/share') ? { token: 'guest123' } : networkSnapshot().room,
  ));
  vi.stubGlobal('fetch', request);
  const profile = { ...room.profile, guest: true as const };
  const store = snapshotStore(hostSnapshot({
    phase: 'setup', isRoomHost: true,
    roomMembers: [
      { id: profile.id, name: profile.displayName, guest: true, seat: null, self: true, host: true, storyteller: true },
      ...hostSnapshot().roomMembers,
    ],
  }));
  store.adapter.chat = {
    subscribe: () => () => {}, send: async () => {},
    history: async () => ({ channel: 'public', entries: [{
      seq: 1, at: 1000, body: '消息记录', sender: { accountId: 'departed', displayName: '已离开' },
    }], head: 1, hasMore: false }),
  };
  render(<GameRoom room={{ ...room, profile }} adapterFactory={() => store.adapter}
    onLeave={() => {}} onProfile={() => {}} onFriends={() => {}} onSettings={() => {}} />);
  expect(screen.queryByText(/本局不计正式战绩/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '选择剧本' }));
  expect(screen.queryByRole('group', { name: '常用剧本' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '常用', expanded: false }));
  expect(screen.getByRole('button', { name: '暗流涌动' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /管理常用|配置 AI 玩家|交给 AI/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '关闭弹窗' }));
  fireEvent.click(screen.getByRole('button', { name: /自定义剧本/ }));
  fireEvent.click(screen.getByRole('button', { name: '应用到本局' }));
  expect(store.commands).toContainEqual({ type: 'script', script: expect.objectContaining({ id: expect.stringMatching(/^guest-/) }) });
  fireEvent.click(screen.getByRole('tab', { name: '房间管理' }));
  expect(within(screen.getByRole('list', { name: '房间成员列表' })).getByText('游客')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /邀请好友|个人主页|添加 AI|交给 AI/ })).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: '聊天室' }));
  await screen.findByText('消息记录');
  expect(request).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: '更多设置' }));
  fireEvent.click(screen.getByRole('button', { name: '邀请与准入' }));
  const invite = within(screen.getByRole('dialog', { name: `邀请同伴 · ${room.id}` }));
  await invite.findByRole('img', { name: '邀请二维码' });
  expect(invite.getByRole('checkbox', { name: '允许新游客加入' })).toBeTruthy();
  expect(request.mock.calls.map(([path]) => path)).toEqual([`/api/rooms/${room.id}`, `/api/rooms/${room.id}/share`]);
});
