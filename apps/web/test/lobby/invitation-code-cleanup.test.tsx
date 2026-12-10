// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { AccountLobby } from '../../src/app/shell/AccountLobby';
import { InvitationCodes } from '../../src/features/admin/InvitationCodes';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); sessionStorage.clear(); localStorage.clear(); history.replaceState({}, '', '/'); });

it('ignores obsolete token links without inspection or token registration', async () => {
  history.replaceState({}, '', '#register?invite=' + 'A'.repeat(43));
  const fetcher = vi.fn(async (path: string) => {
    if (path === '/api/auth/me') return Response.json({ error: { code: 'unauthenticated', message: '请登录' } }, { status: 401 });
    if (path === '/api/config') return Response.json({ admissionPlugins: [] });
    if (path === '/api/auth/captcha') return Response.json({ id: 'captcha', image: 'data:image/svg+xml;base64,PHN2Zy8+', expiresAt: Date.now() + 10000 });
    throw new Error('Unexpected request: ' + path);
  });
  vi.stubGlobal('fetch', fetcher);
  render(<AccountLobby onEnterRoom={() => {}} />);
  expect(await screen.findByText('注册暂未开放，请联系管理员。')).toBeTruthy();
  expect(screen.queryByLabelText('邀请码')).toBeNull();
  expect(fetcher.mock.calls.some(([path]) => path.includes('registration-invitations'))).toBe(false);
  expect((screen.getByRole('button', { name: '创建账号' }) as HTMLButtonElement).disabled).toBe(true);
});

it('keeps a code with usage audit fields revocable when its limits still allow registration', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ invitations: [{ id: 'audited', code: 'ABCDEFGHJK', kind: 'usage', maxUses: 3, usedCount: 1, expiresAt: null, createdBy: 'admin', createdAt: 1000, revokedAt: null, usedAt: 2000, usedBy: 'reader' }], total: 1 })));
  render(<InvitationCodes />);
  expect(await screen.findByRole('button', { name: '撤销邀请码' })).toBeTruthy();
  expect(screen.getByText('可使用')).toBeTruthy();
});
