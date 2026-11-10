// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AdminPage } from '../src/features/admin/AdminPage';
import { profile } from './fixtures/snapshots';

const invitation = { id: 'invite-1', createdBy: profile.id, createdAt: Date.now(), expiresAt: Date.now() + 7 * 86400000, usedAt: null, usedBy: null, revokedAt: null, status: 'active' };
const token = 'B'.repeat(43);
beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.open = false; } });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); sessionStorage.clear(); localStorage.clear(); history.replaceState({}, '', '/'); });

async function openInvitations(fetcher: ReturnType<typeof vi.fn>) {
  vi.stubGlobal('fetch', fetcher);
  render(<AdminPage profile={{ ...profile, role: 'admin' }} onHome={() => {}} />);
  fireEvent.click(screen.getByRole('tab', { name: '邀请注册' }));
}

it('lists invitation metadata with pagination and reveals the single-use link only after creation', async () => {
  let created = false;
  const fetcher = vi.fn(async (path: string, init?: RequestInit) => {
    if (path.startsWith('/api/admin/accounts')) return Response.json({ accounts: [], total: 0 });
    if (init?.method === 'POST') { created = true; return Response.json({ invitation, token }, { status: 201 }); }
    return Response.json({ invitations: [invitation], total: 25 });
  });
  await openInvitations(fetcher);
  await screen.findByText('可使用');
  expect(screen.queryByRole('textbox', { name: '邀请链接' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '下一页' }));
  await waitFor(() => expect(fetcher).toHaveBeenCalledWith('/api/admin/registration-invitations?offset=20&limit=20', expect.anything()));
  await screen.findByText('可使用');
  fireEvent.click(screen.getByRole('button', { name: '生成邀请链接' }));
  const link = await screen.findByRole('textbox', { name: '邀请链接' }) as HTMLInputElement;
  expect(created).toBe(true);
  expect(link.value).toBe(`${location.origin}/#register?invite=${token}`);
  expect(link.readOnly).toBe(true);
  expect(screen.getByText(/7 天内有效/)).toBeTruthy();
  expect(JSON.stringify({ ...sessionStorage, ...localStorage })).not.toContain(token);
});

it('keeps a selectable invitation link when clipboard access fails', async () => {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn(async () => { throw new Error('Denied'); }) } });
  await openInvitations(vi.fn(async (path: string, init?: RequestInit) => path.startsWith('/api/admin/accounts') ? Response.json({ accounts: [], total: 0 }) : init?.method === 'POST' ? Response.json({ invitation, token }) : Response.json({ invitations: [], total: 0 })));
  fireEvent.click(screen.getByRole('button', { name: '生成邀请链接' }));
  fireEvent.click(await screen.findByRole('button', { name: '复制链接' }));
  await screen.findByText(/无法自动复制/);
  const link = screen.getByRole('textbox', { name: '邀请链接' }) as HTMLInputElement;
  expect(link.selectionStart).toBe(0);
  expect(link.selectionEnd).toBe(link.value.length);
  expect(document.activeElement).toBe(link);
});

it('confirms revocation before sending it and refreshes the status', async () => {
  let revoked = false;
  const fetcher = vi.fn(async (path: string, init?: RequestInit) => {
    if (path.startsWith('/api/admin/accounts')) return Response.json({ accounts: [], total: 0 });
    if (init?.method === 'DELETE') { revoked = true; return Response.json({ invitation: { ...invitation, revokedAt: Date.now(), status: 'revoked' } }); }
    return Response.json({ invitations: [{ ...invitation, ...(revoked ? { revokedAt: Date.now(), status: 'revoked' } : {}) }], total: 1 });
  });
  await openInvitations(fetcher);
  fireEvent.click(await screen.findByRole('button', { name: '撤销邀请' }));
  expect(revoked).toBe(false);
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '确认撤销' }));
  await screen.findByText('已撤销');
  expect(fetcher).toHaveBeenCalledWith('/api/admin/registration-invitations/invite-1', expect.objectContaining({ method: 'DELETE' }));
  expect(screen.queryByRole('button', { name: '撤销邀请' })).toBeNull();
});

it('offers a retry after list failure and then shows the empty state', async () => {
  let attempts = 0;
  await openInvitations(vi.fn(async (path: string) => path.startsWith('/api/admin/accounts') ? Response.json({ accounts: [], total: 0 }) : ++attempts === 1 ? Response.json({ error: { message: 'Unavailable' } }, { status: 503 }) : Response.json({ invitations: [], total: 0 })));
  fireEvent.click(await screen.findByRole('button', { name: '重新加载' }));
  await screen.findByText('还没有注册邀请');
});

it('disables duplicate creation while pending and exposes a retryable creation failure', async () => {
  let resolve!: (response: Response) => void;
  let creates = 0;
  await openInvitations(vi.fn(async (path: string, init?: RequestInit) => {
    if (path.startsWith('/api/admin/accounts')) return Response.json({ accounts: [], total: 0 });
    if (init?.method === 'POST') { creates++; return new Promise<Response>(done => { resolve = done; }); }
    return Response.json({ invitations: [], total: 0 });
  }));
  await screen.findByText('还没有注册邀请');
  fireEvent.click(screen.getByRole('button', { name: '生成邀请链接' }));
  const pending = screen.getByRole('button', { name: '正在生成…' }) as HTMLButtonElement;
  expect(pending.disabled).toBe(true);
  fireEvent.click(pending);
  expect(creates).toBe(1);
  resolve(Response.json({ error: { message: 'Unavailable' } }, { status: 503 }));
  await screen.findByText('邀请链接未能生成，请重试。');
  expect((screen.getByRole('button', { name: '生成邀请链接' }) as HTMLButtonElement).disabled).toBe(false);
  expect(screen.queryByRole('textbox', { name: '邀请链接' })).toBeNull();
});

