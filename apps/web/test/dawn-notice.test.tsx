// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { GameRoom } from '../src/features/game/GameRoom';
import * as demo from '../src/features/game/demoAdapter';
import type { RoomEntry } from '../src/shared/types';

const room: RoomEntry = { id: 'dawn-notice', title: '黎明公告', viewer: 'storyteller', demo: true, mode: 'preview', scenario: 'day', profile: { id: 'dawn-host', username: 'host', displayName: '说书人', email: '', createdAt: 1 } };
beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
function open() { return render(<GameRoom room={room} onLeave={() => {}} onProfile={() => {}} />); }
function notice() { return within(screen.getByRole('region', { name: '对局静态展示' })).getByRole('status', { name: '黎明公告' }); }

it.each([46, 120])('fits the dawn mask to a %i px title without the old minimum height', async height => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function(this: HTMLElement) {
    return { top: 0, bottom: this.classList.contains('table-status') ? height : 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0, toJSON() {} };
  });
  open();
  await waitFor(() => expect(notice().style.height).toBe(`${height + 2}px`));
  expect(notice().classList.contains('selection-banner--compact')).toBe(true);
});

it('shows dawn results inside the table overlay with a right-side acknowledgement', async () => {
  open();
  const banner = notice();
  expect(banner.textContent).toContain('昨夜，无人死亡。');
  expect(within(banner).queryByRole('button', { name: '取消' })).toBeNull();
  fireEvent.click(within(banner).getByRole('button', { name: '知道了' }));
  expect(screen.queryByRole('status', { name: '黎明公告' })).toBeNull();
  await waitFor(() => expect(banner.isConnected).toBe(false));
});

it('keeps an unacknowledged dawn notice when switching static tabs', () => {
  open();
  fireEvent.click(screen.getByRole('tab', { name: '剧本信息' }));
  expect(notice().textContent).toContain('昨夜，无人死亡。');
  expect(screen.queryByText(/已选择 0 \/ 0/)).toBeNull();
  fireEvent.click(within(notice()).getByRole('button', { name: '知道了' }));
  fireEvent.click(screen.getByRole('tab', { name: '对局状态' }));
  expect(screen.queryByRole('status', { name: '黎明公告' })).toBeNull();
});

it('lets a player selection take the overlay, then restores the pending dawn notice', async () => {
  open();
  fireEvent.click(screen.getByRole('tab', { name: '能力决策' }));
  fireEvent.click(screen.getByText('向玩家发送私密信息'));
  fireEvent.click(screen.getByRole('button', { name: '选择玩家' }));
  expect(screen.queryByRole('status', { name: '黎明公告' })).toBeNull();
  expect(screen.getByText('选择信息接收者')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  await waitFor(() => expect(notice().textContent).toContain('昨夜，无人死亡。'));
});

it('announces another peaceful dawn even when its text matches the acknowledged night', async () => {
  const adapter = demo.createDemoAdapter(room);
  vi.spyOn(demo, 'createDemoAdapter').mockReturnValue(adapter);
  open();
  fireEvent.click(within(notice()).getByRole('button', { name: '知道了' }));
  await waitFor(() => expect(screen.queryByRole('status', { name: '黎明公告' })).toBeNull());
  act(() => {
    adapter.dispatch({ type: 'nominations' }); adapter.dispatch({ type: 'endNominations' }); adapter.dispatch({ type: 'execute', yes: false });
    adapter.dispatch({ type: 'night' }); adapter.dispatch({ type: 'demoDawn' });
  });
  expect(notice().textContent).toContain('昨夜，无人死亡。');
});
