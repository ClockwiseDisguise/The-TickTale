// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { AiModelEntrySummaryDto, TestAiSettingsRequest, UpdateAiSettingsRequest } from '@ticktale/protocol';
import { AiSettings } from '../../src/features/account/AiSettings';

const presets = [
  { id: 'preset_one', name: '公共服务', baseUrl: 'https://api.example.com/v1/chat/completions' },
  { id: 'preset_two', name: '内网服务', baseUrl: 'http://192.168.1.20:11434/v1/chat/completions' },
  { id: 'preset_deepseek', name: 'DeepSeek 官方', baseUrl: 'https://api.deepseek.com/v1/chat/completions' },
];
const savedEntry: AiModelEntrySummaryDto = {
  id: 'entry_existing', presetId: 'preset_one', baseUrl: presets[0]!.baseUrl,
  model: 'deepseek-chat', hasKey: true, available: true, thinking: 'auto',
};
const deepseekEntry: AiModelEntrySummaryDto = {
  ...savedEntry, presetId: 'preset_deepseek', baseUrl: presets[2]!.baseUrl,
  model: 'deepseek-v4-flash', thinking: 'enabled', reasoningEffort: 'high', maxTokens: 8192,
};

beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.setAttribute('open', ''); } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.removeAttribute('open'); } });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function apiFetcher({ initial = [savedEntry], update, test }: {
  initial?: AiModelEntrySummaryDto[];
  update?: (input: UpdateAiSettingsRequest) => Response | Promise<Response> | undefined;
  test?: (input: TestAiSettingsRequest) => Response | Promise<Response> | undefined;
} = {}) {
  return vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/api/ai-presets') return Response.json({ presets });
    if (path === '/api/accounts/me/ai-settings/test' && init?.method === 'POST') {
      const input = JSON.parse(String(init.body)) as TestAiSettingsRequest;
      return await test?.(input) ?? Response.json({ ok: true, latencyMs: 42 });
    }
    if (path === '/api/accounts/me/ai-settings' && init?.method === 'PUT') {
      const input = JSON.parse(String(init.body)) as UpdateAiSettingsRequest;
      const custom = await update?.(input);
      if (custom) return custom;
      return Response.json({
        entries: input.entries.map((entry, index) => ({
          id: entry.id ?? `entry_${index}`, presetId: entry.presetId,
          baseUrl: presets.find(preset => preset.id === entry.presetId)?.baseUrl ?? null,
          model: entry.model, hasKey: true, available: true, thinking: entry.thinking ?? 'auto',
          ...(entry.reasoningEffort && entry.reasoningEffort !== 'auto' ? { reasoningEffort: entry.reasoningEffort } : {}),
          ...(entry.maxTokens != null ? { maxTokens: entry.maxTokens } : {}),
        })),
        updatedAt: 2000,
      });
    }
    if (path === '/api/accounts/me/ai-settings' && init?.method === 'DELETE') return Response.json({ ok: true });
    if (path === '/api/accounts/me/ai-settings') return Response.json({ entries: initial, updatedAt: initial.length ? 1000 : null });
    throw new Error(`Unexpected endpoint ${path}`);
  });
}

async function open(fetcher: ReturnType<typeof vi.fn>, empty = false) {
  vi.stubGlobal('fetch', fetcher);
  render(<AiSettings />);
  if (empty) await screen.findByText('尚未配置 AI 模型');
  else await screen.findByLabelText(/^模型名/);
}

it('loads selectable baseUrl presets and saved settings without exposing the key', async () => {
  await open(apiFetcher());
  expect((screen.getByLabelText(/^baseUrl 预设/) as HTMLSelectElement).value).toBe('preset_one');
  expect(screen.getByRole('option', { name: presets[1]!.name })).toBeTruthy();
  expect(screen.getByText(presets[0]!.baseUrl)).toBeTruthy();
  expect((screen.getByLabelText(/^API Key/) as HTMLInputElement).value).toBe('');
  expect(screen.getByText('已保存，留空不修改；填写新值则替换。')).toBeTruthy();
  expect(screen.getByText(/对局中的角色与行动信息会发送到所配置的第三方模型服务/)).toBeTruthy();
});

