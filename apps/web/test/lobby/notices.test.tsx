// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { MaintenanceNotice, Notice } from '@ticktale/protocol';
import { AccountLobby } from '../../src/app/shell/AccountLobby';
import { LobbyNotice, NoticeBell, NoticeProvider, RoomNotice, VersionLink } from '../../src/features/notices/Notices';
import { APP_VERSION } from '../../src/shared/appVersion';

const now = Date.UTC(2026, 11, 26, 16);
const minute = 60_000;
const maintenance: MaintenanceNotice = {
  id: 'maintenance-1', revision: 1, reminderRevision: 1, kind: 'maintenance', outcome: 'planned',
  title: '语音服务维护', body: '可使用文字交流。', summary: '语音通话将短暂中断。',
  scopes: ['voice'], updatedAt: now - minute, startsAt: now + 55 * minute, endsAt: now + 90 * minute,
  state: 'published', publishAt: now - minute,
};
const release: Notice = {
  id: 'release-1', revision: 1, reminderRevision: 1, kind: 'release', version: APP_VERSION,
  title: '语音体验优化', summary: '更快加入语音', body: '', sections: [{ category: '优化', items: ['缩短语音连接时间。'] }],
  maintenanceId: maintenance.id, updatedAt: now - minute, state: 'published', publishAt: now - minute,
};
let notices: Notice[];
const refresh = () => act(() => { window.dispatchEvent(new Event('ticktale:notices-changed')); });

function Reader({ accountId }: { accountId?: string }) {
  return <NoticeProvider accountId={accountId}><NoticeBell /><VersionLink /><LobbyNotice /></NoticeProvider>;
}

beforeEach(() => {
  notices = [maintenance, release];
  history.replaceState({}, '', '#lobby');
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.open = false; } });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === '/api/auth/me') return Response.json({ error: { code: 'unauthenticated', message: '请先登录' } }, { status: 401 });
    if (url === '/api/notices' || url === '/api/notices?active=1') return Response.json({ now, notices });
    throw new Error('unexpected ' + url);
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  localStorage.clear();
  sessionStorage.clear();
});

it('opens a public detail without authentication and follows a release back to maintenance', async () => {
  history.replaceState({}, '', '#notices/release-1');
  render(<AccountLobby onEnterRoom={() => {}} />);
  const drawer = within(await screen.findByRole('dialog', { name: '公告与更新' }));
  expect(await drawer.findByText('缩短语音连接时间。')).toBeTruthy();
  expect(location.hash).toBe('#notices/release-1');
  fireEvent.click(drawer.getByRole('button', { name: /相关维护/ }));
  expect(drawer.getByText('可使用文字交流。')).toBeTruthy();
  expect(drawer.getByText(/00:55.*01:30/)).toBeTruthy();
  fireEvent.click(drawer.getByRole('button', { name: '关闭公告与更新' }));
  expect(location.hash).toBe('#lobby');
  expect(screen.getByRole('button', { name: '登录' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '公告与更新' })).toBeTruthy();
});

it('remembers dismissal separately from reading and resets only for relevant changes and other accounts', async () => {
  const view = render(<Reader accountId="first" />);
  fireEvent.click(await screen.findByRole('button', { name: '收起提醒' }));
  expect(screen.getByRole('button', { name: /公告与更新，有未读/ })).toBeTruthy();
  const edited = { ...maintenance, revision: 2, title: '订正语音服务维护' };
  notices = [edited];
  refresh();
  fireEvent.click(screen.getByRole('button', { name: /公告与更新/ }));
  fireEvent.click(await screen.findByRole('button', { name: /订正语音服务维护/ }));
  fireEvent.click(screen.getByRole('button', { name: '关闭公告与更新' }));
  expect(screen.queryByRole('button', { name: '收起提醒' })).toBeNull();
  expect(screen.getByRole('button', { name: '公告与更新' })).toBeTruthy();
  view.rerender(<Reader accountId="second" />);
  expect(screen.getByRole('button', { name: '收起提醒' })).toBeTruthy();
  view.rerender(<Reader accountId="first" />);
  expect(screen.queryByRole('button', { name: '收起提醒' })).toBeNull();
  notices = [{ ...edited, startsAt: now + 5 * minute, revision: 3, reminderRevision: 2 }];
  refresh();
  expect(await screen.findByText('5 分钟后维护')).toBeTruthy();
  expect(screen.getByRole('button', { name: /公告与更新，有未读/ })).toBeTruthy();
});