it('retains the confirmation after a failed revocation and shows historical statuses without actions', async () => {
  await openInvitations(vi.fn(async (path: string, init?: RequestInit) => {
    if (path.startsWith('/api/admin/accounts')) return Response.json({ accounts: [], total: 0 });
    if (init?.method === 'DELETE') return Response.json({ error: { message: 'Unavailable' } }, { status: 503 });
    return Response.json({ invitations: [invitation, { ...invitation, id: 'used', status: 'used', usedBy: 'traveler', usedAt: Date.now() }, { ...invitation, id: 'expired', status: 'expired' }], total: 3 });
  }));
  await screen.findByText('已使用');
  expect(screen.getByText('已过期')).toBeTruthy();
  expect(screen.getAllByRole('button', { name: '撤销邀请' })).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: '撤销邀请' }));
  fireEvent.click(screen.getByRole('button', { name: '确认撤销' }));
  await screen.findByText(/未能撤销邀请/);
  expect((within(screen.getByRole('dialog')).getByRole('button', { name: '确认撤销' }) as HTMLButtonElement).disabled).toBe(false);
});

it('copies the generated link on explicit request and drops it when leaving the tab', async () => {
  let clipboard = '';
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (value: string) => { clipboard = value; } } });
  await openInvitations(vi.fn(async (path: string, init?: RequestInit) => path.startsWith('/api/admin/accounts') ? Response.json({ accounts: [], total: 0 }) : init?.method === 'POST' ? Response.json({ invitation, token }) : Response.json({ invitations: [invitation], total: 1 })));
  fireEvent.click(screen.getByRole('button', { name: '生成邀请链接' }));
  await screen.findByRole('textbox', { name: '邀请链接' });
  expect(clipboard).toBe('');
  fireEvent.click(screen.getByRole('button', { name: '复制链接' }));
  await screen.findByText('邀请链接已复制。');
  expect(clipboard).toBe(`${location.origin}/#register?invite=${token}`);
  fireEvent.click(screen.getByRole('tab', { name: '账号管理' }));
  fireEvent.click(screen.getByRole('tab', { name: '邀请注册' }));
  await screen.findByText('可使用');
  expect(screen.queryByRole('textbox', { name: '邀请链接' })).toBeNull();
});

it.each([
  { status: 'used', label: '已使用', notice: '邀请已被使用，无法通过撤销邀请停用已创建的账号。' },
  { status: 'expired', label: '已过期', notice: '邀请已过期，该链接无法再用于注册。' },
])('reports the server status when an invitation becomes $status before revocation', async ({ status, label, notice }) => {
  let attempted = false;
  const terminal = { ...invitation, status, ...(status === 'used' ? { usedAt: Date.now(), usedBy: 'new-account' } : {}) };
  await openInvitations(vi.fn(async (path: string, init?: RequestInit) => {
    if (path.startsWith('/api/admin/accounts')) return Response.json({ accounts: [], total: 0 });
    if (init?.method === 'POST') return Response.json({ invitation, token });
    if (init?.method === 'DELETE') { attempted = true; return Response.json({ invitation: terminal }); }
    return Response.json({ invitations: [attempted ? terminal : invitation], total: 1 });
  }));
  fireEvent.click(screen.getByRole('button', { name: '生成邀请链接' }));
  await screen.findByRole('textbox', { name: '邀请链接' });
  fireEvent.click(await screen.findByRole('button', { name: '撤销邀请' }));
  fireEvent.click(screen.getByRole('button', { name: '确认撤销' }));
  await screen.findByText(notice);
  await screen.findByText(label);
  expect(screen.queryByText('邀请已撤销，该链接无法再用于注册。')).toBeNull();
  expect(screen.queryByRole('textbox', { name: '邀请链接' })).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByRole('button', { name: '撤销邀请' })).toBeNull();
});

it.each(['success', 'failure'] as const)('ignores an old clipboard %s after generating another invitation', async outcome => {
  let resolveCopy!: () => void;
  let rejectCopy!: (error: Error) => void;
  let copiedLink = '';
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (value: string) => {
    copiedLink = value;
    return new Promise<void>((resolve, reject) => { resolveCopy = resolve; rejectCopy = reject; });
  } } });
  let generation = 0;
  await openInvitations(vi.fn(async (path: string, init?: RequestInit) => {
    if (path.startsWith('/api/admin/accounts')) return Response.json({ accounts: [], total: 0 });
    if (init?.method === 'POST') return Response.json({ invitation, token: ++generation === 1 ? token : 'C'.repeat(43) });
    return Response.json({ invitations: [], total: 0 });
  }));
  fireEvent.click(screen.getByRole('button', { name: '生成邀请链接' }));
  await screen.findByRole('textbox', { name: '邀请链接' });
  fireEvent.click(screen.getByRole('button', { name: '复制链接' }));
  expect(copiedLink).toBe(`${location.origin}/#register?invite=${token}`);
  fireEvent.click(screen.getByRole('button', { name: '生成邀请链接' }));
  await waitFor(() => expect((screen.getByRole('textbox', { name: '邀请链接' }) as HTMLInputElement).value).toBe(`${location.origin}/#register?invite=${'C'.repeat(43)}`));
  await act(async () => { if (outcome === 'success') resolveCopy(); else rejectCopy(new Error('Clipboard denied')); });
  expect(screen.queryByText('邀请链接已复制。')).toBeNull();
  expect(screen.queryByText(/无法自动复制/)).toBeNull();
  expect(screen.getByRole('button', { name: '复制链接' })).toBeTruthy();
});
