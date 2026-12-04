// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { render } from './renderWithToast';
import type { AdminAiPresetDto, InvitationCodeDto } from '@ticktale/protocol';
import { AiPresets } from '../../src/features/admin/AiPresets';
import { InvitationCodes } from '../../src/features/admin/InvitationCodes';

const preset: AdminAiPresetDto = {
  id: 'preset_one', name: '公共模型', baseUrl: 'https://api.example.com/v1', revision: 1,
  createdAt: 1000, updatedAt: 1000, disabledAt: null,
};
const invitation: InvitationCodeDto = {
  id: 'invitation_one', code: 'ABCDEFGHJK', kind: 'usage', maxUses: 3, usedCount: 0,
  expiresAt: null, revokedAt: null, createdAt: 1000, createdBy: 'admin',
};

function deferredResponse() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>(done => { resolve = done; });
  return { promise, resolve };
}

beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.open = false; } });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('keeps the preset list mounted while refreshing and locks stale row actions', async () => {
  const initial = deferredResponse();
  const refresh = deferredResponse();
  vi.stubGlobal('fetch', vi.fn().mockReturnValueOnce(initial.promise).mockReturnValueOnce(refresh.promise));
  render(<AiPresets />);
  expect(screen.getByText('正在读取 AI 预设…')).toBeTruthy();
  await act(async () => { initial.resolve(Response.json({ presets: [preset] })); });
  const row = screen.getByText('公共模型').closest('tr');
  const list = screen.getByRole('table', { name: 'AI 预设列表' });
  const button = screen.getByRole('button', { name: '刷新列表' });
  fireEvent.click(button);
  expect(screen.getByText('公共模型').closest('tr')).toBe(row);
  expect(screen.getByRole('table', { name: 'AI 预设列表' })).toBe(list);
  expect(screen.queryByText('正在读取 AI 预设…')).toBeNull();
  expect(button.getAttribute('aria-busy')).toBe('true');
  expect((button as HTMLButtonElement).disabled).toBe(true);
  for (const label of ['编辑配置', '禁用预设', '删除预设']) {
    expect((screen.getByRole('button', { name: label }) as HTMLButtonElement).disabled).toBe(true);
  }
  await act(async () => { refresh.resolve(Response.json({ presets: [{ ...preset, name: '更新后的模型' }] })); });
  expect(screen.getByText('更新后的模型').closest('tr')).toBe(row);
  expect(button.getAttribute('aria-busy')).toBe('false');
  expect((screen.getByRole('button', { name: '编辑配置' }) as HTMLButtonElement).disabled).toBe(false);
});

