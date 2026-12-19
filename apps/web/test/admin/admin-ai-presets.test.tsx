// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { render } from './renderWithToast';
import type { AdminAiPresetDto } from '@ticktale/protocol';
import { AdminPage } from '../../src/features/admin/AdminPage';
import { clearToasts } from '../../src/shared/ui/useToast';
import { profile } from '../fixtures/snapshots';

const preset: AdminAiPresetDto = {
  id: 'preset_one', name: '公共模型', baseUrl: 'https://api.example.com/v1', revision: 1,
  createdAt: 1000, updatedAt: 1000, disabledAt: null,
};

beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.open = false; } });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function open(fetcher: ReturnType<typeof vi.fn>) {
  vi.stubGlobal('fetch', fetcher);
  render(<AdminPage profile={{ ...profile, role: 'admin' }} onHome={() => {}} />);
  fireEvent.click(screen.getByRole('tab', { name: 'AI 预设' }));
  await waitFor(() => expect(fetcher).toHaveBeenCalledWith('/api/admin/ai-presets', expect.anything()));
}

function fetcher(handlePresets: (path: string, init?: RequestInit) => Promise<Response>) {
  return vi.fn(async (path: string, init?: RequestInit) => {
    if (path.startsWith('/api/admin/accounts')) return Response.json({ accounts: [], total: 0 });
    if (path.startsWith('/api/admin/ai-presets')) return handlePresets(path, init);
    throw new Error(`Unexpected request: ${path}`);
  });
}

function fillForm(name: string, baseUrl: string) {
  fireEvent.change(screen.getByLabelText(/^预设名称/), { target: { value: name } });
  fireEvent.change(screen.getByLabelText(/^接口地址/), { target: { value: baseUrl } });
}

it('lists preset addresses and statuses without loading rooms', async () => {
  const request = fetcher(async () => Response.json({ presets: [
    preset,
    { ...preset, id: 'preset_disabled', name: '停用服务', disabledAt: 2000 },
  ] }));
  await open(request);
  expect(await screen.findByText('公共模型')).toBeTruthy();
  const table = screen.getByRole('table', { name: 'AI 预设列表' });
  const available = within(table).getByRole('row', { name: /公共模型/ });
  const disabled = within(table).getByRole('row', { name: /停用服务/ });
  expect(within(table).getByRole('columnheader', { name: '接口地址' })).toBeTruthy();
  expect(within(available).getByRole('button', { name: '禁用预设' })).toBeTruthy();
  expect(within(disabled).getByRole('button', { name: '启用预设' })).toBeTruthy();
  expect(screen.getAllByText('https://api.example.com/v1')).toHaveLength(2);
  expect(screen.getByText('可用')).toBeTruthy();
  expect(screen.getByText('已禁用')).toBeTruthy();
  expect(request.mock.calls.some(([path]) => String(path).startsWith('/api/admin/rooms'))).toBe(false);
});

