import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Bot, LoaderCircle, Plus, Trash2 } from 'lucide-react';
import {
  MAX_AI_API_KEY_LENGTH, MAX_AI_MODEL_ENTRIES, MAX_AI_MODEL_LENGTH,
  type AiModelEntrySummaryDto, type AiPresetDto,
} from '@ticktale/protocol';
import { HttpFailure } from '../../shared/network';
import { EmptyState } from '../../shared/ui/EmptyState';
import { Field } from '../../shared/ui/Field';
import { Modal } from '../../shared/ui/Modal';
import { PasswordInput } from '../../shared/ui/PasswordInput';
import { clearAiSettings, getAiSettings, listAvailableAiPresets, updateAiSettings } from './remoteTransport';

interface DraftEntry {
  readonly localKey: string;
  readonly id?: string;
  readonly presetId: string;
  readonly savedPresetId?: string;
  readonly model: string;
  readonly apiKey: string;
  readonly baseUrl: string | null;
  readonly hasKey: boolean;
  readonly available: boolean;
}

function fromSummary(entry: AiModelEntrySummaryDto, localKey: string): DraftEntry {
  return {
    localKey, id: entry.id, presetId: entry.presetId, savedPresetId: entry.presetId,
    model: entry.model, apiKey: '', baseUrl: entry.baseUrl, hasKey: entry.hasKey, available: entry.available,
  };
}

function requiresKey(entry: DraftEntry) {
  return !entry.hasKey || entry.presetId !== entry.savedPresetId;
}

function loadErrorMessage(error: unknown) {
  if (error instanceof HttpFailure && error.code === 'ai-settings-unavailable') return '服务端尚未启用 AI 配置，请联系管理员。';
  if (error instanceof HttpFailure && error.code === 'ai-settings-unreadable') return '已保存的 AI 配置无法读取，请联系管理员或稍后重试。';
  return '暂时无法读取 AI 设置，请重试。';
}

function saveErrorMessage(error: unknown) {
  if (!(error instanceof HttpFailure)) return 'AI 设置未能保存，请检查网络后重试。';
  if (error.code === 'invalid-ai-settings') return '配置不符合要求，请检查模型名、baseUrl 预设和 API Key。';
  if (error.code === 'ai-settings-unavailable') return '服务端尚未启用 AI 配置，请联系管理员。';
  if (error.code === 'ai-settings-unreadable') return '旧配置无法解密。请为所有条目重新填写 API Key，或清空后重新配置。';
  if (error.status === 429) return '操作过于频繁，请稍后重试。';
  return 'AI 设置未能保存，请重试。';
}

