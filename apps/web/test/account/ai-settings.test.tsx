// @vitest-environment jsdom
import { mockDialogMethods } from '../fixtures/dialog';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { AccountAiTrialViewDto, AiModelEntrySummaryDto, AiPresetDto, TestAiSettingsRequest, UpdateAiSettingsRequest } from '@ticktale/protocol';
import { AiSettings } from '../../src/features/account/AiSettings';
import { ToastViewport } from '../../src/shared/ui/ToastViewport';
import { clearToasts } from '../../src/shared/ui/useToast';

const presets: AiPresetDto[] = [
  { id: 'preset_one', name: '公共服务', baseUrl: 'https://api.example.com/v1/chat/completions', capabilities: { thinking: true, reasoningEfforts: [] } },
  { id: 'preset_two', name: '内网服务', baseUrl: 'http://192.168.1.20:11434/v1/chat/completions' },
  { id: 'preset_deepseek', name: 'DeepSeek 官方', baseUrl: 'https://api.deepseek.com/v1/chat/completions', capabilities: { thinking: true, reasoningEfforts: ['low', 'high', 'max'], maxOutputTokens: 393216 } },
  { id: 'preset_custom', name: '自定义网关', baseUrl: 'https://gateway.example.net/v2/completions', capabilities: { thinking: true, reasoningEfforts: ['low', 'high'], maxOutputTokens: 16384 } },
];
const savedEntry: AiModelEntrySummaryDto = {
  id: 'entry_existing', presetId: 'preset_one', baseUrl: presets[0]!.baseUrl,
  model: 'deepseek-chat', hasKey: true, available: true, thinking: 'auto',
};
const deepseekEntry: AiModelEntrySummaryDto = {
  ...savedEntry, presetId: 'preset_deepseek', baseUrl: presets[2]!.baseUrl,
  model: 'deepseek-v4-flash', thinking: 'enabled', reasoningEffort: 'high', maxTokens: 8192,
};

beforeEach(mockDialogMethods);
afterEach(() => { cleanup(); clearToasts(); vi.unstubAllGlobals(); vi.useRealTimers(); });

function apiFetcher({ initial = [savedEntry], availablePresets = presets, update, test }: {
  initial?: AiModelEntrySummaryDto[];
  availablePresets?: AiPresetDto[];
  update?: (input: UpdateAiSettingsRequest) => Response | Promise<Response> | undefined;
  test?: (input: TestAiSettingsRequest) => Response | Promise<Response> | undefined;
} = {}) {
  return vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/api/ai-presets') return Response.json({ presets: availablePresets });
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
          baseUrl: availablePresets.find(preset => preset.id === entry.presetId)?.baseUrl ?? null,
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
  render(<><AiSettings /><ToastViewport /></>);
  if (empty) await screen.findByText('尚未配置 AI 模型');
  else await screen.findByLabelText(/^模型名/);
}

it('loads selectable baseUrl presets and saved settings without exposing the key', async () => {
  await open(apiFetcher());
  expect((screen.getByLabelText(/^服务预设/) as HTMLSelectElement).value).toBe('preset_one');
  expect(screen.getByRole('option', { name: presets[1]!.name })).toBeTruthy();
  expect(screen.getByText(presets[0]!.baseUrl)).toBeTruthy();
  expect((screen.getByLabelText(/^API Key/) as HTMLInputElement).value).toBe('');
  expect(screen.getByText('已保存，留空不修改；填写新值则替换。')).toBeTruthy();
  expect(screen.getByText(/对局中的角色与行动信息会发送到所配置的第三方模型服务/)).toBeTruthy();
});

it('opens the preset API docs beside the request address and reports when none is configured', async () => {
  await open(apiFetcher({ availablePresets: [
    { ...presets[0]!, docsUrl: 'https://docs.example.com/chat' },
    presets[1]!,
  ] }));
  const link = screen.getByRole('link', { name: '查看可用模型' });
  expect(link.getAttribute('href')).toBe('https://docs.example.com/chat');
  expect(link.getAttribute('target')).toBe('_blank');
  expect(link.getAttribute('rel')).toBe('noopener noreferrer');

  fireEvent.change(screen.getByLabelText(/^服务预设/), { target: { value: 'preset_two' } });
  expect(screen.queryByRole('link', { name: '查看可用模型' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '查看可用模型' }));
  expect(await screen.findByText('当前服务预设尚未配置 API 文档地址，请联系管理员。')).toBeTruthy();
});

