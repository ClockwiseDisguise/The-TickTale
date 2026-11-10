// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AccountLobby } from '../src/features/account/AccountLobby';
import { setUnauthorizedHandler } from '../src/shared/network';
import { saveSession } from '../src/shared/session';
import { profile } from './fixtures/snapshots';

const token = 'A'.repeat(43);
const expiresAt = Date.now() + 7 * 24 * 60 * 60 * 1000;
const captcha = { id: 'invite-captcha', image: 'data:image/svg+xml;base64,PHN2Zy8+', expiresAt };
afterEach(() => { cleanup(); vi.unstubAllGlobals(); setUnauthorizedHandler(null); sessionStorage.clear(); localStorage.clear(); history.replaceState({}, '', '/'); });

function renderInvitation(inspect: () => Promise<Response> = async () => Response.json({ expiresAt }), register?: (input: RequestInit) => Promise<Response>) {
  history.replaceState({}, '', `#register?invite=${token}`);
  vi.stubGlobal('scrollTo', vi.fn());
  const fetcher = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/api/auth/me') return Response.json({ error: { code: 'unauthenticated', message: '请登录' } }, { status: 401 });
    if (path === '/api/config') return Response.json({ registrationMode: 'disabled' });
    if (path === '/api/auth/captcha') return Response.json(captcha);
    if (path === '/api/auth/registration-invitations/inspect') return inspect();
    if (path === '/api/auth/register' && register) return register(init!);
    throw new Error(`Unexpected request: ${path}`);
  });
  vi.stubGlobal('fetch', fetcher);
  render(<AccountLobby onEnterRoom={() => {}} />);
  return fetcher;
}
function fillRegistration() {
  for (const [name, value] of [['输入用户名', 'traveler'], ['输入常用邮箱', 'traveler@qq.com'], ['希望大家如何称呼你', '旅人'], ['设置登录密码', 'A long password 123'], ['再次输入密码', 'A long password 123']]) {
    fireEvent.change(screen.getByPlaceholderText(name!), { target: { value } });
  }
  fireEvent.change(screen.getByLabelText('验证码'), { target: { value: 'ABCD' } });
}

it('keeps an invite through the anonymous session check and registers while public registration is closed', async () => {
  let submitted: Record<string, unknown> | undefined;
  const fetcher = renderInvitation(undefined, async init => { submitted = JSON.parse(String(init.body)); return Response.json({ ...profile, avatar: null }); });
  await screen.findByText(/邀请已验证/);
  expect(location.hash).toBe(`#register?invite=${token}`);
  expect(fetcher).toHaveBeenCalledWith('/api/auth/registration-invitations/inspect', expect.objectContaining({ method: 'POST', body: JSON.stringify({ token }) }));
  expect(screen.queryByText(/注册暂未开放/)).toBeNull();
  fillRegistration();
  fireEvent.click(screen.getByRole('button', { name: '创建账号' }));
  await screen.findByRole('heading', { name: '欢迎回到钟楼' });
  expect(submitted).toEqual({ username: 'traveler', email: 'traveler@qq.com', displayName: '旅人', password: 'A long password 123', captchaId: 'invite-captcha', captcha: 'ABCD', invitationToken: token });
  expect(location.hash).toBe('#login');
  expect(JSON.stringify({ ...sessionStorage, ...localStorage })).not.toContain(token);
});

it('prefills a three-kind invitation code from a shared link while ordinary registration is closed', async () => {
  let submitted: Record<string, unknown> | undefined;
  renderInvitation(undefined, async init => { submitted = JSON.parse(String(init.body)); return Response.json({ ...profile, avatar: null }); });
  history.replaceState({}, '', '#register?code=ABCDEFGHJK');
  fireEvent(window, new HashChangeEvent('hashchange'));
  expect(await screen.findByLabelText('邀请码')).toHaveProperty('value', 'ABCDEFGHJK');
  fillRegistration();
  fireEvent.click(screen.getByRole('button', { name: '创建账号' }));
  await screen.findByRole('heading', { name: '欢迎回到钟楼' });
  expect(submitted?.invitationCode).toBe('ABCDEFGHJK');
  expect(submitted).not.toHaveProperty('invitationToken');
});

