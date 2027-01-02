// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { MaintenanceNotice, Notice } from '@ticktale/protocol';
import { AccountLobby } from '../../src/app/shell/AccountLobby';
import { AboutPage } from '../../src/features/about/AboutPage';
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
  const drawer = within(await screen.findByRole('dialog', { name: '通知' }));
  expect(await drawer.findByText('缩短语音连接时间。')).toBeTruthy();
  expect(location.hash).toBe('#notices/release-1');
  fireEvent.click(drawer.getByRole('button', { name: /相关维护/ }));
  expect(drawer.getByText('可使用文字交流。')).toBeTruthy();
  expect(drawer.getByText(/00:55.*01:30/)).toBeTruthy();
  fireEvent.click(drawer.getByRole('button', { name: '关闭通知' }));
  expect(location.hash).toBe('#lobby');
  expect(screen.getByRole('button', { name: '游客，个人菜单' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '通知' })).toBeTruthy();
});

it('keeps releases in their own tab even when pinned and drops expired pins', async () => {
  const older = { ...release, id: 'old', title: '旧版说明', pinned: true, publishAt: now - 3 * minute };
  notices = [
    release, older, { ...maintenance, pinned: true, publishAt: now - 2 * minute },
    { id: 'expired', kind: 'announcement', title: '过期通知', priority: 'normal', expiresAt: now, pinned: true,
      state: 'published', publishAt: now - 4 * minute, updatedAt: now, summary: '', body: '', revision: 1, reminderRevision: 1 },
  ];
  render(<Reader />);
  fireEvent.click(screen.getByRole('button', { name: '通知' }));
  const list = within(await screen.findByRole('list'));
  const titles = () => list.getAllByRole('listitem').map(row => row.querySelector('strong')?.textContent);
  expect(titles()).toEqual([maintenance.title, '过期通知']);
  expect(list.getAllByText('置顶')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: '更新日志' }));
  expect(titles()).toEqual([older.title, release.title]);
  expect(list.getAllByText('置顶')).toHaveLength(1);
});

it('remembers dismissal separately from reading and resets only for relevant changes and other accounts', async () => {
  const view = render(<Reader accountId="first" />);
  fireEvent.click(await screen.findByRole('button', { name: '收起提醒' }));
  expect(screen.getByRole('button', { name: /通知，有未读/ })).toBeTruthy();
  const edited = { ...maintenance, revision: 2, title: '订正语音服务维护' };
  notices = [edited];
  refresh();
  fireEvent.click(screen.getByRole('button', { name: /通知/ }));
  fireEvent.click(await screen.findByRole('button', { name: /订正语音服务维护/ }));
  fireEvent.click(screen.getByRole('button', { name: '关闭通知' }));
  expect(screen.queryByRole('button', { name: '收起提醒' })).toBeNull();
  expect(screen.getByRole('button', { name: '通知' })).toBeTruthy();
  view.rerender(<Reader accountId="second" />);
  expect(screen.getByRole('button', { name: '收起提醒' })).toBeTruthy();
  view.rerender(<Reader accountId="first" />);
  expect(screen.queryByRole('button', { name: '收起提醒' })).toBeNull();
  notices = [{ ...edited, startsAt: now + 5 * minute, revision: 3, reminderRevision: 2 }];
  refresh();
  expect(await screen.findByText('5 分钟后维护')).toBeTruthy();
  expect(screen.getByRole('button', { name: /通知，有未读/ })).toBeTruthy();
});

it('lets returning visitors read announcements and updates without any unread dots', async () => {
  localStorage.setItem('ticktale:notices:visitor', JSON.stringify({ firstVisit: now - 2 * minute, read: {}, closed: {} }));
  render(<Reader />);
  await screen.findByRole('button', { name: '收起提醒' });
  expect(screen.queryAllByRole('button', { name: /有未读|有新版本/ })).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: '通知' }));
  fireEvent.click(screen.getByRole('button', { name: '更新日志' }));
  expect(await screen.findByText(release.title)).toBeTruthy();
  expect(screen.queryByRole('img', { name: '未读' })).toBeNull();
});

it('clears notices loaded after the bell click but leaves new releases unread on the version link', async () => {
  localStorage.setItem('ticktale:notices:account:first', JSON.stringify({ firstVisit: now - 2 * minute, read: {}, closed: {} }));
  const view = render(<Reader accountId="first" />);
  const bell = await screen.findByRole('button', { name: /通知，有未读/ });
  const announcement: Notice = {
    id: 'news', kind: 'announcement', title: '活动通知', priority: 'normal', expiresAt: null,
    summary: '活动即将开始', body: '', state: 'published', publishAt: now, updatedAt: now, revision: 1, reminderRevision: 1,
  };
  notices = [...notices, announcement];
  fireEvent.click(bell);
  expect(bell.getAttribute('aria-label')).toBe('通知');
  expect(await screen.findByText(announcement.title)).toBeTruthy();
  expect(screen.queryByRole('img', { name: '未读' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '关闭通知' }));
  expect(bell.getAttribute('aria-label')).toBe('通知');
  expect(screen.getByRole('button', { name: /有新版本/ })).toBeTruthy();
  view.rerender(<Reader accountId="second" />);
  expect(bell.getAttribute('aria-label')).toContain('有未读');
  view.rerender(<Reader accountId="first" />);
  expect(bell.getAttribute('aria-label')).toBe('通知');
});

