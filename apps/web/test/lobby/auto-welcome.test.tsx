// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { SESSION_KEY } from '../../src/shared/session';
import { App } from '../../src/app/App';

const profile = { id: 'demo-player2', username: 'player2', email: 'player2@demo.invalid', displayName: '玩家2', avatar: null, createdAt: 1, recordsVisibility: 'public', role: 'user', tutorialSeen: false };

beforeEach(() => {
  sessionStorage.clear();
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('BroadcastChannel', undefined);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); sessionStorage.clear(); history.replaceState({}, '', '/'); });

it('requires three stars and the full guide before recording completion', async () => {
  const unseen = { ...profile };
  let marked = false;
  const fetcher = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/api/auth/me') return new Response(JSON.stringify(marked ? { ...unseen, tutorialSeen: true } : unseen));
    if (path === '/api/rooms/mine') return new Response(JSON.stringify({ activeRoom: null }));
    if (path === '/api/bubble-themes') return new Response(JSON.stringify({ themes: [] }));
    if (path === '/api/avatar-frames') return new Response(JSON.stringify({ frames: [] }));
    if (path === '/api/accounts/me/tutorial-seen') {
      expect(init?.method).toBe('POST');
      marked = true;
      return new Response(JSON.stringify({ ...unseen, tutorialSeen: true }));
    }
    throw new Error(`Unexpected endpoint ${path}`);
  });
  vi.stubGlobal('fetch', fetcher);
  sessionStorage.setItem(SESSION_KEY, JSON.stringify({ profile: unseen }));
  history.replaceState({}, '', '#lobby');

  render(<App />);
  await screen.findByRole('heading', { name: '欢迎来到钟楼。' }, { timeout: 5000 });
  expect(location.hash).toBe('#welcome');
  expect(screen.queryByRole('button', { name: /开始向导|跳过向导/ })).toBeNull();
  expect(document.querySelector('.app-header')).toBeNull();
  expect(screen.queryByRole('button', { name: '返回上一页' })).toBeNull();
  expect(screen.queryByRole('button', { name: '进入大厅' })).toBeNull();

  expect(marked).toBe(false);
  for (const name of ['死亡', '身份', '昼夜']) {
    fireEvent.click(screen.getByRole('button', { name }));
    fireEvent.click(screen.getByRole('button', { name: /返回钟楼|进入圆桌/ }));
  }
  await screen.findByRole('heading', { name: '圆桌与座位' }, { timeout: 5000 });
  for (let i = 0; i < 9; i += 1) fireEvent.click(screen.getByRole('button', { name: /下一步/ }));
  await screen.findByRole('heading', { name: '钟楼已为你留好座位' }, { timeout: 5000 });
  expect(marked).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: /经典大厅/ }));
  await screen.findByText('欢迎回来，玩家2', undefined, { timeout: 5000 });
  expect(screen.getByRole('banner')).toBeTruthy();
  expect(location.hash).toBe('#lobby');
  expect(marked).toBe(true);
  expect(JSON.parse(sessionStorage.getItem(SESSION_KEY)!).profile.tutorialSeen).toBe(true);
  cleanup();
  render(<App />);
  await screen.findByText('欢迎回来，玩家2', undefined, { timeout: 5000 });
  expect(location.hash).toBe('#lobby');
}, 15000);

it('enters the guide after the first login instead of the lobby', async () => {
  const unseen = { ...profile };
  let authenticated = false;
  let marked = false;
  const fetcher = vi.fn(async (path: string) => {
    if (path === '/api/config') return new Response(JSON.stringify({ admissionPlugins: [] }));
    if (path === '/api/auth/captcha') return new Response(JSON.stringify({ id: 'captcha', image: 'data:image/svg+xml;base64,PHN2Zy8+', expiresAt: Date.now() + 60000 }));
    if (path === '/api/auth/login') { authenticated = true; return new Response(JSON.stringify({ profile: unseen, expiresAt: Date.now() + 60000 })); }
    if (path === '/api/auth/me') return authenticated ? new Response(JSON.stringify(marked ? { ...unseen, tutorialSeen: true } : unseen)) : new Response(JSON.stringify({ error: { code: 'unauthenticated', message: '请登录' } }), { status: 401 });
    if (path === '/api/rooms/mine') return new Response(JSON.stringify({ activeRoom: null }));
    if (path === '/api/accounts/me/tutorial-seen') { marked = true; return new Response(JSON.stringify({ ...unseen, tutorialSeen: true })); }
    throw new Error(`Unexpected endpoint ${path}`);
  });
  vi.stubGlobal('fetch', fetcher);
  history.replaceState({}, '', '#login');

  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: '账号登录' }, { timeout: 5000 }));
  await screen.findByAltText('登录验证码');
  fireEvent.change(screen.getByLabelText(/^用户名/), { target: { value: 'player2' } });
  fireEvent.change(screen.getByLabelText(/^密码/), { target: { value: 'explicit password' } });
  fireEvent.change(screen.getByLabelText('验证码'), { target: { value: 'ABCD' } });
  fireEvent.click(screen.getByRole('button', { name: '登录钟楼' }));

  await screen.findByRole('heading', { name: '欢迎来到钟楼。' }, { timeout: 5000 });
  expect(location.hash).toBe('#welcome');
  expect(marked).toBe(false);
}, 10000);
