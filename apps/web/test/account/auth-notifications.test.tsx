// @vitest-environment jsdom
import { StrictMode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { AuthForm } from '../../src/features/account/AuthForms';
import { setAuthNotice } from '../../src/shared/authNotice';
import { ToastViewport } from '../../src/shared/ui/ToastViewport';
import { clearToasts, notify } from '../../src/shared/ui/useToast';

const captcha = { id: 'challenge-1', image: 'data:image/svg+xml;base64,PHN2Zy8+', expiresAt: Date.now() + 60000 };
let loginFailure: Response | Error;
let captchaFailure: Error | undefined;
beforeEach(() => {
  loginFailure = new TypeError('网络断开');
  captchaFailure = undefined;
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    if (path === '/api/config') return Response.json({ admissionPlugins: [{ id: 'open', title: '公开注册', fields: [] }] });
    if (path === '/api/auth/captcha') {
      if (captchaFailure) throw captchaFailure;
      return Response.json(captcha);
    }
    if (path === '/api/auth/login') {
      if (loginFailure instanceof Error) throw loginFailure;
      return loginFailure;
    }
    throw new Error(path);
  }));
});
afterEach(() => { cleanup(); clearToasts(); sessionStorage.clear(); vi.unstubAllGlobals(); });
function open() {
  return render(<StrictMode>
    <main><AuthForm registration={false} onLogin={() => {}} onNavigate={() => {}} notify={notify} /></main>
    <ToastViewport />
  </StrictMode>);
}
async function submit() {
  await screen.findByAltText('登录验证码');
  for (const [label, value] of [['用户名', 'traveler'], ['密码', 'password123'], ['验证码', 'ABCD']]) {
    fireEvent.change(screen.getByLabelText(label!), { target: { value } });
  }
  fireEvent.click(screen.getByRole('button', { name: '登录钟楼' }));
}
it('announces a consumed session notice once outside the form even in StrictMode', async () => {
  setAuthNotice('登录已失效，请重新登录');
  open();
  expect(await screen.findByText('登录已失效，请重新登录')).toBeTruthy();
  expect(screen.getAllByText('登录已失效，请重新登录')).toHaveLength(1);
  expect(within(screen.getByRole('main')).queryByText('登录已失效，请重新登录')).toBeNull();
});
it('announces a network login failure outside the form and keeps user input', async () => {
  open();
  await submit();
  expect(await screen.findByText('网络断开')).toBeTruthy();
  expect(within(screen.getByRole('main')).queryByText('网络断开')).toBeNull();
  expect((screen.getByLabelText('用户名') as HTMLInputElement).value).toBe('traveler');
});
it.each([
  { code: 'invalid-credentials', message: '用户名或密码错误', status: 401 },
  { code: 'invalid-captcha', message: '验证码错误，请刷新', status: 400 },
])('retains $code inline once and refreshes the consumed captcha', async ({ code, message, status }) => {
  loginFailure = Response.json({ error: { code, message } }, { status });
  open();
  await screen.findByAltText('登录验证码');
  const challenges = vi.mocked(fetch).mock.calls.filter(([path]) => path === '/api/auth/captcha').length;
  await submit();
  expect(await within(screen.getByRole('main')).findByText(message)).toBeTruthy();
  expect(screen.getAllByText(message)).toHaveLength(1);
  await vi.waitFor(() => expect(vi.mocked(fetch).mock.calls.filter(([path]) => path === '/api/auth/captcha')).toHaveLength(challenges + 1));
  expect(screen.getByLabelText('验证码')).toHaveProperty('value', '');
});
it('announces a failed manual captcha refresh while retaining the current challenge', async () => {
  open();
  await screen.findByAltText('登录验证码');
  captchaFailure = new TypeError('验证码刷新失败');
  fireEvent.click(screen.getByRole('button', { name: '刷新验证码' }));
  expect(await screen.findByText('验证码刷新失败')).toBeTruthy();
  expect(within(screen.getByRole('main')).queryByText('验证码刷新失败')).toBeNull();
  expect(screen.getByAltText('登录验证码')).toBeTruthy();
});
it('keeps the initial captcha error in the form until a successful retry', async () => {
  captchaFailure = new TypeError('验证码加载失败');
  open();
  expect(await within(screen.getByRole('main')).findByText('验证码加载失败')).toBeTruthy();
  expect(screen.getAllByText('验证码加载失败')).toHaveLength(1);
  fireEvent.change(screen.getByLabelText('用户名'), { target: { value: 'traveler' } });
  expect(screen.getByRole('alert').textContent).toBe('验证码加载失败');
  captchaFailure = undefined;
  fireEvent.click(screen.getByRole('button', { name: '刷新验证码' }));
  await screen.findByAltText('登录验证码');
  expect(screen.queryByText('验证码加载失败')).toBeNull();
  expect(screen.getByLabelText('用户名')).toHaveProperty('value', 'traveler');
});