it('retains presets after a transient refresh failure until a successful retry', async () => {
  const refresh = deferredResponse();
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(Response.json({ presets: [preset] }))
    .mockReturnValueOnce(refresh.promise)
    .mockResolvedValueOnce(Response.json({ presets: [{ ...preset, name: '重试后的模型' }] })));
  render(<AiPresets />);
  const row = (await screen.findByText('公共模型')).closest('tr');
  fireEvent.click(screen.getByRole('button', { name: '刷新列表' }));
  await act(async () => { refresh.resolve(Response.json({}, { status: 503 })); });
  expect(screen.getByText('公共模型').closest('tr')).toBe(row);
  expect((screen.getByRole('button', { name: '删除预设' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '重新加载' }));
  expect(await screen.findByText('重试后的模型')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('keeps the old preset row locked until the refresh after enabling finishes', async () => {
  const refresh = deferredResponse();
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(Response.json({ presets: [{ ...preset, disabledAt: 2000 }] }))
    .mockResolvedValueOnce(Response.json({ preset }))
    .mockReturnValueOnce(refresh.promise));
  render(<AiPresets />);
  fireEvent.click(await screen.findByRole('button', { name: '启用预设' }));
  await screen.findByText(/已启用；/);
  await waitFor(() => expect(screen.getByRole('button', { name: '刷新列表' }).getAttribute('aria-busy')).toBe('true'));
  expect(screen.queryByText('正在读取 AI 预设…')).toBeNull();
  expect((screen.getByRole('button', { name: '启用预设' }) as HTMLButtonElement).disabled).toBe(true);
  await act(async () => { refresh.resolve(Response.json({ presets: [preset] })); });
  expect(screen.queryByRole('button', { name: '启用预设' })).toBeNull();
  expect((screen.getByRole('button', { name: '禁用预设' }) as HTMLButtonElement).disabled).toBe(false);
});

it('clears retained presets when a refresh reports lost administrator access', async () => {
  const refresh = deferredResponse();
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(Response.json({ presets: [preset] }))
    .mockReturnValueOnce(refresh.promise));
  render(<AiPresets />);
  await screen.findByText('公共模型');
  fireEvent.click(screen.getByRole('button', { name: '刷新列表' }));
  await act(async () => { refresh.resolve(Response.json({ error: { code: 'forbidden', message: 'denied' } }, { status: 403 })); });
  expect(screen.getByRole('alert').textContent).toContain('管理权限已失效');
  expect(screen.queryByText('公共模型')).toBeNull();
  expect(screen.queryByRole('table', { name: 'AI 预设列表' })).toBeNull();
});

it.each(['save', 'delete', 'enable'])('clears preset data when %s reports lost administrator access', async action => {
  vi.stubGlobal('fetch', vi.fn((_path: string, init?: RequestInit) => Promise.resolve(init?.method !== 'GET'
    ? Response.json({ error: { code: 'forbidden', message: 'denied' } }, { status: 403 })
    : Response.json({ presets: [{ ...preset, disabledAt: action === 'enable' ? 2000 : null }] }))));
  render(<AiPresets />);
  await screen.findByText('公共模型');
  if (action === 'save') {
    fireEvent.click(screen.getByRole('button', { name: '编辑配置' }));
    fireEvent.click(screen.getByRole('button', { name: '保存预设' }));
  } else if (action === 'delete') {
    fireEvent.click(screen.getByRole('button', { name: '删除预设' }));
    fireEvent.click(screen.getByRole('button', { name: '确认删除' }));
  } else {
    fireEvent.click(screen.getByRole('button', { name: '启用预设' }));
  }
  await screen.findByText('管理权限已失效，请重新登录管理员账号。');
  expect(screen.queryByText('公共模型')).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('keeps invitation rows and pagination mounted during a refresh without inserting a loading row', async () => {
  const initial = deferredResponse();
  const refresh = deferredResponse();
  vi.stubGlobal('fetch', vi.fn().mockReturnValueOnce(initial.promise).mockReturnValueOnce(refresh.promise));
  render(<InvitationCodes />);
  expect(screen.getByText('正在读取邀请码…')).toBeTruthy();
  await act(async () => { initial.resolve(Response.json({ invitations: [invitation], total: 21 })); });
  const row = screen.getByText(/ABCDEFGHJK/).closest('li');
  const pagination = screen.getByRole('navigation', { name: '邀请码记录分页' });
  const button = screen.getByRole('button', { name: '刷新列表' });
  fireEvent.click(button);
  expect(screen.getByText(/ABCDEFGHJK/).closest('li')).toBe(row);
  expect(screen.getByRole('navigation', { name: '邀请码记录分页' })).toBe(pagination);
  expect(screen.queryByText('正在读取邀请码…')).toBeNull();
  expect(button.getAttribute('aria-busy')).toBe('true');
  expect((button as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole('button', { name: '撤销邀请码' }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole('button', { name: '下一页' }) as HTMLButtonElement).disabled).toBe(true);
  await act(async () => { refresh.resolve(Response.json({ invitations: [{ ...invitation, usedCount: 1 }], total: 21 })); });
  expect(screen.getByText('已注册 1 / 3 人')).toBeTruthy();
  expect(button.getAttribute('aria-busy')).toBe('false');
});

it('retains invitations on transient refresh failure and restores actions after retry', async () => {
  const refresh = deferredResponse();
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(Response.json({ invitations: [invitation], total: 1 }))
    .mockReturnValueOnce(refresh.promise)
    .mockResolvedValueOnce(Response.json({ invitations: [{ ...invitation, usedCount: 1 }], total: 1 })));
  render(<InvitationCodes />);
  const row = (await screen.findByText(/ABCDEFGHJK/)).closest('li');
  fireEvent.click(screen.getByRole('button', { name: '刷新列表' }));
  await act(async () => { refresh.resolve(Response.json({}, { status: 503 })); });
  expect(screen.getByText(/ABCDEFGHJK/).closest('li')).toBe(row);
  expect((screen.getByRole('button', { name: '撤销邀请码' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '重新加载' }));
  await screen.findByText('已注册 1 / 3 人');
  expect((screen.getByRole('button', { name: '撤销邀请码' }) as HTMLButtonElement).disabled).toBe(false);
});

it('keeps a revoked invitation locked while its updated list is loading', async () => {
  const refresh = deferredResponse();
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(Response.json({ invitations: [invitation], total: 1 }))
    .mockResolvedValueOnce(Response.json({ invitation: { ...invitation, revokedAt: 2000 } }))
    .mockReturnValueOnce(refresh.promise));
  render(<InvitationCodes />);
  fireEvent.click(await screen.findByRole('button', { name: '撤销邀请码' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '确认撤销' }));
  await screen.findByText(/邀请码已撤销/);
  await waitFor(() => expect(screen.getByRole('button', { name: '刷新列表' }).getAttribute('aria-busy')).toBe('true'));
  expect(screen.queryByText('正在读取邀请码…')).toBeNull();
  expect((screen.getByRole('button', { name: '撤销邀请码' }) as HTMLButtonElement).disabled).toBe(true);
  await act(async () => { refresh.resolve(Response.json({ invitations: [{ ...invitation, revokedAt: 2000 }], total: 1 })); });
  expect(screen.getByText('已撤销')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '撤销邀请码' })).toBeNull();
});

it('hides invitations from the previous page while the next page loads', async () => {
  const nextPage = deferredResponse();
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(Response.json({ invitations: [invitation], total: 21 }))
    .mockReturnValueOnce(nextPage.promise));
  render(<InvitationCodes />);
  await screen.findByText(/ABCDEFGHJK/);
  fireEvent.click(screen.getByRole('button', { name: '下一页' }));
  expect(screen.queryByText(/ABCDEFGHJK/)).toBeNull();
  expect(screen.getByText('正在读取邀请码…')).toBeTruthy();
  await act(async () => { nextPage.resolve(Response.json({ invitations: [{ ...invitation, id: 'invitation_two', code: 'BCDEFGHJKM' }], total: 21 })); });
  expect(screen.getByText(/BCDEFGHJKM/)).toBeTruthy();
  expect(screen.queryByText(/ABCDEFGHJK/)).toBeNull();
});

