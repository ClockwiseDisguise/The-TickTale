// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { GameStats } from '../../src/features/account/Records';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const stats = { total: { games: 4, wins: 3 }, byAlignment: { good: { games: 4, wins: 3 }, evil: { games: 0, wins: 0 } }, byRole: [{ role: 'washerwoman', games: 4, wins: 3 }] };
function deferredResponse() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>(done => { resolve = done; });
  return { promise, resolve };
}
const recordViews = [
  { label: 'stats', Component: GameStats, refresh: '刷新统计', loading: '正在读取统计…', body: stats, content: '.records-totals' },
] as const;

it.each(recordViews)('keeps the same $label content mounted during a refresh', async ({ Component, refresh, loading, body, content }) => {
  const pending = deferredResponse();
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json(body)).mockReturnValueOnce(pending.promise));
  const view = render(<Component accountId="me" />);
  await screen.findByText('洗衣妇');
  const existing = view.container.querySelector(content);
  const button = screen.getByRole('button', { name: refresh });
  fireEvent.click(button);
  expect(view.container.querySelector(content)).toBe(existing);
  expect(existing?.isConnected).toBe(true);
  expect(screen.queryByText(loading)).toBeNull();
  expect(view.container.querySelector('[aria-busy="true"]')).not.toBeNull();
  expect((button as HTMLButtonElement).disabled).toBe(true);
  await act(async () => { pending.resolve(Response.json(body)); });
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
  expect(view.container.querySelector(content)).toBe(existing);
});

it.each(recordViews)('shows initial $label loading feedback until its first response', async ({ Component, loading, body }) => {
  const pending = deferredResponse();
  vi.stubGlobal('fetch', vi.fn(() => pending.promise));
  render(<Component accountId="me" />);
  expect(screen.queryByRole('status')).toBeNull();
  expect(await screen.findByRole('status', { name: loading })).toBeTruthy();
  expect(screen.queryByText('还没有对局记录')).toBeNull();
  expect(screen.queryByText('还没有胜率统计')).toBeNull();
  await act(async () => { pending.resolve(Response.json(body)); });
  await screen.findByText('洗衣妇');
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
  expect(await screen.findByRole('status', { name: loading })).toBeTruthy();
  const nextBody = { total: { games: 0, wins: 0 }, byAlignment: { good: { games: 0, wins: 0 }, evil: { games: 0, wins: 0 } }, byRole: [] };
  await act(async () => { nextAccount.resolve(Response.json(nextBody)); });
  await screen.findByText('还没有胜率统计');
  await act(async () => { oldRefresh.resolve(Response.json(body)); });
  expect(screen.queryByText('洗衣妇')).toBeNull();
});