it('creates a preset with trimmed name and baseUrl then refreshes the list', async () => {
  let rows: typeof preset[] = [];
  const created = { ...preset, name: '新建服务', baseUrl: 'https://api.example.com/v1' };
  const request = fetcher(async (_path, init) => {
    if (init?.method === 'POST') {
      rows = [created];
      return Response.json({ preset: created }, { status: 201 });
    }
    return Response.json({ presets: rows });
  });
  await open(request);
  fireEvent.click(await screen.findByRole('button', { name: '新增预设' }));
  expect(await screen.findByText('还没有 AI 预设')).toBeTruthy();
  fillForm('  新建服务  ', '  https://api.example.com/v1/  ');
  fireEvent.click(screen.getByRole('button', { name: '保存预设' }));
  await screen.findByText('https://api.example.com/v1');
  expect(request).toHaveBeenCalledWith('/api/admin/ai-presets', expect.objectContaining({
    method: 'POST', body: JSON.stringify({ name: '新建服务', baseUrl: 'https://api.example.com/v1/', docsUrl: null, capabilities: { thinking: false, reasoningEfforts: [] } }),
  }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByText(/已创建/).closest('.toast--success')).not.toBeNull();
  expect(screen.getByText('AI 预设「新建服务」已创建。').closest('.admin-body')).toBeNull();
});

it('edits preset connection settings and warns about saved credential invalidation', async () => {
  let rows = [preset];
  const updated = { ...preset, name: '内网模型', baseUrl: 'http://127.0.0.1:11434/v1', revision: 2, updatedAt: 2000 };
  const request = fetcher(async (_path, init) => {
    if (init?.method === 'PATCH') {
      rows = [updated];
      return Response.json({ preset: updated });
    }
    return Response.json({ presets: rows });
  });
  await open(request);
  fireEvent.click(await screen.findByRole('button', { name: '编辑配置' }));
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).getByText(/已保存密钥将失效/)).toBeTruthy();
  expect((within(dialog).getByLabelText(/^预设名称/) as HTMLInputElement).value).toBe('公共模型');
  fillForm('内网模型', 'http://127.0.0.1:11434/v1');
  fireEvent.click(within(dialog).getByRole('button', { name: '保存预设' }));
  await screen.findByText('http://127.0.0.1:11434/v1');
  expect(request).toHaveBeenCalledWith('/api/admin/ai-presets/preset_one', expect.objectContaining({
    method: 'PATCH', body: JSON.stringify({ name: '内网模型', baseUrl: 'http://127.0.0.1:11434/v1', docsUrl: null, capabilities: { thinking: false, reasoningEfforts: [] } }),
  }));
  expect(screen.getByText('v2')).toBeTruthy();
});

it('starts new presets without declared generation capabilities', async () => {
  await open(fetcher(async () => Response.json({ presets: [] })));
  fireEvent.click(await screen.findByRole('button', { name: '新增预设' }));
  expect((screen.getByRole('checkbox', { name: '支持思考模式' }) as HTMLInputElement).checked).toBe(false);
  for (const name of ['低', '高', '最大']) {
    expect((screen.getByRole('checkbox', { name }) as HTMLInputElement).checked).toBe(false);
  }
  expect((screen.getByLabelText(/^模型最大输出上限/) as HTMLInputElement).value).toBe('');
});

it('creates a preset with declared thinking, effort levels, and maximum output', async () => {
  const request = fetcher(async (_path, init) => init?.method === 'POST'
    ? Response.json({ preset }, { status: 201 })
    : Response.json({ presets: [] }));
  await open(request);
  fireEvent.click(await screen.findByRole('button', { name: '新增预设' }));
  fillForm('自定义服务', 'https://gateway.example.net/chat/completions');
  fireEvent.click(screen.getByRole('checkbox', { name: '支持思考模式' }));
  fireEvent.click(screen.getByRole('checkbox', { name: '低' }));
  fireEvent.click(screen.getByRole('checkbox', { name: '最大' }));
  fireEvent.change(screen.getByLabelText(/^模型最大输出上限/), { target: { value: ' 32768 ' } });
  fireEvent.click(screen.getByRole('button', { name: '保存预设' }));
  await screen.findByText(/已创建/);
  const write = request.mock.calls.find(([, init]) => init?.method === 'POST');
  expect(JSON.parse(String(write?.[1]?.body))).toEqual({
    name: '自定义服务', baseUrl: 'https://gateway.example.net/chat/completions', docsUrl: null,
    capabilities: { thinking: true, reasoningEfforts: ['low', 'max'], maxOutputTokens: 32768 },
  });
});

it('allows reasoning effort declarations independently from thinking mode support', async () => {
  const request = fetcher(async (_path, init) => init?.method === 'POST'
    ? Response.json({ preset }, { status: 201 })
    : Response.json({ presets: [] }));
  await open(request);
  fireEvent.click(await screen.findByRole('button', { name: '新增预设' }));
  fillForm('强度服务', 'https://gateway.example.net/chat/completions');
  fireEvent.click(screen.getByRole('checkbox', { name: '高' }));
  fireEvent.click(screen.getByRole('button', { name: '保存预设' }));
  await screen.findByText(/已创建/);
  const write = request.mock.calls.find(([, init]) => init?.method === 'POST');
  expect(JSON.parse(String(write?.[1]?.body)).capabilities).toEqual({ thinking: false, reasoningEfforts: ['high'] });
});