it('ignores a late page response after creation returns to the first page', async () => {
  const nextPage = deferredResponse();
  const request = vi.fn((path: string, init?: RequestInit) => {
    if (init?.method === 'POST') return Promise.resolve(Response.json({ invitation: { ...invitation, code: 'CDEFGHJKMN' } }));
    if (path.includes('offset=20')) return nextPage.promise;
    return Promise.resolve(Response.json({ invitations: [invitation], total: 21 }));
  });
  vi.stubGlobal('fetch', request);
  render(<InvitationCodes />);
  await screen.findByText(/ABCDEFGHJK/);
  fireEvent.click(screen.getByRole('button', { name: '下一页' }));
  fireEvent.click(screen.getByRole('button', { name: '生成邀请码' }));
  await screen.findByLabelText('邀请链接');
  await waitFor(() => expect(screen.getByText(/ABCDEFGHJK/)).toBeTruthy());
  await act(async () => { nextPage.resolve(Response.json({ invitations: [{ ...invitation, id: 'invitation_two', code: 'BCDEFGHJKM' }], total: 21 })); });
  expect(screen.queryByText(/BCDEFGHJKM/)).toBeNull();
  expect(screen.getByText(/ABCDEFGHJK/)).toBeTruthy();
});

it('clears invitation records and a generated link after refresh loses administrator access', async () => {
  const refresh = deferredResponse();
  let reads = 0;
  vi.stubGlobal('fetch', vi.fn((_path: string, init?: RequestInit) => {
    if (init?.method === 'POST') return Promise.resolve(Response.json({ invitation }));
    return ++reads < 3 ? Promise.resolve(Response.json({ invitations: [invitation], total: 1 })) : refresh.promise;
  }));
  render(<InvitationCodes />);
  await screen.findByText(/ABCDEFGHJK/);
  fireEvent.click(screen.getByRole('button', { name: '生成邀请码' }));
  await screen.findByLabelText('邀请链接');
  await waitFor(() => expect((screen.getByRole('button', { name: '刷新列表' }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole('button', { name: '刷新列表' }));
  await act(async () => { refresh.resolve(Response.json({ error: { code: 'forbidden', message: 'denied' } }, { status: 403 })); });
  expect(screen.getByRole('alert').textContent).toContain('管理权限已失效');
  expect(screen.queryByText(/ABCDEFGHJK/)).toBeNull();
  expect(screen.queryByLabelText('邀请链接')).toBeNull();
});

it('clears invitation records and confirmation when revocation reports lost administrator access', async () => {
  vi.stubGlobal('fetch', vi.fn((_path: string, init?: RequestInit) => Promise.resolve(init?.method === 'POST'
    ? Response.json({ error: { code: 'forbidden', message: 'denied' } }, { status: 403 })
    : Response.json({ invitations: [invitation], total: 1 }))));
  render(<InvitationCodes />);
  fireEvent.click(await screen.findByRole('button', { name: '撤销邀请码' }));
  fireEvent.click(screen.getByRole('button', { name: '确认撤销' }));
  await screen.findByText('管理权限已失效，请重新登录管理员账号。');
  expect(screen.queryAllByText(/ABCDEFGHJK/)).toHaveLength(0);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('ignores an in-flight invitation refresh after creation reports lost administrator access', async () => {
  const refresh = deferredResponse();
  let reads = 0;
  vi.stubGlobal('fetch', vi.fn((_path: string, init?: RequestInit) => {
    if (init?.method === 'POST') return Promise.resolve(Response.json({ error: { code: 'forbidden', message: 'denied' } }, { status: 403 }));
    return ++reads === 1 ? Promise.resolve(Response.json({ invitations: [invitation], total: 1 })) : refresh.promise;
  }));
  render(<InvitationCodes />);
  await screen.findByText(/ABCDEFGHJK/);
  fireEvent.click(screen.getByRole('button', { name: '刷新列表' }));
  fireEvent.click(screen.getByRole('button', { name: '生成邀请码' }));
  await screen.findByText('管理权限已失效，请重新登录管理员账号。');
  expect(screen.queryByText(/ABCDEFGHJK/)).toBeNull();
  await act(async () => { refresh.resolve(Response.json({ invitations: [invitation], total: 1 })); });
  expect(screen.queryByText(/ABCDEFGHJK/)).toBeNull();
  expect(screen.getByRole('alert').textContent).toContain('管理权限已失效');
});

it.each(['success', 'failure'] as const)('ignores a late invitation creation %s after a concurrent list request revokes access', async outcome => {
  const refresh = deferredResponse();
  const creation = deferredResponse();
  const unexpectedReload = deferredResponse();
  let reads = 0;
  vi.stubGlobal('fetch', vi.fn((_path: string, init?: RequestInit) => {
    if (init?.method === 'POST') return creation.promise;
    reads++;
    return reads === 1 ? Promise.resolve(Response.json({ invitations: [invitation], total: 1 }))
      : reads === 2 ? refresh.promise : unexpectedReload.promise;
  }));
  render(<InvitationCodes />);
  await screen.findByText(/ABCDEFGHJK/);
  fireEvent.click(screen.getByRole('button', { name: '刷新列表' }));
  fireEvent.click(screen.getByRole('button', { name: '生成邀请码' }));
  await act(async () => { refresh.resolve(Response.json({ error: { code: 'forbidden', message: 'denied' } }, { status: 403 })); });
  expect(screen.getByRole('alert').textContent).toContain('管理权限已失效');
  await act(async () => { creation.resolve(outcome === 'success'
    ? Response.json({ invitation })
    : Response.json({}, { status: 503 })); });
  expect(screen.queryByLabelText('邀请链接')).toBeNull();
  expect(screen.queryByText(/ABCDEFGHJK/)).toBeNull();
  expect(screen.getAllByRole('alert')).toHaveLength(1);
  expect(screen.getByRole('alert').textContent).toContain('管理权限已失效');
  expect(reads).toBe(2);
  expect((screen.getByRole('button', { name: '生成邀请码' }) as HTMLButtonElement).disabled).toBe(false);
});

it('ignores a late preset creation after a concurrent list request revokes access', async () => {
  const refresh = deferredResponse();
  const creation = deferredResponse();
  const unexpectedReload = deferredResponse();
  let reads = 0;
  vi.stubGlobal('fetch', vi.fn((_path: string, init?: RequestInit) => {
    if (init?.method === 'POST') return creation.promise;
    reads++;
    return reads === 1 ? Promise.resolve(Response.json({ presets: [preset] }))
      : reads === 2 ? refresh.promise : unexpectedReload.promise;
  }));
  render(<AiPresets />);
  await screen.findByText('公共模型');
  fireEvent.click(screen.getByRole('button', { name: '刷新列表' }));
  fireEvent.click(screen.getByRole('button', { name: '新增预设' }));
  fireEvent.change(screen.getByLabelText(/^预设名称/), { target: { value: '迟到的模型' } });
  fireEvent.change(screen.getByLabelText(/^接口地址/), { target: { value: 'https://api.example.com/v1' } });
  fireEvent.click(screen.getByRole('button', { name: '保存预设' }));
  await act(async () => { refresh.resolve(Response.json({ error: { code: 'forbidden', message: 'denied' } }, { status: 403 })); });
  expect(screen.queryByRole('dialog')).toBeNull();
  await act(async () => { creation.resolve(Response.json({ preset: { ...preset, name: '迟到的模型' } })); });
  expect(screen.queryByText(/迟到的模型/)).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByRole('alert').textContent).toContain('管理权限已失效');
  expect(reads).toBe(2);
});

it('accepts an authorized invitation creation when an ordinary list retry starts during the write', async () => {
  const creation = deferredResponse();
  let reads = 0;
  vi.stubGlobal('fetch', vi.fn((_path: string, init?: RequestInit) => {
    if (init?.method === 'POST') return creation.promise;
    return Promise.resolve(++reads === 1 ? Response.json({}, { status: 503 })
      : Response.json({ invitations: [invitation], total: 1 }));
  }));
  render(<InvitationCodes />);
  await screen.findByRole('button', { name: '重新加载' });
  fireEvent.click(screen.getByRole('button', { name: '生成邀请码' }));
  fireEvent.click(screen.getByRole('button', { name: '重新加载' }));
  await screen.findByText(/ABCDEFGHJK/);
  await act(async () => { creation.resolve(Response.json({ invitation })); });
  expect(screen.getByLabelText('邀请链接')).toHaveProperty('value', expect.stringContaining('#register?code=ABCDEFGHJK'));
  expect(screen.queryByRole('alert')).toBeNull();
});
