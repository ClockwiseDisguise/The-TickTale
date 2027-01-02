// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { RoomInvitePreviewDto, RoomViewDto } from '@ticktale/protocol';
import { App } from '../../src/app/App';
import { readAuthorizedRoom, readSessionProfile, saveSession } from '../../src/shared/session';
import type { RoomEntry } from '../../src/shared/types';
import { clearToasts } from '../../src/shared/ui/useToast';
import { mockDialogMethods } from '../fixtures/dialog';
import { networkSnapshot, profile } from '../fixtures/snapshots';

vi.mock('../../src/features/game/GameRoom', () => ({
  GameRoom: ({ room }: { room: RoomEntry }) => <h1>已入房 · {room.profile.displayName} · {room.viewer}</h1>,
}));

const token = 'R3swQY7d';
const guest = { ...profile, id: 'p1', displayName: '小青', avatar: null, guest: true as const };
const account = { ...profile, avatar: null, tutorialSeen: false };
const room = networkSnapshot().room;
const preview: RoomInvitePreviewDto = {
  id: room.id, title: room.title, status: 'lobby', memberCount: 7, memberLimit: 20,
  hasKey: true, bypass: true, allowGuests: true,
};
const failure = (code: string, message: string, status = 403) => Response.json({ error: { code, message } }, { status });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const fill = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
function changeLanguageInAnotherTab(locale: string) {
  localStorage.setItem('ticktale.locale', locale);
  act(() => { window.dispatchEvent(new StorageEvent('storage', { key: 'ticktale.locale' })); });
}

beforeEach(() => {
  history.replaceState({}, '', '#i/' + token);
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.stubGlobal('BroadcastChannel', undefined);
  mockDialogMethods();
});
afterEach(() => {
  cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); clearToasts();
  history.replaceState({}, '', '/'); sessionStorage.clear(); localStorage.clear();
});

function serve(options: {
  signedIn?: typeof guest | typeof account;
  invitation?: Partial<RoomInvitePreviewDto>;
  activeRoom?: RoomViewDto;
  rejectJoin?(): Response | undefined;
} = {}) {
  let current = options.signedIn;
  const fetcher = vi.fn(async (path: string, init: RequestInit) => {
    if (path === '/api/auth/me') return current ? Response.json(current) : failure('unauthenticated', '请登录', 401);
    if (path === '/api/auth/guest') { current = guest; return Response.json(guest); }
    if (path === '/api/auth/logout') { current = undefined; return Response.json({}); }
    if (path === '/api/auth/login') {
      if (JSON.parse(String(init.body)).captcha === 'FAIL') return failure('captcha-invalid', '验证码错误', 400);
      current = account;
      return Response.json({ profile: account, expiresAt: Date.now() + 60_000 });
    }
    if (path === '/api/auth/captcha') return Response.json({ id: 'captcha', image: 'data:image/svg+xml;base64,PHN2Zy8+', expiresAt: Date.now() + 60_000 });
    if (path === '/api/config') return Response.json({ admissionPlugins: [] });
    if (path === '/api/friends') return Response.json({ friends: [] });
    if (path === '/api/friends/pending-count') return Response.json({ requests: 0, invitations: 0 });
    if (path === '/api/room-invites/preview') return Response.json({ ...preview, ...options.invitation });
    if (path === '/api/rooms' && init.method === 'POST') return Response.json(room);
    if (path === '/api/rooms/mine') return Response.json({ activeRoom: options.activeRoom ?? null });
    if (path === '/api/rooms/' + room.id + '/join') return options.rejectJoin?.() ?? Response.json(room);
    if (path === '/api/rooms/' + room.id) return Response.json(room);
    if (options.activeRoom && path === '/api/rooms/' + options.activeRoom.id) return Response.json(options.activeRoom);
    throw new Error(path);
  });
  vi.stubGlobal('fetch', fetcher);
  const bodies = (suffix: string) => fetcher.mock.calls.filter(([path]) => path.endsWith(suffix)).map(([, init]) => JSON.parse(String(init.body)));
  return { bodies, fetcher };
}

