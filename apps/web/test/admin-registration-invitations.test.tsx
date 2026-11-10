// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AdminPage } from '../src/features/admin/AdminPage';
import { RegistrationInvitations } from '../src/features/admin/RegistrationInvitations';
import { profile } from './fixtures/snapshots';

const creator = { username: 'keeper', displayName: '钟楼管理员' };
const invitation = { id: 'long-invitation-id', createdBy: 'long-creator-id', createdAt: 1000, code: 'ABCDEFGHJK', kind: 'usage', maxUses: 3, usedCount: 0, expiresAt: null, revokedAt: null, createdByProfile: creator };
const legacy = { ...invitation, id: 'long-legacy-id', code: null, maxUses: 1, expiresAt: Date.now() + 86400000, usedAt: null, usedBy: null, usedByProfile: null };
beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.open = false; } });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); sessionStorage.clear(); localStorage.clear(); });
async function open(fetcher: ReturnType<typeof vi.fn>) {
  vi.stubGlobal('fetch', fetcher);
  render(<AdminPage profile={{ ...profile, role: 'admin' }} onHome={() => {}} />);
  fireEvent.click(screen.getByRole('tab', { name: '邀请注册' }));
}
function fetcher(mutate?: (path: string, init: RequestInit) => Promise<Response>) {
  return vi.fn(async (path: string, init?: RequestInit) => {
    if (path.startsWith('/api/admin/accounts')) return Response.json({ accounts: [], total: 0 });
    if (init?.method === 'POST') return mutate ? mutate(path, init) : Response.json({ invitation });
    return Response.json({ invitations: [invitation], total: 21 });
  });
}
it('opens the three-kind management screen and paginates through its matching API', async () => {
  const request = fetcher(); await open(request);
  await screen.findByText(/钟楼管理员/);
  expect(screen.queryByText(/long-creator-id/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '下一页' }));
  await waitFor(() => expect(request).toHaveBeenCalledWith('/api/admin/invitations?offset=20&limit=20', expect.anything()));
});
it('confirms revocation and names the actual invitation code without showing account IDs', async () => {
  const request = fetcher(async () => Response.json({ invitation: { ...invitation, revokedAt: 2000 } })); await open(request);
  fireEvent.click(await screen.findByRole('button', { name: '撤销邀请码' }));
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).getByText(/ABCDEFGHJK/)).toBeTruthy();
  fireEvent.click(within(dialog).getByRole('button', { name: '确认撤销' }));
  await screen.findByText(/邀请码已撤销/);
  expect(request).toHaveBeenCalledWith('/api/admin/invitations/long-invitation-id/revoke', expect.objectContaining({ method: 'POST' }));
});
it('keeps failed revocation retryable inside its confirmation dialog', async () => {
  await open(fetcher(async () => Response.json({ error: { code: 'internal-error', message: 'failed' } }, { status: 500 })));
  fireEvent.click(await screen.findByRole('button', { name: '撤销邀请码' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '确认撤销' }));
  expect(await screen.findByText('未能撤销邀请码，请重试。')).toBeTruthy();
  expect(screen.getByRole('dialog')).toBeTruthy();
});
it('shows a retry button when the record list fails', async () => {
  await open(vi.fn(async path => path.startsWith('/api/admin/accounts') ? Response.json({ accounts: [], total: 0 }) : Response.json({}, { status: 503 })));
  expect(await screen.findByRole('button', { name: '重新加载' })).toBeTruthy();
});
it.each(['success', 'failure'] as const)('does not let a stale clipboard %s mark a newer link copied', async outcome => {
  let resolve!: () => void; let reject!: (error: Error) => void;
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn(() => new Promise<void>((done, fail) => { resolve = done; reject = fail; })) } });
  let sequence = 0;
  await open(fetcher(async () => Response.json({ invitation: { ...invitation, code: ++sequence === 1 ? 'ABCDEFGHJK' : 'BCDEFGHJKM' } })));
  fireEvent.click(screen.getByRole('button', { name: '生成邀请码' }));
  fireEvent.click(await screen.findByRole('button', { name: '复制链接' }));
  fireEvent.click(screen.getByRole('button', { name: '生成邀请码' }));
  await screen.findByText(/已生成：BCDEFGHJKM/);
  await act(async () => { if (outcome === 'success') resolve(); else reject(new Error('denied')); });
  expect(screen.queryByText('邀请链接已复制。')).toBeNull();
  expect(screen.queryByText(/无法自动复制/)).toBeNull();
});
it('includes migrated invitations in the unified list with names and no separate interface', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ invitations: [{ ...legacy, usedCount: 1, usedAt: 2000, usedBy: 'long-user-id', usedByProfile: { username: 'reader', displayName: '受邀旅人' } }, { ...legacy, id: 'missing', createdByProfile: null }], total: 2 })));
  render(<RegistrationInvitations />);
  await screen.findByText(/受邀旅人（@reader）/);
  expect(screen.getByText(/钟楼管理员（@keeper）/)).toBeTruthy();
  expect(screen.getByText(/账号已不可用/)).toBeTruthy();
  expect(screen.queryByText(/long-user-id|long-creator-id|long-legacy-id/)).toBeNull();
  expect(screen.queryByText(/旧版/)).toBeNull();
  expect(screen.queryByRole('button', { name: '撤销链接' })).toBeNull();
});
it('reports a legacy invitation used during revocation without falsely saying it was revoked', async () => {
  vi.stubGlobal('fetch', vi.fn(async (_path: string, init?: RequestInit) => init?.method === 'POST' ? Response.json({ invitation: { ...legacy, usedCount: 1, usedBy: 'user', usedAt: 2000 } }) : Response.json({ invitations: [legacy], total: 1 })));
  render(<RegistrationInvitations />);
  fireEvent.click(await screen.findByRole('button', { name: '撤销邀请码' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '确认撤销' }));
  expect(await screen.findByText(/邀请已被使用，无法通过撤销邀请/)).toBeTruthy();
  expect(screen.queryByText('邀请已撤销，该链接无法再用于注册。')).toBeNull();
});
