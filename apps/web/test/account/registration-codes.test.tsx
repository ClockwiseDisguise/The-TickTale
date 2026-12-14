// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AccountLobby } from '../../src/app/shell/AccountLobby';
import { setUnauthorizedHandler } from '../../src/shared/network';
import { saveSession } from '../../src/shared/session';
import { profile } from '../fixtures/snapshots';

const expiresAt = Date.now() + 7 * 24 * 60 * 60 * 1000;
const captcha = { id: 'invite-captcha', image: 'data:image/svg+xml;base64,PHN2Zy8+', expiresAt };
afterEach(() => { cleanup(); vi.unstubAllGlobals(); setUnauthorizedHandler(null); sessionStorage.clear(); localStorage.clear(); history.replaceState({}, '', '/'); });

function renderInvitation(register?: (input: RequestInit) => Promise<Response>) {
  history.replaceState({}, '', '#register?code=ABCDEFGHJK');
  vi.stubGlobal('scrollTo', vi.fn());
  const fetcher = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/api/auth/me') return Response.json({ error: { code: 'unauthenticated', message: '请登录' } }, { status: 401 });
    if (path === '/api/config') return Response.json({ admissionPlugins: [{
      id: 'invitation-code', title: '邀请码',
      fields: [{ name: 'code', label: '邀请码', required: true, maxLength: 64 }],
      linkParam: { param: 'code', field: 'code' },
    }] });
    if (path === '/api/auth/captcha') return Response.json(captcha);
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

it('prefills a three-kind invitation code from a shared link while ordinary registration is closed', async () => {
  let submitted: Record<string, unknown> | undefined;
  const fetcher = renderInvitation(async init => { submitted = JSON.parse(String(init.body)); return Response.json({ ...profile, avatar: null }); });
  history.replaceState({}, '', '#register?code=ABCDEFGHJK');
  fireEvent(window, new HashChangeEvent('hashchange'));
  expect(await screen.findByLabelText('邀请码')).toHaveProperty('value', 'ABCDEFGHJK');
  await screen.findByAltText('登录验证码');
  fillRegistration();
  fireEvent.click(screen.getByRole('button', { name: '创建账号' }));
  await screen.findByRole('heading', { name: '欢迎回到钟楼' });
  expect(screen.getByLabelText('用户名')).toHaveProperty('value', 'traveler');
  expect(screen.getByLabelText('密码')).toHaveProperty('value', '');
  expect(screen.getByLabelText('验证码')).toHaveProperty('value', '');
  expect(fetcher.mock.calls.filter(([path]) => path === '/api/auth/captcha')).toHaveLength(2);
  expect(submitted?.admission).toEqual({ pluginId: 'invitation-code', credentials: { code: 'ABCDEFGHJK' } });
  expect(submitted).not.toHaveProperty('invitationToken');
});

it('keeps the code and field values after a captcha rejection', async () => {
  let submitted: Record<string, unknown> | undefined;
  renderInvitation(async init => { submitted = JSON.parse(String(init.body)); return Response.json({ error: { code: 'captcha-invalid', message: '验证码错误，请重试' } }, { status: 400 }); });
  await screen.findByLabelText('邀请码');
  await screen.findByAltText('登录验证码');
  fillRegistration();
  fireEvent.click(screen.getByRole('button', { name: '创建账号' }));
  await screen.findByText('验证码错误，请重试', { selector: '.inline-error' });
  await waitFor(() => expect((screen.getByLabelText('验证码') as HTMLInputElement).value).toBe(''));
  expect((screen.getByPlaceholderText('输入用户名') as HTMLInputElement).value).toBe('traveler');
  expect(submitted?.admission).toEqual({ pluginId: 'invitation-code', credentials: { code: 'ABCDEFGHJK' } });
  expect(location.hash).toBe('#register?code=ABCDEFGHJK');
});

it('keeps the invitation when a cached profile has an expired server session', async () => {
  saveSession(profile);
  setUnauthorizedHandler(() => { history.replaceState({}, '', '#login'); });
  renderInvitation();
  await screen.findByLabelText('邀请码');
  expect(location.hash).toBe('#register?code=ABCDEFGHJK');
});
