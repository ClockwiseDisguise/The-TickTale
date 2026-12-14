// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { render } from './renderWithToast';
import type { AdmissionPluginStatus } from '@ticktale/protocol';
import { AdminPage } from '../../src/features/admin/AdminPage';
import { InvitationCodes } from '../../src/features/admin/InvitationCodes';
import { profile } from '../fixtures/snapshots';

const creator = { username: 'keeper', displayName: '钟楼管理员' };
const invitation = { id: 'long-invitation-id', createdBy: 'long-creator-id', createdAt: 1000, code: 'ABCDEFGHJK', kind: 'usage', maxUses: 3, usedCount: 0, expiresAt: null, revokedAt: null, createdByProfile: creator };
const audited = { ...invitation, id: 'long-audited-id', code: 'BCDEFGHJKM', maxUses: 1, expiresAt: Date.now() + 86400000, usedAt: null, usedBy: null, usedByProfile: null };
const plugin: AdmissionPluginStatus = {
  id: 'invitation-code', title: '邀请码注册', version: '1.0.0',
  fields: [{ name: 'code', label: '邀请码', required: true, maxLength: 16 }],
  linkParam: { param: 'code', field: 'code' },
  enabled: true, updatedAt: null, updatedBy: null,
};
beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.open = false; } });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); sessionStorage.clear(); localStorage.clear(); history.replaceState({}, '', '/'); });
// 邀请码管理没有独立标签页：进「注册准入」标签，再从插件行点「管理」在同一个面板内打开。
async function open(fetcher: ReturnType<typeof vi.fn>) {
  history.replaceState({}, '', '#admin/admission');
  vi.stubGlobal('fetch', fetcher);
  render(<AdminPage profile={{ ...profile, role: 'admin' }} onHome={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: '管理' }));
}
function fetcher(mutate?: (path: string, init: RequestInit) => Promise<Response>) {
  return vi.fn(async (path: string, init?: RequestInit) => {
    if (path.startsWith('/api/admin/admission-plugins')) return Response.json({ plugins: [plugin] });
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
it('shows revocation failure as a toast and keeps its confirmation retryable', async () => {
  await open(fetcher(async () => Response.json({ error: { code: 'internal-error', message: 'failed' } }, { status: 500 })));
  fireEvent.click(await screen.findByRole('button', { name: '撤销邀请码' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '确认撤销' }));
  expect((await screen.findByText('未能撤销邀请码，请重试。')).closest('.toast--error')).not.toBeNull();
  expect(screen.getByRole('dialog')).toBeTruthy();
  expect(screen.getByRole('dialog').querySelector('.form-error')).toBeNull();
});

it.each(['success', 'failure'] as const)('shows clipboard %s in a toast while retaining the generated link', async outcome => {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn(async () => { if (outcome === 'failure') throw new Error('denied'); }) } });
  await open(fetcher());
  fireEvent.click(screen.getByRole('button', { name: '生成邀请码' }));
  fireEvent.click(await screen.findByRole('button', { name: '复制链接' }));
  const message = outcome === 'success' ? '邀请链接已复制。' : '无法自动复制，已选中链接，请手动复制。';
  const toast = (await screen.findByText(message)).closest(outcome === 'success' ? '.toast--success' : '.toast--info');
  expect(toast).not.toBeNull();
  const link = screen.getByLabelText('邀请链接') as HTMLInputElement;
  expect(link.value).toContain('#register?code=ABCDEFGHJK');
  if (outcome === 'failure') {
    expect(document.activeElement).toBe(link);
    expect(link.selectionEnd).toBe(link.value.length);
  } else expect(screen.getByRole('button', { name: '已复制' })).toBeTruthy();
});

it('shows a changed invitation state as information after revocation', async () => {
  await open(fetcher(async () => Response.json({ invitation })));
  fireEvent.click(await screen.findByRole('button', { name: '撤销邀请码' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '确认撤销' }));
  expect((await screen.findByText('邀请已过期或状态已变化，请以最新记录为准。')).closest('.toast--info')).not.toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
});
it('shows a retry button when the record list fails', async () => {
  await open(vi.fn(async path => path.startsWith('/api/admin/admission-plugins') ? Response.json({ plugins: [plugin] }) : Response.json({}, { status: 503 })));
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
it('shows creator and user audit names for ordinary codes', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ invitations: [{ ...audited, usedCount: 1, usedAt: 2000, usedBy: 'long-user-id', usedByProfile: { username: 'reader', displayName: '受邀旅人' } }, { ...audited, id: 'missing', createdByProfile: null }], total: 2 })));
  render(<InvitationCodes />);
  await screen.findByText(/受邀旅人（@reader）/);
  expect(screen.getByText(/钟楼管理员（@keeper）/)).toBeTruthy();
  expect(screen.getByText(/账号已注销或不可用/)).toBeTruthy();
  expect(screen.queryByText(/long-user-id|long-creator-id|long-audited-id/)).toBeNull();
  expect(screen.queryByText(/旧版/)).toBeNull();
  expect(screen.queryByRole('button', { name: '撤销链接' })).toBeNull();
});
