// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { render } from './renderWithToast';
import { mockDialogMethods } from '../fixtures/dialog';
import type { AdmissionPluginStatus } from '@ticktale/protocol';
import { AdminPage } from '../../src/features/admin/AdminPage';
import { profile } from '../fixtures/snapshots';

const plugin: AdmissionPluginStatus = {
  id: 'invitation-code', title: '邀请码注册', version: '1.0.0',
  fields: [{ name: 'code', label: '邀请码', required: true, maxLength: 16 }],
  linkParam: { param: 'code', field: 'code' },
  enabled: true, updatedAt: null, updatedBy: null,
};
const openPlugin: AdmissionPluginStatus = {
  id: 'open', title: '公开注册', version: '2',
  fields: [],
  enabled: false, updatedAt: 2000, updatedBy: 'admin-1',
  updatedByProfile: { username: 'admin', displayName: '管理员' },
};

beforeEach(mockDialogMethods);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); sessionStorage.clear(); localStorage.clear(); });

function fetcher(handle: (path: string, init?: RequestInit) => Promise<Response>) {
  return vi.fn(async (path: string, init?: RequestInit) => {
    if (path.startsWith('/api/admin/accounts')) return Response.json({ accounts: [], total: 0 });
    if (path.startsWith('/api/admin/admission-plugins') || path === '/api/admin/captcha') return handle(path, init);
    throw new Error(`Unexpected request: ${path}`);
  });
}

async function open(request: ReturnType<typeof vi.fn>) {
  vi.stubGlobal('fetch', request);
  render(<AdminPage profile={{ ...profile, role: 'admin' }} onHome={() => {}} />);
  fireEvent.click(screen.getByRole('tab', { name: '注册准入' }));
  await waitFor(() => expect(request).toHaveBeenCalledWith('/api/admin/admission-plugins', expect.anything()));
}

const rowOf = (name: RegExp) => within(screen.getByRole('table', { name: '准入插件列表' })).getByRole('row', { name });

it('confirms disabling the login and registration captcha even when the registration whitelist is empty', async () => {
  let enabled = true;
  const request = fetcher(async (path, init) => {
    if (path === '/api/admin/captcha' && init?.method === 'PATCH') {
      enabled = JSON.parse(String(init.body)).enabled;
      return Response.json({ enabled });
    }
    return Response.json({ plugins: [], captchaEnabled: enabled });
  });
  await open(request);
  const toggle = await screen.findByRole('switch', { name: '图形验证码', checked: true });
  fireEvent.click(toggle);
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).getByText(/登录和注册/)).toBeTruthy();
  expect(request.mock.calls.some(([path]) => path === '/api/admin/captcha')).toBe(false);
  fireEvent.click(within(dialog).getByRole('button', { name: '确认关闭' }));
  await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('false'));
  await waitFor(() => expect(toggle).toHaveProperty('disabled', false));
  fireEvent.click(toggle);
  await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('true'));
  expect(screen.queryByRole('table')).toBeNull();
});

it('lists plugin identity, status, audit trail and read-only fields', async () => {
  await open(fetcher(async () => Response.json({ plugins: [plugin, openPlugin] })));
  const table = await screen.findByRole('table', { name: '准入插件列表' });
  const enabled = within(table).getByRole('row', { name: /邀请码注册/ });
  const disabled = within(table).getByRole('row', { name: /公开注册/ });
  expect(within(table).getByRole('columnheader', { name: '只读字段' })).toBeTruthy();
  expect(within(enabled).getByText('invitation-code')).toBeTruthy();
  expect(within(enabled).getByText('1.0.0')).toBeTruthy();
  expect(within(enabled).getByText('启用')).toBeTruthy();
  expect(within(enabled).getByText('未修改')).toBeTruthy();
  expect(within(enabled).getByText('邀请码（必填）')).toBeTruthy();
  expect(within(enabled).getByText('注册链接参数 code → 预填「邀请码」')).toBeTruthy();
  expect(within(enabled).getByRole('button', { name: '停用' })).toBeTruthy();
  expect(within(disabled).getByText('open')).toBeTruthy();
  expect(within(disabled).getByText('2')).toBeTruthy();
  expect(within(disabled).getByText('停用')).toBeTruthy();
  expect(within(disabled).getByText('无需填写凭据')).toBeTruthy();
  expect(within(disabled).getByText(/操作人 管理员（@admin）/)).toBeTruthy();
  expect(within(disabled).getByRole('button', { name: '启用' })).toBeTruthy();
});