it('shows the current declared capabilities in the preset list', async () => {
  await open(fetcher(async () => Response.json({ presets: [{
    ...preset, capabilities: { thinking: false, reasoningEfforts: ['low', 'high'], maxOutputTokens: 8192 },
  }] })));
  expect(await screen.findByText('思考模式：不支持 · 思考强度：低、高 · 最大输出：8192 Token')).toBeTruthy();
});

it('restores declared capabilities and explicitly clears them without changing the address', async () => {
  const declared = { ...preset, capabilities: { thinking: true, reasoningEfforts: ['high'], maxOutputTokens: 8192 } };
  const request = fetcher(async (_path, init) => init?.method === 'PATCH'
    ? Response.json({ preset })
    : Response.json({ presets: [declared] }));
  await open(request);
  fireEvent.click(await screen.findByRole('button', { name: '编辑配置' }));
  const thinking = screen.getByRole('checkbox', { name: '支持思考模式' }) as HTMLInputElement;
  const high = screen.getByRole('checkbox', { name: '高' }) as HTMLInputElement;
  expect(thinking.checked).toBe(true);
  expect(high.checked).toBe(true);
  expect((screen.getByRole('checkbox', { name: '低' }) as HTMLInputElement).checked).toBe(false);
  expect((screen.getByLabelText(/^模型最大输出上限/) as HTMLInputElement).value).toBe('8192');
  fireEvent.click(thinking);
  fireEvent.click(high);
  fireEvent.change(screen.getByLabelText(/^模型最大输出上限/), { target: { value: '  ' } });
  fireEvent.click(screen.getByRole('button', { name: '保存预设' }));
  await screen.findByText(/已更新/);
  const write = request.mock.calls.find(([, init]) => init?.method === 'PATCH');
  expect(JSON.parse(String(write?.[1]?.body))).toEqual({
    name: '公共模型', baseUrl: 'https://api.example.com/v1', docsUrl: null, capabilities: { thinking: false, reasoningEfforts: [] },
  });
});

it('edits and clears the API docs URL without bumping the address revision on its own', async () => {
  const declared = { ...preset, docsUrl: 'https://docs.example.com/models' };
  const request = fetcher(async (_path, init) => init?.method === 'PATCH'
    ? Response.json({ preset: declared })
    : Response.json({ presets: [declared] }));
  await open(request);
  fireEvent.click(await screen.findByRole('button', { name: '编辑配置' }));
  const input = screen.getByLabelText(/^API 文档地址/) as HTMLInputElement;
  expect(input.value).toBe('https://docs.example.com/models');
  fireEvent.change(input, { target: { value: '  https://docs.example.com/models?lang=zh#chat  ' } });
  fireEvent.click(screen.getByRole('button', { name: '保存预设' }));
  await screen.findByText(/已更新/);
  const saved = request.mock.calls.find(([, init]) => init?.method === 'PATCH');
  expect(JSON.parse(String(saved?.[1]?.body))).toMatchObject({
    docsUrl: 'https://docs.example.com/models?lang=zh#chat',
  });

  fireEvent.click(screen.getByRole('button', { name: '编辑配置' }));
  fireEvent.change(screen.getByLabelText(/^API 文档地址/), { target: { value: '  ' } });
  fireEvent.click(screen.getByRole('button', { name: '保存预设' }));
  await waitFor(() => expect(request.mock.calls.filter(([, init]) => init?.method === 'PATCH')).toHaveLength(2));
  const cleared = request.mock.calls.filter(([, init]) => init?.method === 'PATCH')[1];
  expect(JSON.parse(String(cleared?.[1]?.body))).toMatchObject({ docsUrl: null });
});