it('adds and reorders models, submits only preset ids, and clears plaintext keys after saving', async () => {
  const request = apiFetcher();
  await open(request);
  fireEvent.click(screen.getByRole('button', { name: '添加模型' }));
  fireEvent.change(screen.getAllByLabelText(/^baseUrl 预设/)[1]!, { target: { value: 'preset_two' } });
  fireEvent.change(screen.getAllByLabelText(/^模型名/)[1]!, { target: { value: ' qwen-local ' } });
  fireEvent.change(screen.getAllByLabelText(/^API Key/)[1]!, { target: { value: ' new-secret ' } });
  fireEvent.click(screen.getByRole('button', { name: '上移模型 2' }));
  fireEvent.click(screen.getByRole('button', { name: '保存 AI 设置' }));
  await screen.findByText('AI 设置已保存，API Key 输入已清空。');

  const write = request.mock.calls.find(([, init]) => init?.method === 'PUT');
  const body = JSON.parse(String(write?.[1]?.body)) as UpdateAiSettingsRequest & { entries: Record<string, unknown>[] };
  expect(body.entries).toHaveLength(2);
  expect(body.entries[0]).toEqual({ presetId: 'preset_two', model: 'qwen-local', apiKey: 'new-secret', thinking: 'auto', reasoningEffort: 'auto', maxTokens: null });
  expect(body.entries[1]).toEqual({ id: 'entry_existing', presetId: 'preset_one', model: 'deepseek-chat', apiKey: '', thinking: 'auto', reasoningEffort: 'auto', maxTokens: null });
  expect(body.entries.every(entry => !('baseUrl' in entry))).toBe(true);
  expect(screen.getAllByLabelText(/^API Key/).every(input => (input as HTMLInputElement).value === '')).toBe(true);
  expect(screen.getAllByLabelText(/^模型名/).map(input => (input as HTMLInputElement).value)).toEqual(['qwen-local', 'deepseek-chat']);
});

it('submits the selected thinking mode for both saving and connection testing', async () => {
  const request = apiFetcher();
  await open(request);
  fireEvent.change(screen.getByLabelText(/^思考模式/), { target: { value: 'enabled' } });
  fireEvent.click(screen.getByRole('button', { name: '测试连接' }));
  await screen.findByText('连接成功，耗时 42 ms。');

  const testCall = request.mock.calls.find(([path, init]) => path === '/api/accounts/me/ai-settings/test' && init?.method === 'POST');
  expect(JSON.parse(String(testCall?.[1]?.body)).thinking).toBe('enabled');

  fireEvent.click(screen.getByRole('button', { name: '保存 AI 设置' }));
  await screen.findByText('AI 设置已保存，API Key 输入已清空。');
  const write = request.mock.calls.find(([, init]) => init?.method === 'PUT');
  const body = JSON.parse(String(write?.[1]?.body)) as UpdateAiSettingsRequest;
  expect(body.entries[0]?.thinking).toBe('enabled');
});

it('restores saved reasoning effort and total output limits', async () => {
  await open(apiFetcher({ initial: [deepseekEntry] }));
  const effort = screen.getByLabelText(/^思考强度/) as HTMLSelectElement;
  expect(effort.value).toBe('high');
  expect(effort.disabled).toBe(false);
  expect((screen.getByLabelText(/^总输出上限/) as HTMLInputElement).value).toBe('8192');
});

