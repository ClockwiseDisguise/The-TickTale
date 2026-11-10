// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RegistrationInvitations } from '../src/features/admin/RegistrationInvitations';

const creator = { username: 'keeper', displayName: '钟楼管理员' };
const row = { id: 'long-invitation-id', code: 'ABCDEFGHJK', kind: 'usage', maxUses: 3, usedCount: 1, expiresAt: null, createdBy: 'long-account-id', createdAt: 1000, revokedAt: null, createdByProfile: creator };
beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.open = false; } });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
function setup() {
  const requests: unknown[] = [];
  vi.stubGlobal('fetch', vi.fn(async (path: string, init?: RequestInit) => {
    if (path.startsWith('/api/admin/registration-invitations')) return Response.json({ invitations: [], total: 0 });
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body)); requests.push(body);
      return Response.json({ invitation: { ...row, ...body, maxUses: body.maxUses ?? null, expiresAt: body.expiresAt ?? null } });
    }
    return Response.json({ invitations: [row], total: 1 });
  }));
  render(<RegistrationInvitations />);
  return requests;
}
it.each(['限次数', '限时间', '永久'])('offers the %s invitation type', async kind => {
  setup();
  expect(await screen.findByRole('radio', { name: kind })).toBeTruthy();
});
it('creates a usage invitation with the requested registration limit and shows readable creator names', async () => {
  const requests = setup();
  await screen.findByText(/钟楼管理员/);
  expect(screen.queryByText(/long-account-id/)).toBeNull();
  fireEvent.change(screen.getByLabelText('可注册人数'), { target: { value: '6' } });
  fireEvent.click(screen.getByRole('button', { name: '生成邀请码' }));
  await waitFor(() => expect(requests).toEqual([{ kind: 'usage', maxUses: 6 }]));
  expect(await screen.findByLabelText('邀请链接')).toHaveProperty('value', expect.stringContaining('#register?code=ABCDEFGHJK'));
});
it('creates a timed invitation using a local date and excludes the usage limit', async () => {
  const requests = setup();
  fireEvent.click(await screen.findByRole('radio', { name: '限时间' }));
  const date = `${new Date().getFullYear() + 1}-06-20T18:30`;
  fireEvent.change(screen.getByLabelText('截止时间'), { target: { value: date } });
  fireEvent.click(screen.getByRole('button', { name: '生成邀请码' }));
  await waitFor(() => expect(requests).toEqual([{ kind: 'time', expiresAt: new Date(date).getTime() }]));
});
it('creates a permanent invitation without stale limits from other types', async () => {
  const requests = setup();
  fireEvent.change(screen.getByLabelText('可注册人数'), { target: { value: '9' } });
  fireEvent.click(screen.getByRole('radio', { name: '永久' }));
  expect(screen.queryByLabelText('可注册人数')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '生成邀请码' }));
  await waitFor(() => expect(requests).toEqual([{ kind: 'permanent' }]));
});
it('rejects zero registrations and a past expiry before creating an invitation', async () => {
  const requests = setup();
  fireEvent.change(screen.getByLabelText('可注册人数'), { target: { value: '0' } });
  fireEvent.click(screen.getByRole('button', { name: '生成邀请码' }));
  expect(await screen.findByText(/1.*10000/)).toBeTruthy();
  fireEvent.click(screen.getByRole('radio', { name: '限时间' }));
  fireEvent.change(screen.getByLabelText('截止时间'), { target: { value: '2020-01-01T10:00' } });
  fireEvent.click(screen.getByRole('button', { name: '生成邀请码' }));
  expect(await screen.findByText(/请选择未来/)).toBeTruthy();
  expect(requests).toEqual([]);
});
