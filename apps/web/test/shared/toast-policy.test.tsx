// @vitest-environment jsdom
import { useState, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AuthForm } from '../../src/features/account/AuthForms';
import { SettingsPage } from '../../src/features/account/SettingsPage';
import { RoomForm } from '../../src/features/lobby/LobbyPages';
import { useToast, type Notify } from '../../src/shared/ui/useToast';
import { clearToasts } from '../../src/shared/ui/useToast';
import { ToastViewport } from '../../src/shared/ui/ToastViewport';
import { profile } from '../fixtures/snapshots';

afterEach(() => { cleanup(); clearToasts(); vi.unstubAllGlobals(); });

function WithToast({ children }: { children: (notify: Notify) => ReactNode }) {
  const { notify } = useToast();
  return <>{children(notify)}<ToastViewport /></>;
}

it('shows an authentication failure once beside the form and refreshes the captcha', async () => {
  let challenge = 0;
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    if (path === '/api/config') return Response.json({ registrationMode: 'disabled' });
    if (path === '/api/auth/captcha') return Response.json({ id: `captcha-${++challenge}`, image: 'data:image/svg+xml;base64,PHN2Zy8+', expiresAt: Date.now() + 60000 });
    return Response.json({ error: { code: 'invalid-captcha', message: '验证码错误，请刷新' } }, { status: 400 });
  }));
  render(<WithToast>{notify => <AuthForm registration={false} onLogin={() => {}} onNavigate={() => {}} notify={notify} />}</WithToast>);
  await screen.findByRole('img', { name: '登录验证码' });
  fireEvent.change(screen.getByLabelText('用户名'), { target: { value: 'traveler' } });
  fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'long password' } });
  fireEvent.change(screen.getByLabelText('验证码'), { target: { value: 'ABCD' } });
  fireEvent.click(screen.getByRole('button', { name: '登录钟楼' }));
  expect((await screen.findByRole('alert')).textContent).toBe('验证码错误，请刷新');
  await waitFor(() => expect(challenge).toBe(2));
  expect(screen.getAllByText('验证码错误，请刷新')).toHaveLength(1);
  expect(screen.queryByRole('status')).toBeNull();
});

it('keeps a room entry failure in place without repeating it in a toast', async () => {
  vi.stubGlobal('fetch', vi.fn(async (path: string) => path === '/api/auth/me'
    ? Response.json({ ...profile, avatar: null })
    : Response.json({ error: { code: 'room-key-invalid', message: '房间密钥不正确' } }, { status: 403 })));
  render(<WithToast>{notify => <RoomForm creating={false} profile={profile} onNavigate={() => {}} onEnterRoom={() => {}} onResume={() => {}} notify={notify} />}</WithToast>);
  fireEvent.change(screen.getByPlaceholderText('输入 6 位房间 ID'), { target: { value: '654321' } });
  fireEvent.change(screen.getByPlaceholderText('输入房间密钥'), { target: { value: 'secret42' } });
  fireEvent.click(screen.getByRole('button', { name: '加入房间' }));
  expect((await screen.findByRole('alert')).textContent).toBe('房间密钥不正确');
  expect(screen.getAllByText('房间密钥不正确')).toHaveLength(1);
  expect(screen.queryByRole('status')).toBeNull();
});

function PrivacySettings() {
  const [current, setCurrent] = useState(profile);
  return <WithToast>{notify => <SettingsPage profile={current} transport={{ updateProfile: async (_profile, patch) => ({ ...current, recordsVisibility: patch.recordsVisibility ?? current.recordsVisibility }) }} onUpdate={setCurrent} onHome={() => {}} notify={notify} />}</WithToast>;
}

function stubSettings() {
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    if (path === '/api/avatar-frames') return Response.json({ frames: [] });
    if (path === '/api/bubble-themes') return Response.json({ themes: [] });
    return Response.json({ entries: [], presets: [], updatedAt: null });
  }));
}

it('confirms privacy changes through the selected option without an extra success toast', async () => {
  stubSettings();
  render(<PrivacySettings />);
  fireEvent.click(screen.getByRole('tab', { name: '隐私' }));
  fireEvent.click(screen.getByRole('radio', { name: '仅好友' }));
  await waitFor(() => expect(screen.getByRole('radio', { name: '仅好友' }).getAttribute('aria-checked')).toBe('true'));
  expect(screen.getByText('只有你的好友能查看你的胜率统计。')).toBeTruthy();
  expect(screen.queryByText('胜率统计仅好友可见')).toBeNull();
});

it('marks the unavailable password action in place instead of triggering a development notice', () => {
  stubSettings();
  render(<PrivacySettings />);
  fireEvent.click(screen.getByRole('tab', { name: '账号' }));
  expect((screen.getByRole('button', { name: /修改密码/ }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText('修改密码（暂未开放）')).toBeTruthy();
});