it('submits reasoning effort and total output limits for both connection tests and saves', async () => {
  const request = apiFetcher({ initial: [deepseekEntry] });
  await open(request);
  fireEvent.change(screen.getByLabelText(/^思考强度/), { target: { value: 'max' } });
  fireEvent.change(screen.getByLabelText(/^总输出上限/), { target: { value: '24576' } });
  fireEvent.click(screen.getByRole('button', { name: '测试连接' }));
  await screen.findByText('连接成功，耗时 42 ms。');
  const testCall = request.mock.calls.find(([path, init]) => path === '/api/accounts/me/ai-settings/test' && init?.method === 'POST');
  expect(JSON.parse(String(testCall?.[1]?.body))).toMatchObject({ reasoningEffort: 'max', maxTokens: 24576 });

  fireEvent.click(screen.getByRole('button', { name: '保存 AI 设置' }));
  await screen.findByText(/^AI 设置已保存/);
  const write = request.mock.calls.find(([, init]) => init?.method === 'PUT');
  expect(JSON.parse(String(write?.[1]?.body)).entries[0]).toMatchObject({ reasoningEffort: 'max', maxTokens: 24576 });
  expect((screen.getByLabelText(/^思考强度/) as HTMLSelectElement).value).toBe('max');
  expect((screen.getByLabelText(/^总输出上限/) as HTMLInputElement).value).toBe('24576');
});

it('explicitly clears saved generation overrides when defaults are selected', async () => {
  const request = apiFetcher({ initial: [deepseekEntry] });
  await open(request);
  fireEvent.change(screen.getByLabelText(/^思考强度/), { target: { value: 'auto' } });
  fireEvent.change(screen.getByLabelText(/^总输出上限/), { target: { value: '  ' } });
  fireEvent.click(screen.getByRole('button', { name: '测试连接' }));
  await screen.findByText('连接成功，耗时 42 ms。');
  const testCall = request.mock.calls.find(([path, init]) => path === '/api/accounts/me/ai-settings/test' && init?.method === 'POST');
  expect(JSON.parse(String(testCall?.[1]?.body))).toMatchObject({ reasoningEffort: 'auto', maxTokens: null });

  fireEvent.click(screen.getByRole('button', { name: '保存 AI 设置' }));
  await screen.findByText(/^AI 设置已保存/);
  const write = request.mock.calls.find(([, init]) => init?.method === 'PUT');
  expect(JSON.parse(String(write?.[1]?.body)).entries[0]).toMatchObject({ reasoningEffort: 'auto', maxTokens: null });
  expect((screen.getByLabelText(/^思考强度/) as HTMLSelectElement).value).toBe('auto');
  expect((screen.getByLabelText(/^总输出上限/) as HTMLInputElement).value).toBe('');
});

it.each(['0', '-1', '1.5', '393217', '1e3', 'abc'])('rejects invalid total output limit %s before save or connection test', async value => {
  const request = apiFetcher({ initial: [deepseekEntry] });
  await open(request);
  fireEvent.change(screen.getByLabelText(/^总输出上限/), { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: '保存 AI 设置' }));
  expect(await screen.findByText('总输出上限须为 1–393216 的整数，或留空使用默认值')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '测试连接' }));
  expect(screen.getAllByText('总输出上限须为 1–393216 的整数，或留空使用默认值')).toHaveLength(2);
  expect(request.mock.calls.some(([, init]) => init?.method === 'PUT' || init?.method === 'POST')).toBe(false);
});

it.each([
  { label: '思考强度', value: 'low' },
  { label: '总输出上限', value: '4096' },
])('invalidates a connection result after changing $label', async ({ label, value }) => {
  await open(apiFetcher({ initial: [deepseekEntry] }));
  fireEvent.click(screen.getByRole('button', { name: '测试连接' }));
  await screen.findByText('连接成功，耗时 42 ms。');
  fireEvent.change(screen.getByLabelText(new RegExp(`^${label}`)), { target: { value } });
  expect(screen.queryByText('连接成功，耗时 42 ms。')).toBeNull();
});