it('opens a plugin management page inside the panel and returns to the plugin list', async () => {
  const request = vi.fn(async (path: string) => {
    if (path.startsWith('/api/admin/admission-plugins')) return Response.json({ plugins: [plugin, openPlugin] });
    if (path.startsWith('/api/admin/invitations')) return Response.json({ invitations: [], total: 0 });
    throw new Error(`Unexpected request: ${path}`);
  });
  await open(request);
  const table = await screen.findByRole('table', { name: '准入插件列表' });
  // 没登记管理页的插件不给入口。
  expect(within(within(table).getByRole('row', { name: /公开注册/ })).queryByRole('button', { name: '管理' })).toBeNull();
  fireEvent.click(within(within(table).getByRole('row', { name: /邀请码注册/ })).getByRole('button', { name: '管理' }));
  const heading = await screen.findByRole('heading', { name: '邀请码管理' });
  expect(document.querySelector('.admin-body.panel')?.contains(heading)).toBe(true);
  expect(screen.queryByRole('table', { name: '准入插件列表' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '返回注册准入' }));
  expect(await screen.findByRole('table', { name: '准入插件列表' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '邀请码管理' })).toBeNull();
});

it('confirms before disabling a plugin and refreshes the list', async () => {
  // 另一个插件仍启用，因此这次停用不会关闭注册，确认框只讲通用后果。
  const other: AdmissionPluginStatus = { ...openPlugin, enabled: true };
  let rows = [plugin, other];
  const request = fetcher(async (_path, init) => {
    if (init?.method === 'PATCH') {
      rows = [{ ...plugin, enabled: false, updatedAt: 3000, updatedBy: 'admin-1', updatedByProfile: { username: 'admin', displayName: '管理员' } }, other];
      return Response.json({ plugin: rows[0] });
    }
    return Response.json({ plugins: rows });
  });
  await open(request);
  await screen.findByRole('table', { name: '准入插件列表' });
  fireEvent.click(within(rowOf(/邀请码注册/)).getByRole('button', { name: '停用' }));
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).getByText(/该通道将立即从注册页消失；全部停用等于关闭注册/)).toBeTruthy();
  expect(within(dialog).queryByText(/最后一个启用中的准入插件/)).toBeNull();
  fireEvent.click(within(dialog).getByRole('button', { name: '确认停用' }));
  const toast = await screen.findByText('准入插件「邀请码注册」已停用，注册页不再提供该通道。');
  expect(toast.closest('.toast--success')).not.toBeNull();
  expect(request).toHaveBeenCalledWith('/api/admin/admission-plugins/invitation-code', expect.objectContaining({
    method: 'PATCH', body: JSON.stringify({ enabled: false }),
  }));
  expect(screen.queryByRole('dialog')).toBeNull();
  await waitFor(() => expect(request.mock.calls.filter(([path]) => path === '/api/admin/admission-plugins')).toHaveLength(2));
  await waitFor(() => expect(within(rowOf(/邀请码注册/)).getByRole('button', { name: '启用' })).toBeTruthy());
  expect(within(rowOf(/邀请码注册/)).getByText(/操作人 管理员（@admin）/)).toBeTruthy();
});

