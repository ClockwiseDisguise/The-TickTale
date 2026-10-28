// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { GameRoom } from '../src/features/game/GameRoom';
import type { RoomEntry } from '../src/shared/types';

const room: RoomEntry = {
  id: '123456', title: '导航测试', viewer: 'storyteller', demo: true, mode: 'created',
  profile: { id: 'navigation-user', username: 'tester', displayName: '旅人', email: 'test@example.test', createdAt: 1 },
};
beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('returns to the seat table immediately after a storyteller presets a role', async () => {
  render(<GameRoom room={room} onLeave={() => {}} onProfile={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: '暗流涌动5—15 人' }));
  const seat = screen.getByRole('button', { name: '1号，空座位' });
  seat.focus();
  fireEvent.click(seat);
  expect(screen.getByRole('tab', { name: '剧本信息' }).getAttribute('aria-selected')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: /^图书管理员：/ }));
  expect(screen.getByRole('tab', { name: '对局状态' }).getAttribute('aria-selected')).toBe('true');
  expect(screen.getByRole('button', { name: '1号，空座位，图书管理员' })).toBeTruthy();
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('region', { name: '对局静态展示' })));
});

it('keeps a partial multi-selection open, then restores the original tab and action focus', async () => {
  render(<GameRoom room={{ ...room, viewer: 'player', mode: 'preview', scenario: 'night' }} onLeave={() => {}} onProfile={() => {}} />);
  fireEvent.click(screen.getByRole('tab', { name: '剧本信息' }));
  const trigger = screen.getByRole('button', { name: /选择 2 名玩家在左侧座位圆环中选择/ });
  const originalContent = screen.getByRole('tabpanel', { name: '剧本信息' });
  const actionContent = screen.getByRole('tabpanel', { name: '我的角色' });
  originalContent.scrollTop = 230;
  actionContent.scrollTop = 140;
  trigger.focus();
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('button', { name: '1号，旅人' }));
  expect(screen.getByRole('tab', { name: '对局状态' }).getAttribute('aria-selected')).toBe('true');
  expect(screen.getByText('已选择 1 / 2 · 点击高亮项')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '2号，晚钟' }));
  expect(screen.getByRole('tab', { name: '剧本信息' }).getAttribute('aria-selected')).toBe('true');
  expect(screen.getByRole('button', { name: /1号 旅人、2号 晚钟/ })).toBeTruthy();
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  expect(originalContent.scrollTop).toBe(230);
  expect(actionContent.scrollTop).toBe(140);
});

it.each(['players', 'roles'] as const)('animates the top banner out and discards an unfinished %s selection', async kind => {
  render(<GameRoom room={kind === 'players' ? { ...room, viewer: 'player', mode: 'preview', scenario: 'night' } : room} onLeave={() => {}} onProfile={() => {}} />);
  if (kind === 'players') {
    fireEvent.click(screen.getByRole('button', { name: /选择 2 名玩家在左侧座位圆环中选择/ }));
    fireEvent.click(screen.getByRole('button', { name: '2号，晚钟' }));
    expect(screen.getByText('已选择 1 / 2 · 点击高亮项')).toBeTruthy();
  } else {
    fireEvent.click(screen.getByRole('button', { name: '暗流涌动5—15 人' }));
    fireEvent.click(screen.getByRole('button', { name: '1号，空座位' }));
  }
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(screen.queryByText(kind === 'players' ? '已取消玩家选择' : '已取消角色选择')).toBeNull();
  expect(screen.queryByRole('button', { name: '取消' })).toBeNull();
  const closingBanner = document.querySelector('.selection-banner--exiting');
  expect(closingBanner).toBeTruthy();
  if (kind === 'players') {
    expect(screen.getByRole('button', { name: /选择 2 名玩家在左侧座位圆环中选择 · 0\/2/ })).toBeTruthy();
    expect(document.querySelector('.game-seat--selected')).toBeNull();
  } else expect(screen.getByRole('tab', { name: '剧本信息' }).getAttribute('aria-selected')).toBe('true');
  await waitFor(() => expect(document.querySelector('.selection-banner')).toBeNull());
});