it('adds and reorders models, submits only preset ids, and clears plaintext keys after saving', async () => {
  const request = apiFetcher();
  await open(request);
  fireEvent.click(screen.getByRole('button', { name: '添加模型' }));
  fireEvent.change(screen.getAllByLabelText(/^服务预设/)[1]!, { target: { value: 'preset_two' } });
  fireEvent.change(screen.getAllByLabelText(/^模型名/)[1]!, { target: { value: ' qwen-local ' } });
  fireEvent.change(screen.getAllByLabelText(/^API Key/)[1]!, { target: { value: ' new-secret ' } });
  fireEvent.click(screen.getByRole('button', { name: '设为默认' }));
  fireEvent.click(screen.getByRole('button', { name: '保存 AI 设置' }));
  await screen.findByText('AI 设置已保存。');
  expect(within(document.querySelector('.ai-settings') as HTMLElement).queryByText('AI 设置已保存。')).toBeNull();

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
  await screen.findByText('AI 设置已保存。');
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
  { id: 'preset_two', baseUrl: presets[1]!.baseUrl, model: 'custom-model' },
  { id: 'preset_deepseek', baseUrl: presets[2]!.baseUrl, model: 'deepseek-v4-flash' },
])('does not infer capabilities from $baseUrl when its preset has no declaration', async ({ id, baseUrl, model }) => {
  await open(apiFetcher({
    initial: [{ ...savedEntry, presetId: id, baseUrl, model }],
    availablePresets: presets.map(preset => ({ id: preset.id, name: preset.name, baseUrl: preset.baseUrl })),
  }));
  expect((screen.getByLabelText(/^思考模式/) as HTMLSelectElement).disabled).toBe(true);
  expect((screen.getByLabelText(/^思考强度/) as HTMLSelectElement).disabled).toBe(true);
  expect(screen.getByText('服务预设未声明支持思考强度，请联系管理员配置。')).toBeTruthy();
});

it('enables declared capabilities for an arbitrary service address and model alias', async () => {
  await open(apiFetcher({ initial: [{ ...savedEntry, presetId: 'preset_custom', baseUrl: presets[3]!.baseUrl, model: 'private-model-alias' }] }));
  expect((screen.getByLabelText(/^思考模式/) as HTMLSelectElement).disabled).toBe(false);
  const effort = screen.getByLabelText(/^思考强度/) as HTMLSelectElement;
  expect(effort.disabled).toBe(false);
  expect((within(effort).getByRole('option', { name: '低' }) as HTMLOptionElement).disabled).toBe(false);
  expect((within(effort).getByRole('option', { name: '高' }) as HTMLOptionElement).disabled).toBe(false);
  expect((within(effort).getByRole('option', { name: '最大' }) as HTMLOptionElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText(/^模型名/), { target: { value: 'another-private-alias' } });
  expect((screen.getByLabelText(/^思考强度/) as HTMLSelectElement).disabled).toBe(false);
});

it('keeps reasoning effort selectable when the preset supports effort without thinking mode', async () => {
  const request = apiFetcher({
    initial: [{ ...savedEntry, presetId: 'preset_custom', baseUrl: presets[3]!.baseUrl, model: 'effort-only-model', thinking: 'disabled', reasoningEffort: 'high' }],
    availablePresets: presets.map(preset => preset.id === 'preset_custom'
      ? { ...preset, capabilities: { thinking: false, reasoningEfforts: ['high'] } } : preset),
  });
  await open(request);
  const mode = screen.getByLabelText(/^思考模式/) as HTMLSelectElement;
  expect(mode.disabled).toBe(true);
  expect(mode.value).toBe('disabled');
  expect((screen.getByLabelText(/^思考强度/) as HTMLSelectElement).disabled).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: '测试连接' }));
  await screen.findByText('连接成功，耗时 42 ms。');
  const testCall = request.mock.calls.find(([path, init]) => path === '/api/accounts/me/ai-settings/test' && init?.method === 'POST');
  expect(JSON.parse(String(testCall?.[1]?.body))).toMatchObject({ thinking: 'disabled', reasoningEffort: 'high' });
});