it('blocks submission during inspection and retries transient failures without dropping the invite', async () => {
  let resolve!: (response: Response) => void;
  let calls = 0;
  renderInvitation(() => ++calls === 1 ? new Promise<Response>(done => { resolve = done; }) : Promise.resolve(Response.json({ expiresAt })));
  await screen.findByText('正在验证邀请链接…');
  expect(screen.queryByRole('button', { name: '创建账号' })).toBeNull();
  await waitFor(() => expect(resolve).toBeTypeOf('function'));
  resolve(Response.json({ error: { message: 'unavailable' } }, { status: 503 }));
  fireEvent.click(await screen.findByRole('button', { name: '重新验证' }));
  await screen.findByText(/邀请已验证/);
  expect(location.hash).toBe(`#register?invite=${token}`);
});

it('shows a terminal state for an unusable invite instead of ordinary registration', async () => {
  renderInvitation(async () => Response.json({ error: { code: 'registration-invitation-invalid', message: 'invalid' } }, { status: 400 }));
  await screen.findByText(/邀请链接无效、已使用、已撤销或已过期/);
  expect(screen.queryByRole('button', { name: '创建账号' })).toBeNull();
  expect(screen.queryByRole('button', { name: '重新验证' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '返回登录' }));
  expect(location.hash).toBe('#login');
});

it('rejects malformed invitation hashes locally', async () => {
  const fetcher = renderInvitation();
  history.replaceState({}, '', '#register?invite=broken');
  fireEvent(window, new HashChangeEvent('hashchange'));
  await screen.findByText(/邀请链接无效/);
  expect(fetcher.mock.calls.some(([path]) => path === '/api/auth/registration-invitations/inspect')).toBe(false);
});

it('keeps the token and field values after a captcha rejection', async () => {
  let submitted: Record<string, unknown> | undefined;
  renderInvitation(undefined, async init => { submitted = JSON.parse(String(init.body)); return Response.json({ error: { code: 'invalid-captcha', message: '验证码错误，请重试' } }, { status: 400 }); });
  await screen.findByText(/邀请已验证/);
  fillRegistration();
  fireEvent.click(screen.getByRole('button', { name: '创建账号' }));
  await screen.findByText('验证码错误，请重试', { selector: '.inline-error' });
  await waitFor(() => expect((screen.getByLabelText('验证码') as HTMLInputElement).value).toBe(''));
  expect((screen.getByPlaceholderText('输入用户名') as HTMLInputElement).value).toBe('traveler');
  expect(submitted?.invitationToken).toBe(token);
  expect(location.hash).toBe(`#register?invite=${token}`);
});

it('does not trigger global unauthorized handling from public inspection', async () => {
  const unauthorized = vi.fn(); setUnauthorizedHandler(unauthorized);
  renderInvitation(async () => Response.json({ error: { code: 'unauthenticated', message: 'retry' } }, { status: 401 }));
  await screen.findByRole('button', { name: '重新验证' });
  expect(unauthorized).not.toHaveBeenCalled();
});

it('keeps the invitation when a cached profile has an expired server session', async () => {
  saveSession(profile);
  setUnauthorizedHandler(() => { history.replaceState({}, '', '#login'); });
  renderInvitation();
  await screen.findByText(/邀请已验证/);
  expect(location.hash).toBe(`#register?invite=${token}`);
});

it('stops registration if the invitation is consumed after inspection', async () => {
  renderInvitation(undefined, async () => Response.json({ error: { code: 'registration-invitation-invalid', message: 'already used' } }, { status: 400 }));
  await screen.findByText(/邀请已验证/);
  fillRegistration();
  fireEvent.click(screen.getByRole('button', { name: '创建账号' }));
  await screen.findByText(/邀请链接无效、已使用、已撤销或已过期/);
  expect(screen.queryByRole('button', { name: '创建账号' })).toBeNull();
});
