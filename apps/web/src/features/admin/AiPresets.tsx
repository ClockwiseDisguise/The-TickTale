import { useEffect, useId, useRef, useState } from 'react';
import { LoaderCircle, Plus, RefreshCw } from 'lucide-react';
import { MAX_AI_BASE_URL_LENGTH, MAX_AI_PRESET_NAME_LENGTH } from '@ticktale/protocol';
import type { AdminAiPresetDto } from '@ticktale/protocol';
import { EmptyState } from '../../shared/ui/EmptyState';
import { Field } from '../../shared/ui/Field';
import { Modal } from '../../shared/ui/Modal';
import { HttpFailure } from '../../shared/network';
import { createAiPreset, deleteAiPreset, disableAiPreset, enableAiPreset, listAiPresets, updateAiPreset } from './remoteTransport';

type Editor = { kind: 'create' } | { kind: 'edit'; preset: AdminAiPresetDto };
type PendingAction = { kind: 'delete' | 'disable'; preset: AdminAiPresetDto };

function presetStatus(preset: AdminAiPresetDto) {
  return preset.disabledAt !== null ? '已禁用' : '可用';
}

function validateName(value: string) {
  const name = value.trim().normalize('NFC');
  if (!name) return '请输入预设名称';
  if ([...name].length > MAX_AI_PRESET_NAME_LENGTH) return `预设名称不能超过 ${MAX_AI_PRESET_NAME_LENGTH} 个字符`;
  return undefined;
}

function validateBaseUrl(value: string) {
  const baseUrl = value.trim();
  if (!baseUrl) return '请输入 baseUrl';
  if (baseUrl.length > MAX_AI_BASE_URL_LENGTH) return `baseUrl 不能超过 ${MAX_AI_BASE_URL_LENGTH} 个字符`;
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    return '请输入有效的 HTTP(S) 绝对地址';
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'baseUrl 仅支持 HTTP(S) 地址';
  if (url.username || url.password || url.search || url.hash) return 'baseUrl 不能包含凭据、查询参数或片段';
  return undefined;
}

function loadErrorMessage(error: unknown) {
  return error instanceof HttpFailure && error.status === 403
    ? '管理权限已失效，请重新登录管理员账号。'
    : '暂时无法读取 AI 预设，请重试。';
}