it('previews without joining, explicitly signs in a guest, replaces the invite URL and restores the same seat on refresh', async () => {
  saveSession(profile);
  const { bodies, fetcher } = serve();
  const view = render(<App />);
  await screen.findByRole('heading', { name: room.title }, { timeout: 5000 });
  expect(bodies('/preview')).toEqual([{ token }]);
  expect(bodies('/guest')).toEqual([]);
  expect(bodies('/join')).toEqual([]);
  expect(screen.queryByLabelText(/^房间密钥/)).toBeNull();
  expect(screen.getByText(/7 \/ 20 人/)).toBeTruthy();
  const length = history.length;
  fill(/^昵称/, ' 小青 '); click('游客加入');
  await screen.findByText('已入房 · 小青 · player');
  expect(bodies('/guest')).toEqual([{ displayName: '小青' }]);
  expect(bodies('/join')).toEqual([{ inviteToken: token }]);
  expect(location.hash).not.toContain(token);
  expect(location.hash).toBe('#room/' + room.id);
  expect(history.length).toBe(length);
  expect(JSON.stringify([sessionStorage, localStorage, history.state])).not.toContain(token);
  expect(readAuthorizedRoom()?.profile.guest).toBe(true);
  view.unmount();
  render(<App />);
  await screen.findByText('已入房 · 小青 · player');
  expect(bodies('/guest')).toHaveLength(1);
  expect(fetcher.mock.calls.some(([path]) => /friends|accounts|scripts/.test(path))).toBe(false);
});

it('switches the invite form in place without reloading the token, losing input or translating room data', async () => {
  const { bodies } = serve({ invitation: { bypass: false } });
  render(<App />);
  await screen.findByRole('heading', { name: room.title });
  fill(/^昵称/, '小青');
  fill(/^房间密钥/, 'Correct');
  expect(screen.queryByRole('button', { name: /设置/ })).toBeNull();
  changeLanguageInAnotherTab('en');
  expect(document.documentElement.lang).toBe('en');
  expect(screen.getByRole('heading', { name: room.title })).toBeTruthy();
  expect(screen.getByLabelText(/^Display name/)).toHaveProperty('value', '小青');
  expect(screen.getByLabelText(/^Room password/)).toHaveProperty('value', 'Correct');
  expect(bodies('/preview')).toEqual([{ token }]);
  expect(bodies('/join')).toEqual([]);
  expect(JSON.stringify(localStorage)).not.toContain('Correct');
  click('Join as guest');
  await screen.findByText('已入房 · 小青 · player');
  expect(bodies('/guest')).toEqual([{ displayName: '小青' }]);
  expect(bodies('/join')).toEqual([{ roomKey: 'Correct', inviteToken: token }]);
});

it('restores the language and updates an existing error on storage changes without retrying a join', async () => {
  const { bodies } = serve({ signedIn: guest, rejectJoin: () => failure('room-full', '房间已满') });
  const view = render(<App />);
  await screen.findByRole('heading', { name: room.title });
  changeLanguageInAnotherTab('en');
  view.unmount();
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: 'Join room' }));
  await screen.findByText('The room is full.');
  changeLanguageInAnotherTab('unsupported');
  expect(screen.getByText('房间已满')).toBeTruthy();
  expect(document.documentElement.lang).toBe('zh-CN');
  expect(bodies('/join')).toHaveLength(1);
});

it('offers late spectator entry only when the invitation permits traveler requests', async () => {
  const { bodies } = serve({ signedIn: guest, invitation: { status: 'playing', canRequest: true } });
  render(<App />);
  await screen.findByText(/申请成为旅行者/);
  click('加入房间');
  await screen.findByText('已入房 · 小青 · player');
  expect(bodies('/join')).toEqual([{ inviteToken: token }]);
});

it('allows account login and retry on the original invitation when new guests are blocked, skipping the welcome page', async () => {
  const token = '7mK9dYp4';
  history.replaceState({}, '', '#i/' + token);
  const { bodies } = serve({ signedIn: guest, invitation: { allowGuests: false, bypass: false } });
  render(<App />);
  await screen.findByText(/暂停接收新游客/);
  expect(screen.queryByRole('button', { name: '游客加入' })).toBeNull();
  click('登录账号');
  await screen.findByAltText('登录验证码');
  fill('用户名', 'traveler'); fill('密码', 'secret-password'); fill('验证码', 'FAIL'); click('登录钟楼');
  await screen.findByText('验证码错误');
  expect(location.hash).toBe('#i/' + token);
  await waitFor(() => expect(screen.getByLabelText('验证码')).toHaveProperty('value', ''));
  fill('验证码', 'ABCD'); click('登录钟楼');
  await screen.findByRole('heading', { name: room.title });
  expect(readSessionProfile()?.guest).toBeUndefined();
  expect(bodies('/join')).toHaveLength(0);
  expect(JSON.stringify(bodies('/login'))).not.toContain(token);
  expect(screen.getByRole('button', { name: '加入房间' })).toHaveProperty('disabled', true);
  fill(/^房间密钥/, 'Correct'); click('加入房间');
  await screen.findByText('已入房 · 钟楼旅人 · storyteller');
  expect(bodies('/join')).toEqual([{ roomKey: 'Correct', inviteToken: token }]);
  expect(location.hash).toBe('#room/' + room.id);
});