it('uses the newly selected preset declaration and clears a stale connection result', async () => {
  await open(apiFetcher({ initial: [deepseekEntry] }));
  fireEvent.click(screen.getByRole('button', { name: '测试连接' }));
  await screen.findByText('连接成功，耗时 42 ms。');
  fireEvent.change(screen.getByLabelText(/^服务预设/), { target: { value: 'preset_two' } });
  expect((screen.getByLabelText(/^思考模式/) as HTMLSelectElement).disabled).toBe(true);
  expect((screen.getByLabelText(/^思考强度/) as HTMLSelectElement).disabled).toBe(true);
  expect(screen.queryByText('连接成功，耗时 42 ms。')).toBeNull();
});

it('enforces the preset output ceiling for both save and connection test', async () => {
  const request = apiFetcher({ initial: [{ ...savedEntry, presetId: 'preset_custom', baseUrl: presets[3]!.baseUrl, model: 'private-model-alias' }] });
  await open(request);
  fireEvent.change(screen.getByLabelText(/^总输出上限/), { target: { value: '16385' } });
  fireEvent.click(screen.getByRole('button', { name: '保存 AI 设置' }));
  expect(await screen.findByText('总输出上限须为 1–16384 的整数，或留空使用默认值')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '测试连接' }));
  expect(request.mock.calls.some(([, init]) => init?.method === 'PUT' || init?.method === 'POST')).toBe(false);

  fireEvent.change(screen.getByLabelText(/^总输出上限/), { target: { value: '16384' } });
  fireEvent.click(screen.getByRole('button', { name: '保存 AI 设置' }));
  await screen.findByText(/^AI 设置已保存/);
  const write = request.mock.calls.find(([, init]) => init?.method === 'PUT');
  expect(JSON.parse(String(write?.[1]?.body)).entries[0].maxTokens).toBe(16384);
});

it('requires a new key after changing presets but allows a blank key for the original preset', async () => {
  const request = apiFetcher();
  await open(request);
  fireEvent.change(screen.getByLabelText(/^服务预设/), { target: { value: 'preset_two' } });
  expect(screen.getByText('需要 API Key')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '保存 AI 设置' }));
  expect(await screen.findByText('新增条目或更换预设后必须填写 API Key')).toBeTruthy();
  expect(request.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);

  fireEvent.change(screen.getByLabelText(/^服务预设/), { target: { value: 'preset_one' } });
  expect(screen.getByText('已保存')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '保存 AI 设置' }));
  await screen.findByText('AI 设置已保存。');
  const write = request.mock.calls.find(([, init]) => init?.method === 'PUT');
  expect(JSON.parse(String(write?.[1]?.body)).entries[0].apiKey).toBe('');
});

it('marks an unavailable preset and requires both a replacement and a new key', async () => {
  const unavailable = { ...savedEntry, id: 'entry_old', presetId: 'removed_preset', baseUrl: null, available: false };
  const request = apiFetcher({ initial: [unavailable] });
  await open(request);
  expect(screen.getByText('此预设已禁用或删除，该条目暂时不会参与调用。')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '保存 AI 设置' }));
  expect(await screen.findByText('请选择可用的服务预设')).toBeTruthy();
  expect(request.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);

  fireEvent.change(screen.getByLabelText(/^服务预设/), { target: { value: 'preset_one' } });
  expect(screen.getByText('新增条目、更换预设或密钥失效后必须重新填写。')).toBeTruthy();
  fireEvent.change(screen.getByLabelText(/^API Key/), { target: { value: 'replacement-secret' } });
  fireEvent.click(screen.getByRole('button', { name: '保存 AI 设置' }));
  await screen.findByText('AI 设置已保存。');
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

it('saving with no models clears all saved entries and keys', async () => {
  const request = apiFetcher();
  await open(request);
  fireEvent.click(screen.getByRole('button', { name: '删除模型 1' }));
  fireEvent.click(screen.getByRole('button', { name: '保存 AI 设置' }));
  await screen.findByText('AI 设置与已保存的 API Key 已清空。');
  expect(within(document.querySelector('.ai-settings') as HTMLElement).queryByText('AI 设置与已保存的 API Key 已清空。')).toBeNull();
  expect(screen.getByText('尚未配置 AI 模型')).toBeTruthy();
  expect(request).toHaveBeenCalledWith('/api/accounts/me/ai-settings', expect.objectContaining({ method: 'DELETE' }));
  expect(request.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);
});

