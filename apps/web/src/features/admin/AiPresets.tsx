import { CompactMenu } from '../../shared/ui/CompactControls';
import { compactViewportQuery, useViewportMatch } from '../../shared/useViewportMatch';
import { useEffect, useId, useRef, useState } from 'react';
import { Plus, RefreshCw } from 'lucide-react';
import { LoadingDots } from '../../shared/ui/LoadingDots';
import { DEFAULT_AI_MODEL_CAPABILITIES, MAX_AI_BASE_URL_LENGTH, MAX_AI_DOCS_URL_LENGTH, MAX_AI_OUTPUT_TOKENS, MAX_AI_PRESET_NAME_LENGTH } from '@ticktale/protocol';
import type { AdminAiPresetDto, AiModelCapabilities } from '@ticktale/protocol';
import { EmptyState } from '../../shared/ui/EmptyState';
import { Field } from '../../shared/ui/Field';
import { Modal } from '../../shared/ui/Modal';
import { notify } from '../../shared/ui/useToast';
import { HttpFailure } from '../../shared/network';
import { createAiPreset, deleteAiPreset, disableAiPreset, enableAiPreset, listAiPresets, updateAiPreset } from './remoteTransport';

type Editor = { kind: 'create' } | { kind: 'edit'; preset: AdminAiPresetDto };
type PendingAction = { kind: 'delete' | 'disable'; preset: AdminAiPresetDto };
type ReasoningEffort = AiModelCapabilities['reasoningEfforts'][number];

const EFFORT_OPTIONS: readonly { value: ReasoningEffort; label: string }[] = [
  { value: 'low', label: '低' },
  { value: 'high', label: '高' },
  { value: 'max', label: '最大' },
];

function presetStatus(preset: AdminAiPresetDto) {
  return preset.disabledAt !== null ? '已禁用' : '可用';
}

function capabilitySummary(preset: AdminAiPresetDto) {
  if (!preset.capabilities) return '能力未声明';
  const { thinking, reasoningEfforts, maxOutputTokens } = preset.capabilities;
  const efforts = EFFORT_OPTIONS.filter(option => reasoningEfforts.includes(option.value)).map(option => option.label).join('、') || '不支持';
  return `思考模式：${thinking ? '支持' : '不支持'} · 思考强度：${efforts} · 最大输出：${maxOutputTokens == null ? '未声明' : `${maxOutputTokens} Token`}`;
}

function validateName(value: string) {
  const name = value.trim().normalize('NFC');
  if (!name) return '请输入预设名称';
  if ([...name].length > MAX_AI_PRESET_NAME_LENGTH) return `预设名称不能超过 ${MAX_AI_PRESET_NAME_LENGTH} 个字符`;
  return undefined;
}

function validateBaseUrl(value: string) {
  const baseUrl = value.trim();
  if (!baseUrl) return '请输入接口地址';
  if (baseUrl.length > MAX_AI_BASE_URL_LENGTH) return `接口地址不能超过 ${MAX_AI_BASE_URL_LENGTH} 个字符`;
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    return '请输入有效的 HTTP 或 HTTPS 地址';
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return '仅支持 HTTP 或 HTTPS 地址';
  if (url.username || url.password || url.search || url.hash) return '地址中不能包含账号密码、查询参数或锚点';
  return undefined;
}