function saveErrorMessage(error: unknown) {
  if (!(error instanceof HttpFailure)) return '预设未能保存，请检查网络后重试。';
  if (error.code === 'invalid-ai-preset') return '预设名称或 baseUrl 不符合要求；公网服务须使用 HTTPS，本机或内网服务可使用 HTTP。';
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
  const [loadError, setLoadError] = useState('');
  const [editor, setEditor] = useState<Editor | null>(null);
  const [name, setName] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [nameError, setNameError] = useState('');
  const [baseUrlError, setBaseUrlError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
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
    setNotice('');
    setSaveError('');
    setActionError('');
    setLoadError(loadErrorMessage(error));
    setLoading(false);
    return true;
  }

  useEffect(() => {
    let active = true;
    const sequence = ++loadSequence.current;
    setLoading(true);
    setLoadError('');
    setActionError('');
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
    setNameError('');
    setBaseUrlError('');
    setSaveError('');
    setActionError('');
    setNotice('');
  }

  function openAction(next: PendingAction) {
    setPending(next);
    setActionError('');
    setNotice('');
  }

  async function runAction() {
    if (!pending || writing.current) return;
    const epoch = permissionEpoch.current;
    writing.current = true;
    setBusy(true);
    setActionError('');
    setNotice('');
    try {
      if (pending.kind === 'delete') {
        await deleteAiPreset(pending.preset.id);
        if (epoch !== permissionEpoch.current) return;
        setNotice(`AI 预设「${pending.preset.name}」已删除，引用它的账号配置已失效。`);
      } else {
        const { preset } = await disableAiPreset(pending.preset.id);
        if (epoch !== permissionEpoch.current) return;
        setNotice(`AI 预设「${preset.name}」已禁用，地址未变更时重新启用后既有配置可恢复。`);
      }
      setPending(null);
      setRevision(value => value + 1);
    } catch (error) {
      if (epoch !== permissionEpoch.current) return;
      if (!clearForbiddenData(error)) setActionError(actionErrorMessage(error));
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
    setActionError('');
    setNotice('');
    try {
      const updated = await enableAiPreset(preset.id);
      if (epoch !== permissionEpoch.current) return;
      setNotice(`AI 预设「${updated.preset.name}」已启用；地址未变更的账号配置已恢复，地址已变更的条目需重新填写密钥。`);
      setRevision(value => value + 1);
    } catch (error) {
      if (epoch !== permissionEpoch.current) return;
      if (!clearForbiddenData(error)) setActionError(actionErrorMessage(error));
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  async function save() {
    if (!editor || writing.current) return;
    const nextNameError = validateName(name);
    const nextBaseUrlError = validateBaseUrl(baseUrl);
    setNameError(nextNameError ?? '');
    setBaseUrlError(nextBaseUrlError ?? '');
    setSaveError('');
    setActionError('');
    if (nextNameError || nextBaseUrlError) return;

    const input = { name: name.trim(), baseUrl: baseUrl.trim() };
    const epoch = permissionEpoch.current;
    writing.current = true;
    setBusy(true);
    setNotice('');
    try {
      const { preset } = editor.kind === 'create'
        ? await createAiPreset(input)
        : await updateAiPreset(editor.preset.id, input);
      if (epoch !== permissionEpoch.current) return;
      setEditor(null);
      setNotice(`AI 预设「${preset.name}」已${editor.kind === 'create' ? '创建' : '更新'}。`);
      setRevision(value => value + 1);
    } catch (error) {
      if (epoch !== permissionEpoch.current) return;
      if (!clearForbiddenData(error)) setSaveError(saveErrorMessage(error));
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  return <>
    <div className="invitation-toolbar">
      <div><h2>AI 服务预设</h2><p className="muted">配置模型服务的名称与 baseUrl，供账号设置 AI 模型时选择。</p></div>
      <div className="admin-row-actions">
        <button type="button" className="button button--ghost" disabled={busy || loading} aria-busy={loading} onClick={() => setRevision(value => value + 1)}><RefreshCw className={loading ? 'spin' : undefined} size={16} />刷新列表</button>
        <button type="button" className="button button--primary" disabled={busy} onClick={() => openEditor({ kind: 'create' })}><Plus size={17} />新增预设</button>
      </div>
    </div>
    {notice && <p className="admin-notice text-success" role="status">{notice}</p>}
    {actionError && !pending && <p className="form-error" role="alert">{actionError}</p>}
    {!presets && !loadError && <p className="records-message" role="status"><LoaderCircle className="spin" size={18} />正在读取 AI 预设…</p>}
    {loadError && <div className="records-message" role="alert"><p>{loadError}</p><button type="button" className="button button--secondary" onClick={() => setRevision(value => value + 1)}>重新加载</button></div>}
    {presets && (presets.length === 0
      ? <EmptyState title="还没有 AI 预设" description="新增一个命名预设，供账号配置模型时使用。" />
      : <ul className="admin-list" aria-label="AI 预设列表" aria-busy={loading}>{presets.map(preset => <li key={preset.id}>
        <div className="admin-row-main"><strong>{preset.name}<span className="admin-status">{presetStatus(preset)}</span></strong><span>{preset.baseUrl}</span><small>地址修订：v{preset.revision}</small></div>
        <div className="admin-row-actions">
          <button type="button" className="button button--ghost" disabled={busy || loading || !!loadError} onClick={() => openEditor({ kind: 'edit', preset })}>编辑配置</button>
          {preset.disabledAt === null
            ? <button type="button" className="button button--secondary" disabled={busy || loading || !!loadError} onClick={() => openAction({ kind: 'disable', preset })}>禁用预设</button>
            : <button type="button" className="button button--secondary" disabled={busy || loading || !!loadError} onClick={() => void enablePreset(preset)}>启用预设</button>}
          <button type="button" className="button button--danger" disabled={busy || loading || !!loadError} onClick={() => openAction({ kind: 'delete', preset })}>删除预设</button>
        </div>
      </li>)}</ul>)}
    {editor && <Modal
      title={editor.kind === 'create' ? '新增 AI 预设' : `编辑「${editor.preset.name}」`}
      dismissible={!busy}
      onClose={() => setEditor(null)}
      footer={<><button type="button" className="button button--ghost" disabled={busy} onClick={() => setEditor(null)}>取消</button><button type="submit" form={formId} className="button button--primary" disabled={busy}>{busy ? '正在保存…' : '保存预设'}</button></>}
    >
      <form id={formId} noValidate onSubmit={event => { event.preventDefault(); void save(); }}>
        <p>填写兼容 OpenAI Chat Completions 的完整接口地址，请求会直接发送到该网址。</p>
        {editor.kind === 'edit' && <p className="muted">地址发生变化后，引用此预设的账号已保存密钥将失效，需要重新填写。</p>}
        {editor.kind === 'edit' && editor.preset.disabledAt !== null && <p className="muted">当前预设已禁用，保存不会恢复其可用状态。</p>}
        <Field label="预设名称" error={nameError} hint={`最多 ${MAX_AI_PRESET_NAME_LENGTH} 个字符，用于账号选择服务。`}>
          <input autoFocus maxLength={MAX_AI_PRESET_NAME_LENGTH * 2} value={name} disabled={busy} onChange={event => { setName(event.target.value); setNameError(''); setSaveError(''); }} />
        </Field>
        <Field label="baseUrl" error={baseUrlError} hint="例如 https://api.example.com/v1/chat/completions；不要包含凭据、查询参数或片段。">
          <input type="url" autoComplete="off" spellCheck={false} maxLength={MAX_AI_BASE_URL_LENGTH} placeholder="https://api.example.com/v1/chat/completions" value={baseUrl} disabled={busy} onChange={event => { setBaseUrl(event.target.value); setBaseUrlError(''); setSaveError(''); }} />
        </Field>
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
        ? `删除「${pending.preset.name}」后，引用它的账号配置将立即无法继续使用，且不能恢复。预设记录会从数据库中彻底删除。`
        : `禁用「${pending.preset.name}」后，引用它的账号暂时无法使用该预设；已保存的密钥不会丢失，地址未变更时重新启用后即可恢复。`}</p>
      {actionError && <p className="form-error" role="alert">{actionError}</p>}
    </Modal>}
  </>;
}