it('does not mark old releases as new and clears new version dots only when the detail opens', async () => {
  notices = [release];
  render(<Reader />);
  await waitFor(() => expect(localStorage.getItem('ticktale:notices:visitor')).toBeTruthy());
  expect(screen.getByRole('button', { name: 'v' + APP_VERSION + '，查看更新' })).toBeTruthy();
  notices = [{ ...release, id: 'release-2', publishAt: now + 1, title: '好友界面调整' }, release];
  vi.stubGlobal('fetch', async () => Response.json({ now: now + 100, notices }));
  refresh();
  fireEvent.click(await screen.findByRole('button', { name: /有新版本/ }));
  expect(screen.getByRole('button', { name: '更新日志' }).getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: /好友界面调整/ }));
  fireEvent.click(screen.getByRole('button', { name: '关闭公告与更新' }));
  expect(screen.queryByRole('button', { name: /有新版本/ })).toBeNull();
});

it('shows only relevant maintenance in rooms, repeats at thresholds, and stops on cancellation', async () => {
  vi.useFakeTimers();
  const renderRoom = (voice: boolean, setup = false) => <NoticeProvider>
    <RoomNotice mode="online" setup={setup} ai={false} voice={voice} />
  </NoticeProvider>;
  const view = render(renderRoom(false));
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(screen.queryByRole('button')).toBeNull();
  view.rerender(renderRoom(true, true));
  expect(screen.getByText(maintenance.summary)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '收起提醒' }));
  expect(screen.queryByRole('button')).toBeNull();
  view.rerender(renderRoom(true));
  vi.stubGlobal('fetch', async () => Response.json({ now: now + 40 * minute, notices }));
  await act(async () => { await vi.advanceTimersByTimeAsync(minute); });
  expect(screen.getByText('15 分钟后维护')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '收起提醒' }));
  vi.stubGlobal('fetch', async () => Response.json({ now: now + 50 * minute, notices }));
  await act(async () => { await vi.advanceTimersByTimeAsync(minute); });
  expect(screen.getByText('5 分钟后维护')).toBeTruthy();
  notices = [{ ...maintenance, outcome: 'cancelled', reminderRevision: 2 }];
  await act(async () => { await vi.advanceTimersByTimeAsync(minute); });
  expect(screen.queryByRole('button')).toBeNull();
});

it('returns control to the game when the workspace hides reminders for a vote or handoff', async () => {
  history.replaceState({}, '', '#room/123456');
  const view = render(<NoticeProvider><RoomNotice mode="online" setup={false} ai={false} voice /></NoticeProvider>);
  fireEvent.click(await screen.findByRole('button', { name: /分钟后维护/ }));
  expect(screen.getByRole('dialog', { name: '公告与更新' })).toBeTruthy();
  view.rerender(<NoticeProvider><button>投票</button></NoticeProvider>);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(location.hash).toBe('#room/123456');
});

it('uses an unexpired static maintenance snapshot only during an API failure', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  const fetcher = vi.fn(async (url: string) => url === '/maintenance.json'
    ? Response.json({ now, expiresAt: now + 1000, notices: [maintenance] }) : new Response('', { status: 503 }));
  vi.stubGlobal('fetch', fetcher);
  render(<Reader />);
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(screen.getByRole('button', { name: '重试连接' })).toBeTruthy();
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(screen.queryByRole('button', { name: /语音服务维护/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '公告与更新' }));
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(screen.getByText('公告暂时无法更新。')).toBeTruthy();
  expect(screen.queryByText(/语音服务维护/)).toBeNull();
});