function validateDocsUrl(value: string) {
  const docsUrl = value.trim();
  if (!docsUrl) return undefined;
  if (docsUrl.length > MAX_AI_DOCS_URL_LENGTH) return `API 文档地址不能超过 ${MAX_AI_DOCS_URL_LENGTH} 个字符`;
  let url: URL;
  try {
    url = new URL(docsUrl);
  } catch {
    return '请输入有效的 HTTP 或 HTTPS 地址';
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return '仅支持 HTTP 或 HTTPS 地址';
  if (url.username || url.password) return '地址中不能包含账号密码';
  return undefined;
}

function loadErrorMessage(error: unknown) {
  return error instanceof HttpFailure && error.status === 403
    ? '管理权限已失效，请重新登录管理员账号。'
    : '暂时无法读取 AI 预设，请重试。';
}

function saveErrorMessage(error: unknown) {
  if (!(error instanceof HttpFailure)) return '预设未能保存，请检查网络后重试。';
  if (error.code === 'invalid-ai-preset') return '预设名称或接口地址不符合要求（公网地址须使用 HTTPS，本机或内网可使用 HTTP）。';
  if (error.code === 'ai-preset-limit-reached') return '可用 AI 预设数量已达上限。';
  if (error.code === 'ai-preset-not-found') return '该预设已不存在，请关闭弹窗并刷新列表。';
  if (error.status === 403) return '管理权限已失效，请重新登录管理员账号。';
  return '预设未能保存，请重试。';
}

function actionErrorMessage(error: unknown) {
  if (!(error instanceof HttpFailure)) return '操作未完成，请检查网络后重试。';
  if (error.code === 'ai-preset-not-found') return '该预设已不存在，请关闭弹窗并刷新列表。';
  if (error.status === 403) return '管理权限已失效，请重新登录管理员账号。';
  return '操作未完成，请重试。';
}

export function AiPresets() {
  const formId = useId();
  const [presets, setPresets] = useState<AdminAiPresetDto[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const compact = useViewportMatch(compactViewportQuery);
  const [loadError, setLoadError] = useState('');
  const [editor, setEditor] = useState<Editor | null>(null);
  const [name, setName] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [docsUrl, setDocsUrl] = useState('');
  const [thinking, setThinking] = useState(false);
  const [reasoningEfforts, setReasoningEfforts] = useState<readonly ReasoningEffort[]>([]);
  const [maxOutputTokens, setMaxOutputTokens] = useState('');
  const [nameError, setNameError] = useState('');
  const [baseUrlError, setBaseUrlError] = useState('');
  const [docsUrlError, setDocsUrlError] = useState('');
  const [maxOutputTokensError, setMaxOutputTokensError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const loadSequence = useRef(0);
  const permissionEpoch = useRef(0);

  function clearForbiddenData(error: unknown) {
    if (!(error instanceof HttpFailure) || error.status !== 403) return false;
    loadSequence.current++;
    permissionEpoch.current++;
    setPresets(null);
    setEditor(null);
    setPending(null);
    setSaveError('');
    setLoadError(loadErrorMessage(error));
    setLoading(false);
    return true;
  }

  useEffect(() => {
    let active = true;
    const sequence = ++loadSequence.current;
    setLoading(true);
    setLoadError('');
    void listAiPresets().then(data => {
      if (!active || sequence !== loadSequence.current) return;
      setPresets(data.presets);
      setLoading(false);
    }, error => {
      if (!active || sequence !== loadSequence.current) return;
      if (clearForbiddenData(error)) return;
      setLoadError(loadErrorMessage(error));
      setLoading(false);
    });
    return () => { active = false; };
  }, [revision]);

  function openEditor(next: Editor) {
    setEditor(next);
    setName(next.kind === 'edit' ? next.preset.name : '');
    setBaseUrl(next.kind === 'edit' ? next.preset.baseUrl : '');
    setDocsUrl(next.kind === 'edit' ? next.preset.docsUrl ?? '' : '');
    const capabilities = next.kind === 'edit' ? next.preset.capabilities ?? DEFAULT_AI_MODEL_CAPABILITIES : DEFAULT_AI_MODEL_CAPABILITIES;
    setThinking(capabilities.thinking);
    setReasoningEfforts(capabilities.reasoningEfforts);
    setMaxOutputTokens(capabilities.maxOutputTokens == null ? '' : String(capabilities.maxOutputTokens));
    setNameError('');
    setBaseUrlError('');
    setDocsUrlError('');
    setMaxOutputTokensError('');
    setSaveError('');
  }

  function openAction(next: PendingAction) {
    setPending(next);
  }

  async function runAction() {
    if (!pending || writing.current) return;
    const epoch = permissionEpoch.current;
    writing.current = true;
    setBusy(true);
    try {
      if (pending.kind === 'delete') {
        await deleteAiPreset(pending.preset.id);
        if (epoch !== permissionEpoch.current) return;
        notify(`AI 预设「${pending.preset.name}」已删除，使用该预设的账号配置已失效。`, 'success');
      } else {
        const { preset } = await disableAiPreset(pending.preset.id);
        if (epoch !== permissionEpoch.current) return;
        notify(`AI 预设「${preset.name}」已禁用，未修改地址前重新启用可恢复原有配置。`, 'success');
      }
      setPending(null);
      setRevision(value => value + 1);
    } catch (error) {
      if (epoch !== permissionEpoch.current) return;
      if (!clearForbiddenData(error)) notify(actionErrorMessage(error), 'error');
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  async function enablePreset(preset: AdminAiPresetDto) {
    if (writing.current) return;
    const epoch = permissionEpoch.current;
    writing.current = true;
    setBusy(true);
    try {
      const updated = await enableAiPreset(preset.id);
      if (epoch !== permissionEpoch.current) return;
      notify(`AI 预设「${updated.preset.name}」已启用；未变更地址的配置已恢复，变更过地址的需重新填写密钥。`, 'success');
      setRevision(value => value + 1);
    } catch (error) {
      if (epoch !== permissionEpoch.current) return;
      if (!clearForbiddenData(error)) notify(actionErrorMessage(error), 'error');
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  async function save() {
    if (!editor || writing.current) return;
    const nextNameError = validateName(name);
    const nextBaseUrlError = validateBaseUrl(baseUrl);
    const nextDocsUrlError = validateDocsUrl(docsUrl);
    const rawMaxOutputTokens = maxOutputTokens.trim();
    const outputLimit = Number(rawMaxOutputTokens);
    const nextMaxOutputTokensError = rawMaxOutputTokens && (!/^\d+$/.test(rawMaxOutputTokens) || !Number.isInteger(outputLimit) || outputLimit < 1 || outputLimit > MAX_AI_OUTPUT_TOKENS)
      ? `模型最大输出上限须为 1–${MAX_AI_OUTPUT_TOKENS} 的整数，或留空不声明` : '';
    setNameError(nextNameError ?? '');
    setBaseUrlError(nextBaseUrlError ?? '');
    setDocsUrlError(nextDocsUrlError ?? '');
    setMaxOutputTokensError(nextMaxOutputTokensError);
    setSaveError('');
    if (nextNameError || nextBaseUrlError || nextDocsUrlError || nextMaxOutputTokensError) return;

    const input = {
      name: name.trim(), baseUrl: baseUrl.trim(), docsUrl: docsUrl.trim() || null,
      capabilities: {
        thinking, reasoningEfforts: EFFORT_OPTIONS.filter(option => reasoningEfforts.includes(option.value)).map(option => option.value),
        ...(rawMaxOutputTokens ? { maxOutputTokens: outputLimit } : {}),
      },
    };
    const epoch = permissionEpoch.current;
    writing.current = true;
    setBusy(true);
    try {
      const { preset } = editor.kind === 'create'
        ? await createAiPreset(input)
        : await updateAiPreset(editor.preset.id, input);
      if (epoch !== permissionEpoch.current) return;
      setEditor(null);
      notify(`AI 预设「${preset.name}」已${editor.kind === 'create' ? '创建' : '更新'}。`, 'success');
      setRevision(value => value + 1);
    } catch (error) {
      if (epoch !== permissionEpoch.current) return;
      if (!clearForbiddenData(error)) {
        const message = saveErrorMessage(error);
        if (error instanceof HttpFailure && ['invalid-ai-preset', 'ai-preset-limit-reached'].includes(error.code ?? '')) setSaveError(message);
        else notify(message, 'error');
      }
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  return <>
    <div className="invitation-toolbar">
      <div><h2>AI 服务预设</h2><p className="muted">配置模型服务的名称与接口地址，供账号配置 AI 模型时选用。</p></div>
      <div className="admin-row-actions">
        <button type="button" className="button button--ghost refresh-button" disabled={busy || loading} aria-busy={loading} onClick={() => setRevision(value => value + 1)}><RefreshCw className={loading ? 'spin' : undefined} size={16} />刷新列表</button>
        <button type="button" className="button button--primary" disabled={busy} onClick={() => openEditor({ kind: 'create' })}><Plus size={17} />新增预设</button>
      </div>
    </div>
    {!presets && !loadError && <LoadingDots label="正在读取 AI 预设…" />}
    {loadError && <div className="records-message" role="alert"><p>{loadError}</p><button type="button" className="button button--secondary" onClick={() => setRevision(value => value + 1)}>重新加载</button></div>}
    {presets && (presets.length === 0
      ? <EmptyState title="还没有 AI 预设" description="新增一条服务预设，供账号配置 AI 模型时选用。" />
      : <div className="admin-table-wrap preset-rows" role="region" aria-label={compact ? "AI 预设列表" : "AI 预设列表，支持横向滚动"} tabIndex={0}>
        <table className="admin-table" aria-label="AI 预设列表" aria-busy={loading}>
        <thead><tr><th scope="col">名称</th><th scope="col">接口地址</th><th scope="col">能力声明</th><th scope="col">地址修订</th><th scope="col">状态</th><th scope="col" className="admin-table__actions">操作</th></tr></thead>
        <tbody>{presets.map(preset => <tr key={preset.id}>
        <td className="admin-table__primary admin-table__preset-name">{preset.name}</td>
        <td className="admin-table__contact">{preset.baseUrl}</td>
        <td className="admin-table__capabilities">{capabilitySummary(preset)}</td>
        <td className="admin-table__nowrap admin-table__muted">v{preset.revision}</td>
        <td className="admin-table__nowrap"><span className={`admin-badge ${preset.disabledAt === null ? 'admin-badge--ok' : 'admin-badge--muted'}`}>{presetStatus(preset)}</span></td>
        <td className="admin-table__actions"><PresetActions title={preset.name}>
          <button type="button" className="button button--ghost" disabled={busy || loading || !!loadError} onClick={() => openEditor({ kind: 'edit', preset })}>编辑配置</button>
          {preset.disabledAt === null
            ? <button type="button" className="button button--secondary" disabled={busy || loading || !!loadError} onClick={() => openAction({ kind: 'disable', preset })}>禁用预设</button>
            : <button type="button" className="button button--secondary" disabled={busy || loading || !!loadError} onClick={() => void enablePreset(preset)}>启用预设</button>}
          <button type="button" className="button button--danger" disabled={busy || loading || !!loadError} onClick={() => openAction({ kind: 'delete', preset })}>删除预设</button>
        </PresetActions></td>
      </tr>)}</tbody></table></div>)}
    {editor && <Modal
      title={editor.kind === 'create' ? '新增 AI 预设' : `编辑「${editor.preset.name}」`}
      dismissible={!busy}
      onClose={() => setEditor(null)}
      footer={<><button type="button" className="button button--ghost" disabled={busy} onClick={() => setEditor(null)}>取消</button><button type="submit" form={formId} className="button button--primary" disabled={busy}>{busy ? '正在保存…' : '保存预设'}</button></>}
    >
      <form id={formId} className="form-grid" noValidate onSubmit={event => { event.preventDefault(); void save(); }}>
        <p className="muted">填写兼容 OpenAI Chat Completions 的完整接口地址，请求会直接发送到该网址。</p>
        {editor.kind === 'edit' && <p className="muted">地址发生变化后，引用此预设的账号已保存密钥将失效，需要重新填写。</p>}
        {editor.kind === 'edit' && editor.preset.disabledAt !== null && <p className="muted">当前预设已禁用，保存不会恢复其可用状态。</p>}
        <Field label="预设名称" error={nameError} hint={`最多 ${MAX_AI_PRESET_NAME_LENGTH} 个字符，用于账号选择服务。`}>
          <input autoFocus maxLength={MAX_AI_PRESET_NAME_LENGTH * 2} value={name} disabled={busy} onChange={event => { setName(event.target.value); setNameError(''); setSaveError(''); }} />
        </Field>
        <Field label="接口地址" error={baseUrlError} hint="例如 https://api.example.com/v1/chat/completions；不要包含账号密码、查询参数或锚点。">
          <input type="url" autoComplete="off" spellCheck={false} maxLength={MAX_AI_BASE_URL_LENGTH} placeholder="https://api.example.com/v1/chat/completions" value={baseUrl} disabled={busy} onChange={event => { setBaseUrl(event.target.value); setBaseUrlError(''); setSaveError(''); }} />
        </Field>
        <Field label="API 文档地址" error={docsUrlError} hint="可选；账号配置 AI 模型时可在请求地址旁打开该文档，留空则提示文档尚未配置。">
          <input type="url" autoComplete="off" spellCheck={false} maxLength={MAX_AI_DOCS_URL_LENGTH} placeholder="https://platform.example.com/docs" value={docsUrl} disabled={busy} onChange={event => { setDocsUrl(event.target.value); setDocsUrlError(''); setSaveError(''); }} />
        </Field>
        <p className="muted">能力声明适用于此预设下的所有模型；模型能力不同时，请拆分为多个预设。</p>
        <fieldset className="invitation-kinds" disabled={busy}>
          <legend>思考模式</legend>
          <label><input type="checkbox" checked={thinking} onChange={event => { setThinking(event.target.checked); setSaveError(''); }} /><span>支持思考模式</span></label>
        </fieldset>
        <fieldset className="invitation-kinds" disabled={busy} aria-describedby={`${formId}-reasoning-hint`}>
          <legend>支持的思考强度</legend>
          {EFFORT_OPTIONS.map(option => <label key={option.value}><input type="checkbox" checked={reasoningEfforts.includes(option.value)} onChange={event => {
            const checked = event.target.checked;
            setReasoningEfforts(current => checked ? [...current, option.value] : current.filter(value => value !== option.value));
            setSaveError('');
          }} /><span>{option.label}</span></label>)}
        </fieldset>
        <p id={`${formId}-reasoning-hint`} className="field__hint">可独立于思考模式配置；全部不选时，调用不发送思考强度参数。</p>
        <div className="ai-preset-limit-field">
          <Field label="模型最大输出上限" error={maxOutputTokensError} hint={`单位为 Token，范围 1–${MAX_AI_OUTPUT_TOKENS}；留空不声明上限。`}>
            <input value={maxOutputTokens} disabled={busy} inputMode="numeric" autoComplete="off" spellCheck={false} placeholder="留空不声明" onChange={event => { setMaxOutputTokens(event.target.value); setMaxOutputTokensError(''); setSaveError(''); }} />
          </Field>
        </div>
        {saveError && <p className="form-error" role="alert">{saveError}</p>}
      </form>
    </Modal>}
    {pending && <Modal
      title={pending.kind === 'delete' ? '确认删除预设？' : '确认禁用预设？'}
      dismissible={!busy}
      onClose={() => { if (!busy) setPending(null); }}
      footer={<><button type="button" className="button button--ghost" disabled={busy} onClick={() => setPending(null)}>取消</button><button type="button" className="button button--danger" disabled={busy} onClick={() => void runAction()}>{busy ? '正在处理…' : pending.kind === 'delete' ? '确认删除' : '确认禁用'}</button></>}
    >
      <p>{pending.kind === 'delete'
        ? `删除「${pending.preset.name}」后无法恢复，正在使用该预设的账号配置将立即失效。`
        : `禁用「${pending.preset.name}」后，相关账号将暂时无法使用该预设；已保存的密钥不会丢失，重新启用即可恢复。`}</p>
    </Modal>}
  </>;
}

function PresetActions({ title, children }: { title: string; children: import('react').ReactNode }) {
  const compact = useViewportMatch(compactViewportQuery);
  return compact ? <CompactMenu title={title + ' · 管理预设'}>{children}</CompactMenu> : <div className="admin-table__row-actions">{children}</div>;
}
