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
  await screen.findByRole('button', { name: '创建房间' });
  expect(fetcher.mock.calls.some(([path]) => /single-player|friends/.test(path))).toBe(false);
  expect(location.hash).toBe('#lobby');
});

it('keeps guest play separate from the offline assistant and account-only routes', async () => {
  history.replaceState({}, '', '#login');
  const { fetcher } = serve();
  render(<App />);
  await screen.findByAltText('登录验证码');
  expect(screen.getByRole('link', { name: '电子魔典' }).getAttribute('href')).toBe('/storyteller/');
  const clock = document.querySelector('.clock-dial');
  click('游客联机');
  expect(screen.getByRole('dialog', { name: '游客联机' })).toBeTruthy();
  expect(screen.getByLabelText(/^昵称/)).toBe(document.activeElement);
  click('关闭弹窗');
  expect(screen.queryByRole('dialog', { name: '游客联机' })).toBeNull();
  await screen.findByRole('button', { name: '登录钟楼' });
  expect(document.querySelector('.clock-dial')).toBe(clock);
  expect(fetcher.mock.calls.some(([path]) => path === '/api/auth/guest')).toBe(false);
  click('游客联机'); fill(/^昵称/, '小青'); click('以游客身份进入');
  await screen.findByRole('button', { name: '创建房间' });
  act(() => { history.pushState({}, '', '#settings/ai'); window.dispatchEvent(new PopStateEvent('popstate')); });
  await waitFor(() => expect(location.hash).toBe('#lobby'));
  expect(screen.queryByText(/AI 主持/)).toBeNull();
  click(/小青 · 游客，个人菜单/);
  expect(screen.queryByRole('button', { name: '个人主页' })).toBeNull();
  expect(fetcher.mock.calls.some(([path]) => /friends|accounts|scripts|ai-presets/.test(path))).toBe(false);
  click('退出游客'); click('确认');
  await screen.findByRole('button', { name: '登录钟楼' });
  expect(readSessionProfile()).toBeNull();
});
