// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { SimulationState } from '@ticktale/protocol';
import { GuestStorytellerPage } from '../../src/features/single-player/GuestStorytellerPage';
import { mockResizeObserver } from '../fixtures/browser';
import { mockDialogMethods } from '../fixtures/dialog';
import { networkSnapshot } from '../fixtures/snapshots';

const state: SimulationState = {
  id: 'guest-table', mode: 'live-storytelling', hostId: 'host', clockNow: 1_000,
  actors: [{ id: 'host', name: '说书人', seat: null, storyteller: true }],
  snapshot: networkSnapshot(), tasks: [],
  liveSave: { id: 'save-a', name: '私密存档名', version: 4, seatCount: 7, scriptName: '暗流涌动',
    phase: '第 2 夜', finished: false, createdAt: 1_000, updatedAt: 2_000 },
};
const base = '/api/guest-storyteller';
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const request = vi.fn<typeof fetch>();
const replace = vi.fn();
const button = (name: string) => screen.getByRole('button', { name });

beforeEach(() => {
  localStorage.clear();
  mockResizeObserver();
  mockDialogMethods();
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.stubGlobal('location', { ...location, replace });
  vi.stubGlobal('fetch', request);
  request.mockImplementation(async () => json({ state }));
});
afterEach(() => {
  cleanup(); localStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals();
  replace.mockReset(); request.mockReset();
});

async function leave() {
  render(<GuestStorytellerPage />);
  fireEvent.click(await screen.findByRole('button', { name: '菜单' }));
  fireEvent.click(within(screen.getByRole('group', { name: '房间选项' })).getByRole('button', { name: '结束游客体验' }));
}

it('保留进度失败时留在当前对局，重试成功才返回首页', async () => {
  await leave();
  request.mockResolvedValueOnce(json({}, 503));
  fireEvent.click(button('保留进度并返回首页'));
  expect((await screen.findByRole('alert')).textContent).toContain('保留');
  expect(replace).not.toHaveBeenCalled();
  request.mockResolvedValueOnce(json({ ok: true }));
  fireEvent.click(button('保留进度并返回首页'));
  await waitFor(() => expect(replace).toHaveBeenCalledWith('/'));
  expect(request.mock.calls.map(([path]) => path)).toEqual([base, base + '/guest-table/keep', base + '/guest-table/keep']);
});

it('取消清除不发送请求，再次确认才清除本局', async () => {
  await leave();
  fireEvent.click(button('清除本局'));
  fireEvent.click(button('取消'));
  expect(request).toHaveBeenCalledTimes(1);
  fireEvent.click(button('清除本局'));
  request.mockResolvedValueOnce(json({ ok: true }));
  fireEvent.click(button('确认清除并返回首页'));
  await waitFor(() => expect(replace).toHaveBeenCalledWith('/'));
  expect(request.mock.calls.map(([path]) => path)).toEqual([base, base + '/guest-table/end']);
});

it('重入时先显示非敏感摘要，继续后才加载工作台', async () => {
  request.mockResolvedValueOnce(json({ state, guestResumed: true }));
  render(<GuestStorytellerPage />);
  await screen.findByText('暗流涌动');
  expect(document.body.textContent).toContain('第 2 夜');
  expect(document.body.textContent).not.toContain('私密存档名');
  expect(screen.queryByRole('button', { name: '菜单' })).toBeNull();
  fireEvent.click(button('重新开始'));
  fireEvent.click(button('取消'));
  expect(request).toHaveBeenCalledTimes(1);
  fireEvent.click(button('继续上次对局'));
  await screen.findByRole('button', { name: '菜单' });
  expect(JSON.parse(String(request.mock.calls[1]![1]!.body)).type).toBe('snapshot');
});

it('重新进入锁定的游客局时隐藏摘要和重开操作', async () => {
  request.mockResolvedValueOnce(json({ state: { ...state, liveLocked: true }, guestResumed: true }));
  render(<GuestStorytellerPage />);
  await screen.findByText(/已锁定/);
  expect(document.body.textContent).not.toMatch(/暗流涌动|第 2 夜|私密存档名/);
  expect(screen.queryByRole('button', { name: '重新开始' })).toBeNull();
});

it('摘要显示期间在另一个页面锁定后，继续进入时仍须解锁', async () => {
  request.mockResolvedValueOnce(json({ state, guestResumed: true }))
    .mockResolvedValueOnce(json({ state: { ...state, liveSave: undefined, liveLocked: true, livePinSet: true } }));
  render(<GuestStorytellerPage />);
  fireEvent.click(await screen.findByRole('button', { name: '继续上次对局' }));
  fireEvent.click(await screen.findByRole('button', { name: '返回说书人' }));
  expect(screen.getByLabelText('本局解锁码')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '菜单' })).toBeNull();
});

it('上局过期时先提示，用户确认后才进入新局', async () => {
  request.mockResolvedValueOnce(json({ state, guestResumed: false, guestExpired: true }));
  render(<GuestStorytellerPage />);
  await screen.findByRole('heading', { name: '未找到上次进度' });
  expect(screen.queryByRole('button', { name: '菜单' })).toBeNull();
  fireEvent.click(button('开始新局'));
  await screen.findByRole('button', { name: '菜单' });
});

it('保留后浏览器丢失凭据也会给出提示，浏览器标记不包含存档内容', async () => {
  request.mockImplementation(async () => json({ state, guestResumed: false, guestExpired: false }));
  const first = render(<GuestStorytellerPage />);
  await screen.findByRole('button', { name: '菜单' });
  first.unmount();
  expect(localStorage.getItem('ticktale.guest.hasProgress')).toBe('1');
  render(<GuestStorytellerPage />);
  await screen.findByRole('heading', { name: '未找到上次进度' });
  expect(screen.queryByRole('button', { name: '菜单' })).toBeNull();
});