it.each([
  ['not-a-url', '请输入有效的 HTTP 或 HTTPS 地址'],
  ['ftp://example.com/docs', '仅支持 HTTP 或 HTTPS 地址'],
  ['https://user:secret@example.com/docs', '地址中不能包含账号密码'],
])('rejects malformed API docs URL %s before writing', async (value, message) => {
  const request = fetcher(async () => Response.json({ presets: [] }));
  await open(request);
  fireEvent.click(screen.getByRole('button', { name: '新增预设' }));
  fillForm('测试服务', 'https://api.example.com/v1');
  fireEvent.change(screen.getByLabelText(/^API 文档地址/), { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: '保存预设' }));
  expect(await screen.findByText(message)).toBeTruthy();
  expect(request.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
});

it.each(['0', '-1', '1.5', '393217', '1e3'])('rejects preset maximum output %s before writing', async value => {
  const request = fetcher(async () => Response.json({ presets: [] }));
  await open(request);
  fireEvent.click(await screen.findByRole('button', { name: '新增预设' }));
  fillForm('测试服务', 'https://api.example.com/v1');
  fireEvent.change(screen.getByLabelText(/^模型最大输出上限/), { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: '保存预设' }));
  expect(await screen.findByText('模型最大输出上限须为 1–393216 的整数，或留空不声明')).toBeTruthy();
  expect(request.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
});

it('deletes a preset after confirmation and removes it from the list', async () => {
  let rows = [preset];
  const request = fetcher(async (_path, init) => {
    if (init?.method === 'DELETE') {
      rows = [];
      return Response.json({ ok: true });
    }
    return Response.json({ presets: rows });
  });
  await open(request);
  fireEvent.click(await screen.findByRole('button', { name: '删除预设' }));
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).getByText(/正在使用该预设的账号配置将立即失效/)).toBeTruthy();
  expect(within(dialog).getByText(/无法恢复/)).toBeTruthy();
  fireEvent.click(within(dialog).getByRole('button', { name: '确认删除' }));
  expect(await screen.findByText('还没有 AI 预设')).toBeTruthy();
  expect(request).toHaveBeenCalledWith('/api/admin/ai-presets/preset_one', expect.objectContaining({ method: 'DELETE' }));
  expect(screen.getByText(/已删除/).closest('.toast--success')).not.toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByRole('button', { name: '编辑配置' })).toBeNull();
  expect(screen.queryByRole('button', { name: '禁用预设' })).toBeNull();
  expect(screen.queryByRole('button', { name: '启用预设' })).toBeNull();
  expect(screen.queryByRole('button', { name: '删除预设' })).toBeNull();
});

it('disables a preset after confirmation and offers to re-enable it', async () => {
  let rows = [preset];
  const request = fetcher(async (path, init) => {
    if (init?.method === 'POST' && String(path).endsWith('/disable')) {
      rows = [{ ...preset, disabledAt: 2000, updatedAt: 2000 }];
      return Response.json({ preset: rows[0] });
    }
    return Response.json({ presets: rows });
  });
  await open(request);
  fireEvent.click(await screen.findByRole('button', { name: '禁用预设' }));
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).getByText(/已保存的密钥不会丢失/)).toBeTruthy();
  fireEvent.click(within(dialog).getByRole('button', { name: '确认禁用' }));
  expect(await screen.findByText('已禁用')).toBeTruthy();
  expect(request).toHaveBeenCalledWith('/api/admin/ai-presets/preset_one/disable', expect.objectContaining({ method: 'POST' }));
  expect(screen.getByText('AI 预设「公共模型」已禁用，未修改地址前重新启用可恢复原有配置。').closest('.toast--success')).not.toBeNull();
  expect(screen.getByRole('button', { name: '启用预设' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '删除预设' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '禁用预设' })).toBeNull();
});