it('disables reasoning effort while thinking is off and retains its choice when reenabled', async () => {
  await open(apiFetcher({ initial: [deepseekEntry] }));
  fireEvent.change(screen.getByLabelText(/^思考模式/), { target: { value: 'disabled' } });
  expect((screen.getByLabelText(/^思考强度/) as HTMLSelectElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText(/^思考模式/), { target: { value: 'enabled' } });
  const effort = screen.getByLabelText(/^思考强度/) as HTMLSelectElement;
  expect(effort.disabled).toBe(false);
  expect(effort.value).toBe('high');
});

it.each([
  { name: 'unknown service', entry: savedEntry },
  { name: 'unknown model', entry: { ...deepseekEntry, model: 'unknown-model' } },
])('disables reasoning effort for an $name and explains support is unconfirmed', async ({ entry }) => {
  await open(apiFetcher({ initial: [entry] }));
  expect((screen.getByLabelText(/^思考强度/) as HTMLSelectElement).disabled).toBe(true);
  expect(screen.getByText('尚未确认此服务与模型支持思考强度，调用时不会发送该参数。')).toBeTruthy();
});

it('requires a new key after changing presets but allows a blank key for the original preset', async () => {
  const request = apiFetcher();
  await open(request);
  fireEvent.change(screen.getByLabelText(/^baseUrl 预设/), { target: { value: 'preset_two' } });
  expect(screen.getByText('需要 API Key')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '保存 AI 设置' }));
  expect(await screen.findByText('新增条目或更换预设后必须填写 API Key')).toBeTruthy();
  expect(request.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);

  fireEvent.change(screen.getByLabelText(/^baseUrl 预设/), { target: { value: 'preset_one' } });
  expect(screen.getByText('已保存')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '保存 AI 设置' }));
  await screen.findByText('AI 设置已保存，API Key 输入已清空。');
  const write = request.mock.calls.find(([, init]) => init?.method === 'PUT');
  expect(JSON.parse(String(write?.[1]?.body)).entries[0].apiKey).toBe('');
});

it('marks an unavailable preset and requires both a replacement and a new key', async () => {
  const unavailable = { ...savedEntry, id: 'entry_old', presetId: 'removed_preset', baseUrl: null, available: false };
  const request = apiFetcher({ initial: [unavailable] });
  await open(request);
  expect(screen.getByText('此预设已禁用或删除，该条目暂时不会参与调用。')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '保存 AI 设置' }));
  expect(await screen.findByText('请选择可用的 baseUrl 预设')).toBeTruthy();
  expect(request.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);

  fireEvent.change(screen.getByLabelText(/^baseUrl 预设/), { target: { value: 'preset_one' } });
  expect(screen.getByText('新增条目、更换预设或密钥失效后必须重新填写。')).toBeTruthy();
  fireEvent.change(screen.getByLabelText(/^API Key/), { target: { value: 'replacement-secret' } });
  fireEvent.click(screen.getByRole('button', { name: '保存 AI 设置' }));
  await screen.findByText('AI 设置已保存，API Key 输入已清空。');
});

it('tests a saved entry with the stored key and reports round-trip latency', async () => {
  const request = apiFetcher();
  await open(request);
  fireEvent.click(screen.getByRole('button', { name: '测试连接' }));
  expect(await screen.findByText('连接成功，耗时 42 ms。')).toBeTruthy();

  const call = request.mock.calls.find(([path, init]) => path === '/api/accounts/me/ai-settings/test' && init?.method === 'POST');
  expect(JSON.parse(String(call?.[1]?.body))).toEqual({
    id: 'entry_existing', presetId: 'preset_one', model: 'deepseek-chat', apiKey: '', thinking: 'auto',
    reasoningEffort: 'auto', maxTokens: null,
  });

  fireEvent.change(screen.getByLabelText(/^模型名/), { target: { value: 'deepseek-v3' } });
  expect(screen.queryByText('连接成功，耗时 42 ms。')).toBeNull();
});