it('shows the latest public release in the lobby and about page regardless of pins or edits', async () => {
  notices = [
    { ...release, pinned: true, updatedAt: now, version: '1.0.0' },
    { ...release, id: 'current', publishAt: now - 1000, version: '1.1.0' },
    { ...release, id: 'scheduled', publishAt: now + minute, version: '1.2.0' },
  ];
  render(<NoticeProvider><VersionLink /><AboutPage onBack={() => {}} /></NoticeProvider>);
  await screen.findByText('The TickTale · v1.1.0');
  const links = screen.getAllByRole('button', { name: 'v1.1.0，查看更新' });
  expect(links.map(link => link.textContent)).toEqual(['v1.1.0 · 查看更新', 'v1.1.0']);
});

it('falls back to the build version if release updates become unavailable', async () => {
  notices = [{ ...release, version: '1.1.0' }];
  render(<Reader />);
  await screen.findByRole('button', { name: 'v1.1.0，查看更新' });
  vi.stubGlobal('fetch', async () => new Response('', { status: 503 }));
  refresh();
  expect(await screen.findByRole('button', { name: 'v' + APP_VERSION + '，查看更新' })).toBeTruthy();
});

it('ignores old releases and clears only updates when an account clicks the version', async () => {
  notices = [release];
  render(<Reader accountId="first" />);
  await waitFor(() => expect(localStorage.getItem('ticktale:notices:account:first')).toBeTruthy());
  expect(screen.getByRole('button', { name: 'v' + APP_VERSION + '，查看更新' })).toBeTruthy();
  notices = [{ ...release, id: 'release-2', publishAt: now + 1, title: '好友界面调整' }, release, maintenance];
  vi.stubGlobal('fetch', async () => Response.json({ now: now + 100, notices }));
  refresh();
  fireEvent.click(await screen.findByRole('button', { name: /有新版本/ }));
  expect(screen.getByRole('button', { name: '更新日志' }).getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: '关闭通知' }));
  expect(screen.queryByRole('button', { name: /有新版本/ })).toBeNull();
  expect(screen.getByRole('button', { name: /通知，有未读/ })).toBeTruthy();
});

it('shows relevant maintenance before dealing, repeats at thresholds, and stops on cancellation', async () => {
  vi.useFakeTimers();
  const renderRoom = (voice: boolean) => <NoticeProvider>
    <RoomNotice mode="online" setup ai={false} voice={voice} />
  </NoticeProvider>;
  const view = render(renderRoom(false));
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(screen.queryByRole('button')).toBeNull();
  view.rerender(renderRoom(true));
  expect(screen.getByText(maintenance.summary)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '收起提醒' }));
  expect(screen.queryByRole('button')).toBeNull();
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

const policy = { lobbyLeadMinutes: 30, roomLeadMinutes: 20, repeatMinutes: [9, 3], remindAtStart: false, recoveryHours: 2 };

function reminderClock() {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  vi.stubGlobal('fetch', async () => Response.json({ now: Date.now(), notices }));
  return async (minutes: number) => {
    await act(async () => { await vi.advanceTimersByTimeAsync(minutes * minute); });
  };
}

it('keeps published maintenance readable before scheduled reminders, then shows only configured repeats', async () => {
  notices = [{ ...maintenance, reminderPolicy: policy }];
  const advance = reminderClock();
  render(<NoticeProvider accountId="first">
    <NoticeBell /><LobbyNotice /><RoomNotice mode="online" setup ai={false} voice />
  </NoticeProvider>);
  await advance(0);
  const bell = screen.getByRole('button', { name: /通知，有未读/ });
  expect(bell.hasAttribute('data-maintenance')).toBe(false);
  expect(screen.queryByRole('button', { name: '收起提醒' })).toBeNull();
  fireEvent.click(bell);
  fireEvent.click(screen.getByRole('button', { name: /语音服务维护/ }));
  expect(screen.getByText(maintenance.body)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '关闭通知' }));
  await advance(25);
  expect(screen.getByText('30 分钟后维护')).toBeTruthy();
  expect(bell.hasAttribute('data-maintenance')).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: '收起提醒' }));
  await advance(10);
  expect(screen.getByText('20 分钟后维护')).toBeTruthy();
  expect(bell.hasAttribute('data-maintenance')).toBe(true);
  expect(bell.getAttribute('aria-label')).toBe('通知');
  fireEvent.click(screen.getByRole('button', { name: '收起提醒' }));
  await advance(5);
  expect(screen.queryByRole('button', { name: '收起提醒' })).toBeNull();
  await advance(6);
  expect(screen.getByText('9 分钟后维护')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '收起提醒' }));
  await advance(6);
  expect(screen.getByText('3 分钟后维护').closest('[data-final-repeat]')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '收起提醒' }));
  await advance(3);
  expect(screen.queryByRole('button', { name: '收起提醒' })).toBeNull();
});