it('keeps the entered nickname when returning from login and requests a newly required key without signing up twice', async () => {
  let first = true;
  const { bodies } = serve({ invitation: { hasKey: false, bypass: false }, rejectJoin: () => {
    if (first) { first = false; return failure('room-key-required', '请补填密钥'); }
  } });
  render(<App />);
  await screen.findByLabelText(/^昵称/);
  fill(/^昵称/, '小青'); click('登录账号');
  await screen.findByAltText('登录验证码'); click('返回房间邀请');
  expect(screen.getByLabelText(/^昵称/)).toHaveProperty('value', '小青');
  click('游客加入');
  await screen.findByText('请补填密钥');
  fill(/^房间密钥/, 'NewKey'); click('加入房间');
  await screen.findByText('已入房 · 小青 · player');
  expect(bodies('/guest')).toHaveLength(1);
  expect(bodies('/join')).toEqual([{ inviteToken: token }, { inviteToken: token, roomKey: 'NewKey' }]);
});

it('never falls back to manual join on revocation, then allows a deliberate keyless join by room ID', async () => {
  let revoked = true;
  const { bodies } = serve({ signedIn: guest, rejectJoin: () => {
    if (revoked) { revoked = false; return failure('invitation-not-available', '邀请不可用'); }
  } });
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: '加入房间' }));
  await screen.findByText('邀请已失效，请向房主获取新链接');
  expect(bodies('/join')).toEqual([{ inviteToken: token }]);
  click('手动输入房号');
  fill(/^房间 ID/, room.id); click('加入房间');
  await screen.findByText('已入房 · 小青 · player');
  expect(bodies('/join')).toEqual([{ inviteToken: token }, {}]);
});

it('returns to an existing room instead of joining a second room or replacing a guest identity', async () => {
  const { bodies } = serve({ signedIn: guest, activeRoom: { ...room, id: '123456' }, invitation: { allowGuests: false } });
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: '返回已有房间' }));
  await screen.findByText('已入房 · 小青 · player');
  expect(location.hash).toBe('#room/123456');
  expect(bodies('/join')).toHaveLength(0);
  expect(bodies('/logout')).toHaveLength(0);
});

it.each([
  ['#i/', '7mK9dYp4wX3q'],
  ['#i/', 'A'.repeat(23)],
  ['#invite/', 'a-_'.repeat(14) + 'b'],
])('still opens a previous invitation %s%s and replaces its URL on entry', async (prefix, oldToken) => {
  history.replaceState({}, '', prefix + oldToken);
  const { bodies } = serve({ signedIn: guest });
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: '加入房间' }));
  await screen.findByText('已入房 · 小青 · player');
  expect(bodies('/join')).toEqual([{ inviteToken: oldToken }]);
  expect(location.hash).toBe('#room/' + room.id);
});

it('offers manual entry on a malformed link and asks for a missing key without losing the room number', async () => {
  history.replaceState({}, '', '#i/incomplete');
  let first = true;
  const { bodies } = serve({ rejectJoin: () => {
    if (first) { first = false; return failure('wrong-room-key', '房间密钥不正确'); }
  } });
  render(<App />);
  await screen.findByText('邀请已失效，请向房主获取新链接');
  expect(bodies('/preview')).toHaveLength(0);
  click('手动输入房号');
  expect(location.hash).toBe('#join');
  fill(/^昵称/, '小青'); fill(/^房间 ID/, room.id); click('游客加入');
  await screen.findByText(/这个房间需要密钥/);
  expect(screen.getByLabelText(/^房间 ID/)).toHaveProperty('value', room.id);
  fill(/^房间密钥/, 'manualKey'); click('加入房间');
  await screen.findByText('已入房 · 小青 · player');
  expect(bodies('/guest')).toHaveLength(1);
  expect(bodies('/join')).toEqual([{}, { roomKey: 'manualKey' }]);
});

it('does not open account saves or a friend list through an old simulation bookmark as a guest', async () => {
  history.replaceState({}, '', '#single-player/old');
  const { fetcher } = serve({ signedIn: guest });
  render(<App />);
  await screen.findByRole('button', { name: '游客，个人菜单' });
  expect(fetcher.mock.calls.some(([path]) => /single-player|friends/.test(path))).toBe(false);
  expect(location.hash).toBe('#lobby');
});

it('游客在显示设置切换语言后仍停留在当前页面，无需创建游客身份', async () => {
  history.replaceState({}, '', '#lobby');
  const { fetcher } = serve();
  render(<App />);
  const trigger = await screen.findByRole('button', { name: '游客，个人菜单' });
  fireEvent.click(trigger);
  click('显示设置');
  expect(screen.getByRole('dialog', { name: '显示设置' })).toBeTruthy();
  expect(screen.getByRole('radiogroup', { name: '界面主题' })).toBeTruthy();
  fireEvent.click(screen.getByRole('radio', { name: 'English' }));
  expect(screen.getByRole('dialog', { name: 'Display settings' })).toBeTruthy();
  click('Close dialog');
  expect(trigger).toBe(document.activeElement);
  expect(localStorage.getItem('ticktale.locale')).toBe('en');
  expect(location.hash).toBe('#lobby');
  expect(fetcher.mock.calls.some(([path]) => /guest|captcha|friends|accounts/.test(path))).toBe(false);
});