it('re-enables a disabled preset and restores it to the available list', async () => {
  let rows: AdminAiPresetDto[] = [{ ...preset, disabledAt: 2000, updatedAt: 2000 }];
  const request = fetcher(async (path, init) => {
    if (init?.method === 'POST' && String(path).endsWith('/enable')) {
      rows = [preset];
      return Response.json({ preset });
    }
    return Response.json({ presets: rows });
  });
  await open(request);
  fireEvent.click(await screen.findByRole('button', { name: '启用预设' }));
  expect(await screen.findByText('可用')).toBeTruthy();
  expect(request).toHaveBeenCalledWith('/api/admin/ai-presets/preset_one/enable', expect.objectContaining({ method: 'POST' }));
  expect(screen.getByText(/已启用/).closest('.toast--success')).not.toBeNull();
  expect(screen.getByRole('button', { name: '禁用预设' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '启用预设' })).toBeNull();
});

it('keeps the confirmation open when the preset no longer exists', async () => {
  const request = fetcher(async (_path, init) => init?.method === 'DELETE'
    ? Response.json({ error: { code: 'ai-preset-not-found', message: 'not found' } }, { status: 404 })
    : Response.json({ presets: [preset] }));
  await open(request);
  fireEvent.click(await screen.findByRole('button', { name: '删除预设' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '确认删除' }));
  expect(await screen.findByText('该预设已不存在，请关闭弹窗并刷新列表。')).toBeTruthy();
  expect(screen.getByRole('dialog')).toBeTruthy();
});

it('keeps an operation failure in the toast when another editor opens', async () => {
  const request = fetcher(async (_path, init) => init?.method === 'DELETE'
    ? Response.json({ error: { code: 'ai-preset-not-found', message: 'not found' } }, { status: 404 })
    : Response.json({ presets: [preset] }));
  await open(request);
  fireEvent.click(await screen.findByRole('button', { name: '删除预设' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '确认删除' }));
  await screen.findByText('该预设已不存在，请关闭弹窗并刷新列表。');
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '取消' }));
  await screen.findByText('该预设已不存在，请关闭弹窗并刷新列表。');
  fireEvent.click(screen.getByRole('button', { name: '新增预设' }));
  expect((await screen.findByText('该预设已不存在，请关闭弹窗并刷新列表。')).closest('.toast--error')).not.toBeNull();
  expect(screen.getByRole('dialog').querySelector('.form-error')).toBeNull();
});

it('does not replay an expired operation failure when the list is refreshed', async () => {
  const request = fetcher(async (_path, init) => init?.method === 'DELETE'
    ? Response.json({ error: { code: 'ai-preset-not-found', message: 'not found' } }, { status: 404 })
    : Response.json({ presets: [preset] }));
  await open(request);
  fireEvent.click(await screen.findByRole('button', { name: '删除预设' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '确认删除' }));
  await screen.findByText('该预设已不存在，请关闭弹窗并刷新列表。');
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '取消' }));
  await screen.findByText('该预设已不存在，请关闭弹窗并刷新列表。');

  act(() => clearToasts());
  fireEvent.click(screen.getByRole('button', { name: '刷新列表' }));
  await waitFor(() => expect(request.mock.calls.filter(([path]) => path === '/api/admin/ai-presets')).toHaveLength(2));
  expect(screen.queryByText('该预设已不存在，请关闭弹窗并刷新列表。')).toBeNull();
});