it('still confirms without blocking when the last enabled plugin is disabled', async () => {
  let rows = [plugin];
  const request = fetcher(async (_path, init) => {
    if (init?.method === 'PATCH') {
      rows = [{ ...plugin, enabled: false, updatedAt: 3000, updatedBy: 'admin-1', updatedByProfile: { username: 'admin', displayName: '管理员' } }];
      return Response.json({ plugin: rows[0] });
    }
    return Response.json({ plugins: rows });
  });
  await open(request);
  fireEvent.click(await screen.findByRole('button', { name: '停用' }));
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).getByText(/最后一个启用中的准入插件/)).toBeTruthy();
  const confirm = within(dialog).getByRole('button', { name: '确认停用' }) as HTMLButtonElement;
  expect(confirm.disabled).toBe(false);
  fireEvent.click(confirm);
  await screen.findByText('准入插件「邀请码注册」已停用，注册页不再提供该通道。');
  expect(request).toHaveBeenCalledWith('/api/admin/admission-plugins/invitation-code', expect.objectContaining({
    method: 'PATCH', body: JSON.stringify({ enabled: false }),
  }));
  expect(screen.queryByRole('dialog')).toBeNull();
  await waitFor(() => expect(within(rowOf(/邀请码注册/)).getByRole('button', { name: '启用' })).toBeTruthy());
});

it('confirms before enabling a plugin and warns that open registration is public', async () => {
  let rows = [openPlugin];
  const request = fetcher(async (_path, init) => {
    if (init?.method === 'PATCH') {
      rows = [{ ...openPlugin, enabled: true, updatedAt: 4000, updatedBy: 'admin-1' }];
      return Response.json({ plugin: rows[0] });
    }
    return Response.json({ plugins: rows });
  });
  await open(request);
  fireEvent.click(await screen.findByRole('button', { name: '启用' }));
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).getByText(/启用「公开注册」后，该通道将立即出现在注册页/)).toBeTruthy();
  expect(within(dialog).getByText(/等于向公网开放注册/)).toBeTruthy();
  // 确认之前不得发出写请求。
  expect(request.mock.calls.filter(([, init]) => init?.method === 'PATCH')).toHaveLength(0);
  fireEvent.click(within(dialog).getByRole('button', { name: '确认启用' }));
  expect(await screen.findByText('准入插件「公开注册」已启用，注册页立即提供该通道。')).toBeTruthy();
  expect(request).toHaveBeenCalledWith('/api/admin/admission-plugins/open', expect.objectContaining({
    method: 'PATCH', body: JSON.stringify({ enabled: true }),
  }));
  expect(screen.queryByRole('dialog')).toBeNull();
  await waitFor(() => expect(within(rowOf(/公开注册/)).getByRole('button', { name: '停用' })).toBeTruthy());
});