it('keeps default and custom maintenance schedules independent, including start-only lobby reminders', async () => {
  notices = [
    { ...maintenance, startsAt: now + 65 * minute },
    { ...maintenance, id: 'online-1', title: '联机维护', scopes: ['online'],
      reminderPolicy: { ...policy, lobbyLeadMinutes: 0, roomLeadMinutes: 8, repeatMinutes: [], remindAtStart: true } },
  ];
  const advance = reminderClock();
  render(<NoticeProvider>
    <section aria-label="大厅"><LobbyNotice /></section>
    <section aria-label="房间"><RoomNotice mode="online" setup ai={false} voice /></section>
  </NoticeProvider>);
  const lobby = within(screen.getByRole('region', { name: '大厅' }));
  const room = within(screen.getByRole('region', { name: '房间' }));
  await advance(0);
  expect(lobby.getByRole('button', { name: /语音服务维护/ })).toBeTruthy();
  expect(room.queryByRole('button')).toBeNull();
  fireEvent.click(lobby.getByRole('button', { name: '收起提醒' }));
  await advance(5);
  expect(room.getByText('60 分钟后维护')).toBeTruthy();
  fireEvent.click(room.getByRole('button', { name: '收起提醒' }));
  await advance(42);
  expect(room.getByRole('button', { name: /联机维护/ })).toBeTruthy();
  fireEvent.click(room.getByRole('button', { name: '收起提醒' }));
  expect(lobby.queryByRole('button')).toBeNull();
  await advance(8);
  expect(lobby.getByRole('button', { name: /联机维护/ })).toBeTruthy();
  expect(room.getByRole('button', { name: /联机维护/ })).toBeTruthy();
});

it('drops completed maintenance from the banner, unread bell and full list even with a legacy feed', async () => {
  notices = [maintenance];
  const advance = reminderClock();
  render(<Reader accountId="first" />);
  await advance(0);
  expect(screen.getByRole('button', { name: /通知，有未读/ })).toBeTruthy();
  expect(screen.getByRole('button', { name: '收起提醒' })).toBeTruthy();
  notices = [{ ...maintenance, outcome: 'completed', pinned: true, updatedAt: now + minute, reminderPolicy: policy }];
  await advance(1);
  expect(screen.queryByRole('button', { name: '收起提醒' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '通知' }));
  await advance(0);
  expect(screen.getByText('暂无公告')).toBeTruthy();
});

it('expires cancellation banners at the configured hour and honors zero', async () => {
  notices = [
    { ...maintenance, outcome: 'cancelled', updatedAt: now, reminderPolicy: policy },
    { ...maintenance, id: 'cancel-1', title: '取消不提醒', outcome: 'cancelled', updatedAt: now, reminderPolicy: { ...policy, recoveryHours: 0 } },
  ];
  const advance = reminderClock();
  render(<Reader />);
  await advance(0);
  expect(screen.getByRole('button', { name: /已取消，语音服务维护/ })).toBeTruthy();
  expect(screen.queryByText('取消不提醒')).toBeNull();
  await advance(120);
  expect(screen.queryByRole('button', { name: '收起提醒' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /通知/ }));
  expect(screen.getAllByText('已取消')).toHaveLength(2);
});

it('closes room details at game start and stays silent through later reminders and maintenance', async () => {
  history.replaceState({}, '', '#room/123456');
  const advance = reminderClock();
  const room = (setup: boolean) => <NoticeProvider><RoomNotice mode="online" setup={setup} ai={false} voice /></NoticeProvider>;
  const view = render(room(true));
  await advance(0);
  fireEvent.click(screen.getByRole('button', { name: /分钟后维护/ }));
  expect(screen.getByRole('dialog', { name: '通知' })).toBeTruthy();
  view.rerender(room(false));
  expect(screen.queryByRole('dialog')).toBeNull();
  for (const minutes of [0, 40, 10, 5]) {
    await advance(minutes);
    expect(screen.queryByRole('button', { name: '收起提醒' })).toBeNull();
  }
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
  fireEvent.click(screen.getByRole('button', { name: '通知' }));
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(screen.getByText('公告暂时无法更新。')).toBeTruthy();
  expect(screen.queryByText(/语音服务维护/)).toBeNull();
});