it('keeps the save button enabled when no models are configured', async () => {
  const request = apiFetcher({ initial: [] });
  await open(request, true);
  const save = screen.getByRole('button', { name: '保存 AI 设置' }) as HTMLButtonElement;
  expect(save.disabled).toBe(false);
  expect(screen.queryByRole('button', { name: '清空配置' })).toBeNull();
  fireEvent.click(save);
  await screen.findByText('AI 设置与已保存的 API Key 已清空。');
  expect(request).toHaveBeenCalledWith('/api/accounts/me/ai-settings', expect.objectContaining({ method: 'DELETE' }));
});

it('announces a failed clear as an error toast', async () => {
  const normal = apiFetcher();
  await open(vi.fn(async (path: string, init?: RequestInit) => {
    if (init?.method === 'DELETE') throw new TypeError('offline');
    return normal(path, init);
  }));
  fireEvent.click(screen.getByRole('button', { name: '删除模型 1' }));
  fireEvent.click(screen.getByRole('button', { name: '保存 AI 设置' }));
  const message = 'AI 设置未能保存，请检查网络后重试。';
  expect((await screen.findByText(message)).closest('.toast')).toBeTruthy();
  expect(screen.getByText('尚未配置 AI 模型')).toBeTruthy();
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
  expect(await screen.findByText('配置不符合要求，请检查模型名、服务预设和 API Key。')).toBeTruthy();
  expect(within(document.querySelector('.ai-settings') as HTMLElement).getByText('配置不符合要求，请检查模型名、服务预设和 API Key。')).toBeTruthy();
  expect((screen.getByLabelText(/^API Key/) as HTMLInputElement).value).toBe('retry-secret');
  fireEvent.click(screen.getByRole('button', { name: '保存 AI 设置' }));
  await screen.findByText('AI 设置已保存。');
  expect((screen.getByLabelText(/^API Key/) as HTMLInputElement).value).toBe('');
});

it('shows a transient save failure in a toast while retaining the draft', async () => {
  await open(apiFetcher({ update: () => { throw new TypeError('offline'); } }));
  fireEvent.change(screen.getByLabelText(/^API Key/), { target: { value: 'retry-secret' } });
  fireEvent.click(screen.getByRole('button', { name: '保存 AI 设置' }));
  const message = 'AI 设置未能保存，请检查网络后重试。';
  expect(await screen.findByText(message)).toBeTruthy();
  expect(within(document.querySelector('.ai-settings') as HTMLElement).queryByText(message)).toBeNull();
  expect((screen.getByLabelText(/^API Key/) as HTMLInputElement).value).toBe('retry-secret');
});

it('expands the setup guide when no usable model is configured and collapses it once configured', async () => {
  await open(apiFetcher({ initial: [] }), true);
  const emptyGuide = document.querySelector<HTMLDetailsElement>('.ai-guide');
  expect(emptyGuide?.open).toBe(true);
  expect(screen.getByText(/1 分钟配置指南与费用参考/)).toBeTruthy();
  cleanup();

  await open(apiFetcher({ initial: [savedEntry] }));
  const configuredGuide = document.querySelector<HTMLDetailsElement>('.ai-guide');
  expect(configuredGuide?.open).toBe(false);
});