it('rejects malformed baseUrl values before sending a write request', async () => {
  const request = fetcher(async () => Response.json({ presets: [] }));
  await open(request);
  fireEvent.click(await screen.findByRole('button', { name: '新增预设' }));
  fireEvent.click(screen.getByRole('button', { name: '保存预设' }));
  expect(await screen.findByText('请输入预设名称')).toBeTruthy();
  expect(screen.getByText('请输入接口地址')).toBeTruthy();
  fireEvent.change(screen.getByLabelText(/^预设名称/), { target: { value: '测试服务' } });
  for (const [value, message] of [
    ['not-a-url', '请输入有效的 HTTP 或 HTTPS 地址'],
    ['ftp://example.com/v1', '仅支持 HTTP 或 HTTPS 地址'],
    ['https://user:secret@example.com/v1', '地址中不能包含账号密码、查询参数或锚点'],
    ['https://example.com/v1?key=secret', '地址中不能包含账号密码、查询参数或锚点'],
    ['https://example.com/v1#fragment', '地址中不能包含账号密码、查询参数或锚点'],
  ] as const) {
    fireEvent.change(screen.getByLabelText(/^接口地址/), { target: { value } });
    fireEvent.click(screen.getByRole('button', { name: '保存预设' }));
    expect(await screen.findByText(message)).toBeTruthy();
  }
  expect(request.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
});

it('keeps the editor intact after a server validation failure and allows retry', async () => {
  let fail = true;
  const request = fetcher(async (_path, init) => {
    if (init?.method === 'POST') {
      if (fail) return Response.json({ error: { code: 'invalid-ai-preset', message: 'invalid' } }, { status: 400 });
      return Response.json({ preset }, { status: 201 });
    }
    return Response.json({ presets: fail ? [] : [preset] });
  });
  await open(request);
  fireEvent.click(await screen.findByRole('button', { name: '新增预设' }));
  fillForm('公共模型', 'http://192.0.2.1/v1');
  fireEvent.click(screen.getByRole('button', { name: '保存预设' }));
  expect(await screen.findByText(/公网地址须使用 HTTPS/)).toBeTruthy();
  expect(screen.getByText(/公网地址须使用 HTTPS/).closest('.toast')).toBeNull();
  expect((screen.getByLabelText(/^接口地址/) as HTMLInputElement).value).toBe('http://192.0.2.1/v1');
  expect(screen.getByRole('dialog')).toBeTruthy();
  fail = false;
  fireEvent.change(screen.getByLabelText(/^接口地址/), { target: { value: 'https://api.example.com/v1' } });
  fireEvent.click(screen.getByRole('button', { name: '保存预设' }));
  await screen.findByText('v1');
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('shows a failed preset save in a toast and keeps the editor values for retry', async () => {
  await open(fetcher(async (_path, init) => init?.method === 'POST'
    ? Response.json({}, { status: 503 })
    : Response.json({ presets: [] })));
  fireEvent.click(await screen.findByRole('button', { name: '新增预设' }));
  fillForm('保留的预设', 'https://api.example.com/v1');
  fireEvent.click(screen.getByRole('button', { name: '保存预设' }));
  expect((await screen.findByText('预设未能保存，请重试。')).closest('.toast--error')).not.toBeNull();
  expect((screen.getByLabelText(/^预设名称/) as HTMLInputElement).value).toBe('保留的预设');
  expect((screen.getByLabelText(/^接口地址/) as HTMLInputElement).value).toBe('https://api.example.com/v1');
  expect(screen.getByRole('dialog').querySelector('.form-error')).toBeNull();
  expect((screen.getByRole('button', { name: '保存预设' }) as HTMLButtonElement).disabled).toBe(false);
});

it('retries a failed list load', async () => {
  let fail = true;
  const request = fetcher(async () => {
    if (fail) return Response.json({}, { status: 503 });
    return Response.json({ presets: [preset] });
  });
  await open(request);
  await screen.findByRole('button', { name: '重新加载' });
  fail = false;
  fireEvent.click(screen.getByRole('button', { name: '重新加载' }));
  expect(await screen.findByText('公共模型')).toBeTruthy();
});

it('prevents duplicate writes while saving', async () => {
  let release!: () => void;
  const pending = new Promise<Response>(resolve => { release = () => resolve(Response.json({ preset }, { status: 201 })); });
  const request = fetcher(async (_path, init) => {
    if (init?.method === 'POST') return pending;
    return Response.json({ presets: [preset] });
  });
  await open(request);
  fireEvent.click(await screen.findByRole('button', { name: '新增预设' }));
  fillForm('公共模型', 'https://api.example.com/v1');
  const save = screen.getByRole('button', { name: '保存预设' });
  fireEvent.click(save);
  fireEvent.click(save);
  expect(request.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
  await act(async () => { release(); });
  await screen.findByText('v1');
});