it('tests an unsaved draft with a newly entered key before saving', async () => {
  const request = apiFetcher();
  await open(request);
  fireEvent.click(screen.getByRole('button', { name: '添加模型' }));
  fireEvent.change(screen.getAllByLabelText(/^模型名/)[1]!, { target: { value: ' qwen-local ' } });
  fireEvent.click(screen.getAllByRole('button', { name: '测试连接' })[1]!);
  expect(await screen.findByText('测试前请填写 API Key')).toBeTruthy();
  expect(request.mock.calls.some(([path]) => path === '/api/accounts/me/ai-settings/test')).toBe(false);

  fireEvent.change(screen.getAllByLabelText(/^API Key/)[1]!, { target: { value: ' draft-secret ' } });
  fireEvent.click(screen.getAllByRole('button', { name: '测试连接' })[1]!);
  await screen.findByText('连接成功，耗时 42 ms。');

  const call = request.mock.calls.find(([path, init]) => path === '/api/accounts/me/ai-settings/test' && init?.method === 'POST');
  expect(JSON.parse(String(call?.[1]?.body))).toEqual({
    presetId: 'preset_one', model: 'qwen-local', apiKey: 'draft-secret', thinking: 'auto',
    reasoningEffort: 'auto', maxTokens: null,
  });
});

it('maps model service failures to user-facing messages', async () => {
  const request = apiFetcher({ test: () => Response.json({ ok: false, reason: 'http', status: 401 }) });
  await open(request);
  fireEvent.click(screen.getByRole('button', { name: '测试连接' }));
  expect(await screen.findByText('API Key 无效或无权访问该模型。')).toBeTruthy();

  fireEvent.change(screen.getByLabelText(/^API Key/), { target: { value: 'replacement-secret' } });
  expect(screen.queryByText('API Key 无效或无权访问该模型。')).toBeNull();
});

it('clears all entries and saved keys only after confirmation', async () => {
  const request = apiFetcher();
  await open(request);
  fireEvent.click(screen.getByRole('button', { name: '清空配置' }));
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).getByText(/删除全部模型条目及服务端保存的 API Key/)).toBeTruthy();
  fireEvent.click(within(dialog).getByRole('button', { name: '确认清空' }));
  await screen.findByText('AI 设置与已保存的 API Key 已清空。');
  expect(screen.getByText('尚未配置 AI 模型')).toBeTruthy();
  expect(screen.queryByLabelText(/^API Key/)).toBeNull();
  expect(request).toHaveBeenCalledWith('/api/accounts/me/ai-settings', expect.objectContaining({ method: 'DELETE' }));
});

it('retains a failed save for retry and prevents duplicate writes', async () => {
  let release!: () => void;
  const pending = new Promise<Response>(resolve => { release = () => resolve(Response.json({ error: { code: 'invalid-ai-settings', message: 'invalid' } }, { status: 400 })); });
  let attempted = false;
  const request = apiFetcher({ update: () => {
    if (!attempted) { attempted = true; return pending; }
    return undefined;
  } });
  await open(request);
  fireEvent.change(screen.getByLabelText(/^API Key/), { target: { value: 'retry-secret' } });
  const save = screen.getByRole('button', { name: '保存 AI 设置' });
  fireEvent.click(save);
  fireEvent.click(save);
  expect(request.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(1);
  await act(async () => { release(); });
  expect(await screen.findByText('配置不符合要求，请检查模型名、baseUrl 预设和 API Key。')).toBeTruthy();
  expect((screen.getByLabelText(/^API Key/) as HTMLInputElement).value).toBe('retry-secret');
  fireEvent.click(screen.getByRole('button', { name: '保存 AI 设置' }));
  await screen.findByText('AI 设置已保存，API Key 输入已清空。');
  expect((screen.getByLabelText(/^API Key/) as HTMLInputElement).value).toBe('');
});