it('rejects Chinese or whitespace model names and explains HTTP 402 billing failures', async () => {
  const request = apiFetcher({
    test: () => Response.json({ ok: false, reason: 'http', status: 402 }),
  });
  await open(request);
  fireEvent.change(screen.getByLabelText(/^模型名/), { target: { value: '薯片' } });
  fireEvent.click(screen.getByRole('button', { name: '保存 AI 设置' }));
  expect(await screen.findByText(/不要填写中文名称或备注/)).toBeTruthy();
  expect(request.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(0);

  fireEvent.change(screen.getByLabelText(/^模型名/), { target: { value: 'deepseek-chat' } });
  fireEvent.click(screen.getByRole('button', { name: '测试连接' }));
  expect(await screen.findByText(/模型账户余额不足或额度已用完（HTTP 402）/)).toBeTruthy();
});

function trialView(): AccountAiTrialViewDto {
  return {
    enabled: true,
    available: true,
    mode: 'trial',
    explicitMode: 'auto',
    eligible: true,
    accountQuota: 250,
    accountUsed: 12,
    accountRemaining: 238,
    siteDailyLimit: 3000,
    siteDailyUsed: 100,
    siteDailyRemaining: 2900,
    nextResetAt: Date.parse('2026-06-16T04:00:00+08:00'),
    maxAiSeats: 0,
    modelLabel: 'OpenAI · gpt-4.1-mini',
    unavailableReason: null,
  };
}

it('refreshes the trial balance at the server reset time without replacing unsaved model edits', async () => {
  const trial = trialView();
  vi.useFakeTimers({ now: trial.nextResetAt - 5_000 });
  vi.stubGlobal('fetch', async (path: string) => {
    if (path === '/api/ai-presets') return Response.json({ presets });
    if (path !== '/api/accounts/me/ai-settings') throw new Error(`Unexpected endpoint ${path}`);
    const balance = Date.now() < trial.nextResetAt
      ? { ...trial, available: false, unavailableReason: 'account-exhausted', accountUsed: 250, accountRemaining: 0, siteDailyUsed: 300, siteDailyRemaining: 2700 }
      : { ...trial, accountUsed: 1, accountRemaining: 249, siteDailyUsed: 1, siteDailyRemaining: 2999, nextResetAt: trial.nextResetAt + 86_400_000 };
    return Response.json({ entries: [savedEntry], updatedAt: 1000, trial: balance });
  });
  render(<AiSettings />);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  fireEvent.change(screen.getByLabelText(/^模型名/), { target: { value: 'unsaved-model' } });
  await act(async () => { await vi.advanceTimersByTimeAsync(4_999); });
  expect(screen.getByText(/本账号今日免费体验额度已用完/)).toBeTruthy();
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(screen.getByText(/本账号今日剩余 249 \/ 250 次请求/)).toBeTruthy();
  expect(screen.getByText(/全站今日剩余 2999 \/ 3000 次/)).toBeTruthy();
  expect((screen.getByLabelText(/^模型名/) as HTMLInputElement).value).toBe('unsaved-model');
});

it('shows the platform trial source switcher and updates mode when toggled', async () => {
  let trialState = trialView();
  const fetcher = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/api/ai-presets') return Response.json({ presets });
    if (path === '/api/accounts/me/ai-settings/mode' && init?.method === 'PUT') {
      const body = JSON.parse(String(init.body)) as { mode: 'trial' | 'personal' };
      trialState = { ...trialState, mode: body.mode, explicitMode: body.mode };
      return Response.json({ trial: trialState });
    }
    if (path === '/api/accounts/me/ai-settings') {
      return Response.json({ entries: [], updatedAt: null, trial: trialState });
    }
    throw new Error(`Unexpected endpoint ${path}`);
  });
  await open(fetcher, true);
  // Guide stays collapsed while trial is ready and selected
  expect(document.querySelector<HTMLDetailsElement>('.ai-guide')?.open).toBe(false);
  const trialRadio = screen.getByRole('radio', { name: /平台免费体验/ });
  const personalRadio = screen.getByRole('radio', { name: /使用我的模型配置/ });
  expect(trialRadio.getAttribute('aria-checked')).toBe('true');
  expect(screen.getByText(/本账号今日剩余 238 \/ 250 次请求/)).toBeTruthy();
  expect(screen.getByText(/账号和全站额度每天 04:00（北京时间）自动刷新/)).toBeTruthy();

  fireEvent.click(personalRadio);
  await screen.findByText('已切换为「使用我的模型配置」。');
  expect(personalRadio.getAttribute('aria-checked')).toBe('true');
  expect(fetcher).toHaveBeenCalledWith(
    '/api/accounts/me/ai-settings/mode',
    expect.objectContaining({ method: 'PUT', body: JSON.stringify({ mode: 'personal' }) }),
  );
});