it('explains the enable impact without the public registration warning for other plugins', async () => {
  const request = fetcher(async () => Response.json({ plugins: [{ ...plugin, enabled: false }] }));
  await open(request);
  fireEvent.click(await screen.findByRole('button', { name: '启用' }));
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).getByText(/启用「邀请码注册」后，该通道将立即出现在注册页/)).toBeTruthy();
  expect(within(dialog).queryByText(/向公网开放注册/)).toBeNull();
  fireEvent.click(within(dialog).getByRole('button', { name: '取消' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(request.mock.calls.filter(([, init]) => init?.method === 'PATCH')).toHaveLength(0);
});

it('sends a single request when the confirmation is clicked repeatedly', async () => {
  let release!: (response: Response) => void;
  const request = fetcher(async (_path, init) => init?.method === 'PATCH'
    ? new Promise<Response>(resolve => { release = resolve; })
    : Response.json({ plugins: [plugin] }));
  await open(request);
  fireEvent.click(await screen.findByRole('button', { name: '停用' }));
  const confirm = within(screen.getByRole('dialog')).getByRole('button', { name: '确认停用' });
  // 同一次 act 内连点两次：第二次必须被 writing 重入保护挡住，而不是等 busy 禁用态生效。
  await act(async () => {
    confirm.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    confirm.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  expect(request.mock.calls.filter(([, init]) => init?.method === 'PATCH')).toHaveLength(1);
  await act(async () => { release(Response.json({ plugin: { ...plugin, enabled: false, updatedAt: 3000, updatedBy: 'admin-1', updatedByProfile: { username: 'admin', displayName: '管理员' } } })); });
  expect(await screen.findByText('准入插件「邀请码注册」已停用，注册页不再提供该通道。')).toBeTruthy();
  expect(request.mock.calls.filter(([, init]) => init?.method === 'PATCH')).toHaveLength(1);
});

it('keeps the toggled row in its new state when the follow-up refresh fails', async () => {
  let reads = 0;
  const request = fetcher(async (_path, init) => init?.method === 'PATCH'
    ? Response.json({ plugin: { ...plugin, enabled: false, updatedAt: 3000, updatedBy: 'admin-1', updatedByProfile: { username: 'admin', displayName: '管理员' } } })
    : ++reads === 1 ? Response.json({ plugins: [plugin] }) : Response.json({}, { status: 503 }));
  await open(request);
  fireEvent.click(await screen.findByRole('button', { name: '停用' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '确认停用' }));
  expect(await screen.findByText('准入插件「邀请码注册」已停用，注册页不再提供该通道。')).toBeTruthy();
  await screen.findByRole('button', { name: '重新加载' });
  expect(within(rowOf(/邀请码注册/)).getByRole('button', { name: '启用' })).toBeTruthy();
  expect(within(rowOf(/邀请码注册/)).getByText(/操作人 管理员（@admin）/)).toBeTruthy();
});

it('clears the list and closes the dialog when admin permission is revoked mid-toggle', async () => {
  const request = fetcher(async (_path, init) => init?.method === 'PATCH'
    ? Response.json({ error: { code: 'forbidden', message: 'forbidden' } }, { status: 403 })
    : Response.json({ plugins: [plugin] }));
  await open(request);
  fireEvent.click(await screen.findByRole('button', { name: '停用' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '确认停用' }));
  const message = await screen.findByText('管理权限已失效，请重新登录管理员账号。');
  expect(message.closest('[role="alert"]')).not.toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByRole('table', { name: '准入插件列表' })).toBeNull();
  expect(screen.queryByText('操作未完成，请重试。')).toBeNull();
});

it('explains that an empty whitelist keeps registration closed', async () => {
  await open(fetcher(async () => Response.json({ plugins: [] })));
  expect(await screen.findByText('未配置准入插件（TICKTALE_REGISTRATION_PLUGINS 为空），当前注册关闭')).toBeTruthy();
  expect(screen.queryByRole('table')).toBeNull();
});

it('shows a retry button when the plugin list fails', async () => {
  let fail = true;
  const request = fetcher(async () => (fail ? Response.json({}, { status: 503 }) : Response.json({ plugins: [plugin] })));
  await open(request);
  await screen.findByRole('button', { name: '重新加载' });
  fail = false;
  fireEvent.click(screen.getByRole('button', { name: '重新加载' }));
  expect(await screen.findByText('邀请码注册')).toBeTruthy();
});

it('keeps the confirmation open and reports a plugin that left the whitelist', async () => {
  const request = fetcher(async (_path, init) => init?.method === 'PATCH'
    ? Response.json({ error: { code: 'admission-plugin-not-found', message: 'not found' } }, { status: 400 })
    : Response.json({ plugins: [plugin] }));
  await open(request);
  fireEvent.click(await screen.findByRole('button', { name: '停用' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '确认停用' }));
  const toast = await screen.findByText('该插件已不在白名单内，请关闭弹窗并刷新列表。');
  expect(toast.closest('.toast--error')).not.toBeNull();
  expect(screen.getByRole('dialog')).toBeTruthy();
});