it('公共大厅不申请游客身份，登录及返回保持当前卡片，只有建房提交时才取昵称', async () => {
  history.replaceState({}, '', '/');
  const { fetcher, bodies } = serve();
  render(<App />);
  await screen.findByRole('button', { name: '游客，个人菜单' });
  expect(screen.getByRole('tab', { selected: true }).textContent).toBe('线下说书');
  expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual(['线下说书', '联机对局', '单人模拟', '钟楼百科', '剧本工坊']);
  expect(fetcher.mock.calls.some(([path]) => /guest|captcha|single-player|friends/.test(path))).toBe(false);
  const clock = document.querySelector('.clock-dial');
  fireEvent.click(screen.getByRole('tab', { name: '联机对局' }));
  await screen.findByRole('button', { name: /联机对局/ });
  click('游客，个人菜单');
  click('登录 / 注册');
  await screen.findByAltText('登录验证码');
  expect(screen.queryByRole('button', { name: /设置/ })).toBeNull();
  expect(screen.queryByRole('link', { name: '线下说书' })).toBeNull();
  expect(screen.queryByRole('button', { name: '游客联机' })).toBeNull();
  click('返回大厅');
  expect(document.querySelector('.clock-dial')).toBe(clock);
  expect(screen.getByRole('tab', { selected: true }).textContent).toBe('联机对局');
  click(/联机对局/);
  click('创建房间');
  expect(screen.getByLabelText(/^昵称/)).toBe(document.activeElement);
  fill(/^房间名称/, '周末场');
  expect((screen.getByRole('button', { name: '创建房间' }) as HTMLButtonElement).disabled).toBe(true);
  expect(bodies('/guest')).toHaveLength(0);
  fill(/^昵称/, '小青'); click('创建房间');
  await waitFor(() => expect(bodies('/rooms')).toHaveLength(1));
  expect(bodies('/guest')).toEqual([{ displayName: '小青' }]);
  expect(readSessionProfile()?.guest).toBe(true);
});

it('登录取消后回到加入操作，昵称和房号保留，密钥不会写入历史记录或会话缓存', async () => {
  history.replaceState({}, '', '#join');
  const { bodies } = serve();
  render(<App />);
  await screen.findByLabelText(/^昵称/);
  fill(/^昵称/, '小青'); fill(/^房间 ID/, '123456'); fill(/^房间密钥/, 'secret42');
  click('登录账号');
  await screen.findByRole('button', { name: '返回上页' });
  expect(JSON.stringify(history.state)).not.toContain('secret42');
  expect(JSON.stringify(sessionStorage)).not.toContain('secret42');
  click('返回上页');
  await waitFor(() => expect(location.hash).toBe('#join'));
  expect(screen.getByLabelText(/^昵称/)).toHaveProperty('value', '小青');
  expect(screen.getByLabelText(/^房间 ID/)).toHaveProperty('value', '123456');
  expect(bodies('/guest')).toHaveLength(0);
});

it('联机游客能返回公共大厅，账号专属链接仍要求登录', async () => {
  history.replaceState({}, '', '#lobby');
  const { fetcher } = serve({ signedIn: guest });
  render(<App />);
  await screen.findByRole('button', { name: '游客，个人菜单' });
  expect(screen.getByRole('tab', { selected: true }).textContent).toBe('线下说书');
  act(() => { history.pushState({}, '', '#settings/ai'); window.dispatchEvent(new PopStateEvent('popstate')); });
  await screen.findByRole('button', { name: '登录钟楼' });
  expect(location.hash).toBe('#login');
  expect(screen.queryByRole('button', { name: '个人主页' })).toBeNull();
  expect(fetcher.mock.calls.some(([path]) => /friends|accounts|scripts|ai-presets/.test(path))).toBe(false);
  expect(readSessionProfile()?.guest).toBe(true);
});

it('有未结束的游客房间时先提示续局，保留当前身份', async () => {
  history.replaceState({}, '', '#lobby');
  const { fetcher } = serve({ signedIn: guest, activeRoom: room });
  render(<App />);
  await screen.findByRole('button', { name: '返回房间' });
  click('游客，个人菜单');
  click('登录 / 注册');
  await screen.findByRole('dialog', { name: '对局尚未结束' });
  click('留在大厅');
  expect(screen.getByRole('button', { name: '返回房间' })).toBeTruthy();
  expect(fetcher.mock.calls.some(([path]) => /auth\/(login|logout|captcha)/.test(path))).toBe(false);
  expect(readSessionProfile()?.guest).toBe(true);
});