export function AiSettings() {
  const [presets, setPresets] = useState<AiPresetDto[]>([]);
  const [entries, setEntries] = useState<DraftEntry[] | null>(null);
  const [revision, setRevision] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [confirmClear, setConfirmClear] = useState(false);
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const draftSequence = useRef(0);
  const nextLocalKey = () => `model-${++draftSequence.current}`;

  useEffect(() => {
    let active = true;
    setEntries(null);
    setLoadError('');
    setSaveError('');
    setActionError('');
    setNotice('');
    void Promise.all([listAvailableAiPresets(), getAiSettings()]).then(([presetData, settings]) => {
      if (!active) return;
      setPresets(presetData.presets);
      setEntries(settings.entries.map(entry => fromSummary(entry, nextLocalKey())));
    }, error => {
      if (active) setLoadError(loadErrorMessage(error));
    });
    return () => { active = false; };
  }, [revision]);

  function changeEntry(localKey: string, patch: Partial<DraftEntry>) {
    setEntries(current => current?.map(entry => entry.localKey === localKey ? { ...entry, ...patch } : entry) ?? null);
    setErrors({});
    setSaveError('');
    setNotice('');
  }

  function addEntry() {
    if (!entries || entries.length >= MAX_AI_MODEL_ENTRIES || presets.length === 0) return;
    const preset = presets[0]!;
    setEntries([...entries, {
      localKey: nextLocalKey(), presetId: preset.id, model: '', apiKey: '', baseUrl: preset.baseUrl,
      hasKey: false, available: true,
    }]);
    setSaveError('');
    setNotice('');
  }

  function removeEntry(localKey: string) {
    setEntries(current => current?.filter(entry => entry.localKey !== localKey) ?? null);
    setErrors({});
    setSaveError('');
    setNotice('');
  }

  function moveEntry(index: number, offset: number) {
    if (!entries) return;
    const target = index + offset;
    if (target < 0 || target >= entries.length) return;
    const next = [...entries];
    [next[index], next[target]] = [next[target]!, next[index]!];
    setEntries(next);
    setNotice('');
  }

  async function save() {
    if (!entries || entries.length === 0 || writing.current) return;
    const nextErrors: Record<string, string> = {};
    for (const entry of entries) {
      if (!presets.some(preset => preset.id === entry.presetId)) {
        nextErrors[`${entry.localKey}.presetId`] = '请选择可用的 baseUrl 预设';
      }
      if (!entry.model.trim()) nextErrors[`${entry.localKey}.model`] = '请输入模型名';
      else if (entry.model.trim().length > MAX_AI_MODEL_LENGTH) nextErrors[`${entry.localKey}.model`] = `模型名不能超过 ${MAX_AI_MODEL_LENGTH} 个字符`;
      if (requiresKey(entry) && !entry.apiKey.trim()) nextErrors[`${entry.localKey}.apiKey`] = '新增条目或更换预设后必须填写 API Key';
      else if (entry.apiKey.trim().length > MAX_AI_API_KEY_LENGTH) nextErrors[`${entry.localKey}.apiKey`] = `API Key 不能超过 ${MAX_AI_API_KEY_LENGTH} 个字符`;
    }
    setErrors(nextErrors);
    setSaveError('');
    setNotice('');
    if (Object.keys(nextErrors).length > 0) return;

    writing.current = true;
    setBusy(true);
    try {
      const settings = await updateAiSettings({ entries: entries.map(entry => ({
        ...(entry.id ? { id: entry.id } : {}),
        presetId: entry.presetId,
        model: entry.model.trim(),
        apiKey: entry.apiKey.trim(),
      })) });
      setEntries(settings.entries.map(entry => fromSummary(entry, nextLocalKey())));
      setNotice('AI 设置已保存，API Key 输入已清空。');
    } catch (error) {
      setSaveError(saveErrorMessage(error));
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  async function clear() {
    if (writing.current) return;
    writing.current = true;
    setBusy(true);
    setActionError('');
    setNotice('');
    try {
      await clearAiSettings();
      setEntries([]);
      setConfirmClear(false);
      setNotice('AI 设置与已保存的 API Key 已清空。');
    } catch (error) {
      setActionError(saveErrorMessage(error));
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  return <section className="ai-settings" aria-labelledby="ai-settings-title">
    <div className="section-heading">
      <div><h2 id="ai-settings-title"><Bot size={20} />AI 说书人</h2><p>按顺序配置模型，调用失败时会尝试下一条。</p></div>
      <button type="button" className="button button--secondary button--small" disabled={busy || !entries || entries.length >= MAX_AI_MODEL_ENTRIES || presets.length === 0} onClick={addEntry}><Plus size={15} />添加模型</button>
    </div>
    <p className="ai-settings__privacy">对局中的角色与行动信息会发送到所配置的第三方模型服务。API Key 由服务端加密保存，页面不会回显。</p>
    {notice && <p className="text-success" role="status">{notice}</p>}
    {!entries && !loadError && <p className="records-message" role="status"><LoaderCircle className="spin" size={18} />正在读取 AI 设置…</p>}
    {loadError && <div className="records-message" role="alert"><p>{loadError}</p><button type="button" className="button button--secondary" onClick={() => setRevision(value => value + 1)}>重新加载</button></div>}
    {entries && <form className="ai-settings__form" noValidate onSubmit={event => { event.preventDefault(); void save(); }}>
      {entries.length === 0
        ? <EmptyState title="尚未配置 AI 模型" description={presets.length === 0 ? '管理员尚未提供可用的 baseUrl 预设，请联系管理员。' : '添加模型并选择服务地址，即可启用 AI 说书人。'} />
        : <ol className="ai-model-list">{entries.map((entry, index) => {
          const preset = presets.find(candidate => candidate.id === entry.presetId);
          const usingSavedPreset = entry.presetId === entry.savedPresetId;
          const unavailable = usingSavedPreset && !entry.available;
          const baseUrl = unavailable ? null : preset?.baseUrl ?? entry.baseUrl;
          return <li key={entry.localKey} className="ai-model-entry" aria-label={`模型 ${index + 1}`}>
            <div className="ai-model-entry__heading">
              <strong>模型 {index + 1}</strong>
              <span className={requiresKey(entry) ? 'ai-key-status ai-key-status--missing' : 'ai-key-status'}>{requiresKey(entry) ? '需要 API Key' : 'API Key 已保存'}</span>
              <div className="ai-model-entry__actions">
                <button type="button" className="icon-button" aria-label={`上移模型 ${index + 1}`} disabled={busy || index === 0} onClick={() => moveEntry(index, -1)}><ArrowUp size={16} /></button>
                <button type="button" className="icon-button" aria-label={`下移模型 ${index + 1}`} disabled={busy || index === entries.length - 1} onClick={() => moveEntry(index, 1)}><ArrowDown size={16} /></button>
                <button type="button" className="icon-button" aria-label={`删除模型 ${index + 1}`} disabled={busy} onClick={() => removeEntry(entry.localKey)}><Trash2 size={16} /></button>
              </div>
            </div>
            <div className="ai-model-entry__fields">
              <Field label="baseUrl 预设" error={errors[`${entry.localKey}.presetId`]} hint="地址由管理员维护，账号只能选择，不能直接修改。">
                <select value={entry.presetId} disabled={busy} onChange={event => changeEntry(entry.localKey, { presetId: event.target.value })}>
                  {!preset && <option value={entry.presetId}>当前预设不可用（{entry.presetId}）</option>}
                  {presets.map(option => <option key={option.id} value={option.id}>{option.name} — {option.baseUrl}</option>)}
                </select>
              </Field>
              <div className="ai-base-url"><span>请求地址</span><code>{baseUrl ?? '预设已禁用或删除，请重新选择'}</code></div>
              <Field label="模型名" error={errors[`${entry.localKey}.model`]} hint="例如 deepseek-chat，最多 100 个字符。">
                <input value={entry.model} disabled={busy} maxLength={MAX_AI_MODEL_LENGTH} autoComplete="off" spellCheck={false} placeholder="deepseek-chat" onChange={event => changeEntry(entry.localKey, { model: event.target.value })} />
              </Field>
              <Field label="API Key" error={errors[`${entry.localKey}.apiKey`]} hint={requiresKey(entry) ? '新增条目、更换预设或密钥失效后必须重新填写。' : '已保存，留空不修改；填写新值则替换。'}>
                <PasswordInput value={entry.apiKey} disabled={busy} maxLength={MAX_AI_API_KEY_LENGTH} autoComplete="new-password" spellCheck={false} placeholder={requiresKey(entry) ? '输入 API Key' : '留空以沿用已保存的 Key'} onChange={event => changeEntry(entry.localKey, { apiKey: event.target.value })} />
              </Field>
            </div>
            {unavailable && <p className="form-error">此预设已禁用或删除，该条目暂时不会参与调用。</p>}
          </li>;
        })}</ol>}
      {saveError && <p className="form-error" role="alert">{saveError}</p>}
      <div className="ai-settings__footer">
        <span>最多 {MAX_AI_MODEL_ENTRIES} 条，保存顺序即回退顺序。</span>
        <div className="button-row">
          {entries.length > 0 && <button type="button" className="button button--ghost" disabled={busy} onClick={() => { setConfirmClear(true); setActionError(''); setNotice(''); }}>清空配置</button>}
          <button type="submit" className="button button--primary" disabled={busy || entries.length === 0}>{busy && !confirmClear ? <LoaderCircle className="spin" size={16} /> : null}{busy && !confirmClear ? '正在保存…' : '保存 AI 设置'}</button>
        </div>
      </div>
    </form>}
    {confirmClear && <Modal title="确认清空 AI 设置？" dismissible={!busy} onClose={() => { if (!busy) setConfirmClear(false); }} footer={<><button type="button" className="button button--ghost" disabled={busy} onClick={() => setConfirmClear(false)}>取消</button><button type="button" className="button button--danger" disabled={busy} onClick={() => void clear()}>{busy ? '正在清空…' : '确认清空'}</button></>}>
      <p>将删除全部模型条目及服务端保存的 API Key。此操作不会影响管理员维护的 baseUrl 预设。</p>
      {actionError && <p className="form-error" role="alert">{actionError}</p>}
    </Modal>}
  </section>;
}
