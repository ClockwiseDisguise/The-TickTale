import { compactViewportQuery, useViewportMatch } from '../../shared/useViewportMatch';
import { CompactGroup, CompactMenu } from '../../shared/ui/CompactControls';
import { useEffect, useRef, useState } from 'react';
import { LoadingDots } from '../../shared/ui/LoadingDots';
import { ArrowDown, ArrowUp, ChevronDown, Cog, ExternalLink, Gift, KeyRound, LoaderCircle, PlugZap, Plus, Trash2, WandSparkles } from 'lucide-react';
import {
  DEFAULT_AI_MODEL_CAPABILITIES, MAX_AI_API_KEY_LENGTH, MAX_AI_MODEL_ENTRIES, MAX_AI_MODEL_LENGTH, MAX_AI_OUTPUT_TOKENS,
  type AccountAiTrialViewDto, type AiModelEntrySummaryDto, type AiPresetDto, type AiReasoningEffort, type AiSettingsTestFailure,
} from '@ticktale/protocol';
import { HttpFailure } from '../../shared/network';
import { EmptyState } from '../../shared/ui/EmptyState';
import { Field } from '../../shared/ui/Field';
import { PasswordInput } from '../../shared/ui/PasswordInput';
import { notify } from '../../shared/ui/useToast';
import { clearAiSettings, getAiSettings, listAvailableAiPresets, testAiSettings, updateAiSettings, updateAiTrialMode } from './remoteTransport';

interface TestResult {
  readonly ok: boolean;
  readonly message: string;
}

type AiThinkingMode = AiModelEntrySummaryDto['thinking'];

const THINKING_OPTIONS: readonly { readonly value: AiThinkingMode; readonly label: string }[] = [
  { value: 'auto', label: '跟随默认' },
  { value: 'enabled', label: '开启' },
  { value: 'disabled', label: '关闭' },
];

const REASONING_OPTIONS: readonly { readonly value: AiReasoningEffort; readonly label: string }[] = [
  { value: 'auto', label: '跟随默认' },
  { value: 'low', label: '低' },
  { value: 'high', label: '高' },
  { value: 'max', label: '最大' },
];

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
  readonly thinking: AiThinkingMode;
  readonly reasoningEffort: AiReasoningEffort;
  readonly maxTokens: string;
}

function fromSummary(entry: AiModelEntrySummaryDto, localKey: string): DraftEntry {
  return {
    localKey, id: entry.id, presetId: entry.presetId, savedPresetId: entry.presetId,
    model: entry.model, apiKey: '', baseUrl: entry.baseUrl, hasKey: entry.hasKey, available: entry.available,
    thinking: entry.thinking,
    reasoningEffort: entry.reasoningEffort ?? 'auto',
    maxTokens: entry.maxTokens == null ? '' : String(entry.maxTokens),
  };
}

function requiresKey(entry: DraftEntry) {
  return !entry.hasKey || entry.presetId !== entry.savedPresetId;
}

function entryCapabilities(entry: DraftEntry, presets: readonly AiPresetDto[]) {
  const unavailable = entry.presetId === entry.savedPresetId && !entry.available;
  if (unavailable) return DEFAULT_AI_MODEL_CAPABILITIES;
  return presets.find(preset => preset.id === entry.presetId)?.capabilities ?? DEFAULT_AI_MODEL_CAPABILITIES;
}

type EntryField = 'presetId' | 'model' | 'apiKey' | 'maxTokens';

/** 保存与连通性检测共用同一套字段规则，只按调用场景替换缺失 key 的提示语。 */
function entryErrors(entry: DraftEntry, presets: readonly AiPresetDto[], missingKeyMessage: string) {
  const errors: { field: EntryField; message: string }[] = [];
  if (!presets.some(preset => preset.id === entry.presetId)) {
    errors.push({ field: 'presetId', message: '请选择可用的服务预设' });
  }
  const trimmedModel = entry.model.trim();
  if (!trimmedModel) errors.push({ field: 'model', message: '请输入模型名' });
  else if (trimmedModel.length > MAX_AI_MODEL_LENGTH) {
    errors.push({ field: 'model', message: `模型名不能超过 ${MAX_AI_MODEL_LENGTH} 个字符` });
  } else if (/[\u4e00-\u9fff\u3400-\u4dbf]/.test(trimmedModel) || /\s/.test(trimmedModel)) {
    errors.push({ field: 'model', message: '请填写平台提供的英文模型 ID（如 deepseek-flash），不要填写中文名称或备注' });
  }
  if (requiresKey(entry) && !entry.apiKey.trim()) errors.push({ field: 'apiKey', message: missingKeyMessage });
  else if (entry.apiKey.trim().length > MAX_AI_API_KEY_LENGTH) {
    errors.push({ field: 'apiKey', message: `API Key 不能超过 ${MAX_AI_API_KEY_LENGTH} 个字符` });
  }
  const rawMaxTokens = entry.maxTokens.trim();
  const maxTokens = Number(rawMaxTokens);
  const limit = Math.min(MAX_AI_OUTPUT_TOKENS, entryCapabilities(entry, presets).maxOutputTokens ?? MAX_AI_OUTPUT_TOKENS);
  if (rawMaxTokens && (!/^\d+$/.test(rawMaxTokens) || !Number.isInteger(maxTokens) || maxTokens < 1 || maxTokens > limit)) {
    errors.push({ field: 'maxTokens', message: `总输出上限须为 1–${limit} 的整数，或留空使用默认值` });
  }
  return errors;
}

function loadErrorMessage(error: unknown) {
  if (error instanceof HttpFailure && error.code === 'ai-settings-unavailable') return '当前尚未启用 AI 配置，请联系管理员。';
  if (error instanceof HttpFailure && error.code === 'ai-settings-unreadable') return '已保存的 AI 配置无法读取，请联系管理员或稍后重试。';
  return '暂时无法读取 AI 设置，请重试。';
}

function saveErrorMessage(error: unknown) {
  if (!(error instanceof HttpFailure)) return 'AI 设置未能保存，请检查网络后重试。';
  if (error.code === 'invalid-ai-settings') return '配置不符合要求，请检查模型名、服务预设和 API Key。';
  if (error.code === 'ai-settings-unavailable') return '当前尚未启用 AI 配置，请联系管理员。';
  if (error.code === 'ai-settings-unreadable') return '已保存的密钥无法读取，请重新填写 API Key 或清空后重新配置。';
  if (error.status === 429) return '操作过于频繁，请稍后重试。';
  return 'AI 设置未能保存，请重试。';
}

function testFailureMessage(reason: AiSettingsTestFailure, status?: number) {
  if (reason === 'timeout') return '连接超时，请检查服务地址或稍后重试。';
  if (reason === 'network') return '无法连接到模型服务，请检查地址与网络。';
  if (reason === 'invalid-response') return '模型服务已响应，但返回内容不符合预期。';
  if (reason === 'http') {
    if (status === 401 || status === 403) return 'API Key 无效或无权访问该模型。';
    if (status === 402) return '模型账户余额不足或额度已用完（HTTP 402），请先充值或更换 API Key。';
    if (status === 404) return '请求地址或模型不存在（HTTP 404），请检查服务预设与模型 ID。';
    if (status === 429) return '模型服务限流，请稍后重试。';
    return `模型服务返回 HTTP ${status ?? '错误'}。`;
  }
  return '配置不完整，请检查模型名与 API Key。';
}

function testErrorMessage(error: unknown) {
  if (!(error instanceof HttpFailure)) return '连通性检测失败，请检查网络后重试。';
  if (error.code === 'ai-settings-unavailable') return '当前尚未启用 AI 配置，请联系管理员。';
  if (error.code === 'ai-settings-unreadable') return '已保存的 AI 配置无法读取，请联系管理员或稍后重试。';
  if (error.code === 'invalid-ai-settings') return '配置不完整，请检查模型名、服务预设和 API Key。';
  if (error.status === 429) return '操作过于频繁，请稍后重试。';
  return '连通性检测失败，请检查网络后重试。';
}

function ModelChoice<T extends string>({ label, value, options, disabled, change, error, hint }: {
  label: string; value: T; options: readonly { value: T; label: string; disabled?: boolean }[];
  disabled: boolean; change(value: T): void; error?: string; hint?: string;
}) {
  const compact = useViewportMatch(compactViewportQuery);
  if (!compact) return <Field label={label} error={error} hint={hint}>
    <select value={value} disabled={disabled} onChange={event => change(event.target.value as T)}>
      {options.map(item => <option key={item.value} value={item.value} disabled={item.disabled}>{item.label}</option>)}
    </select>
  </Field>;
  return <div className="field model-choice">
    <CompactMenu title={label} disabled={disabled}
      trigger={<><span>{label}</span><strong>{options.find(item => item.value === value)?.label}</strong><ChevronDown size={16} /></>}>
      {options.map(item => <button type="button" key={item.value} disabled={item.disabled}
        aria-pressed={item.value === value} onClick={() => change(item.value)}>{item.label}</button>)}
    </CompactMenu>
    {error ? <span className="field__error" role="alert">{error}</span> : hint && <span className="field__hint">{hint}</span>}
  </div>;
}

function trialStatusHint(trial: AccountAiTrialViewDto): string {
  if (trial.available) {
    const seatsNote = trial.maxAiSeats > 0 ? `；单局最多 ${trial.maxAiSeats} 位 AI 玩家` : '';
    return `剩余 ${trial.accountRemaining} / ${trial.accountQuota} 次请求${trial.modelLabel ? ` · 当前模型：${trial.modelLabel}` : ''}${seatsNote}。`;
  }
  switch (trial.unavailableReason) {
    case 'account-exhausted':
      return `你的免费体验额度已用完（已用 ${trial.accountUsed} / ${trial.accountQuota} 次）。`;
    case 'site-daily-exhausted':
      return '今日全站免费体验额度已用完，将于次日 04:00（北京时间）重置。';
    case 'account-disabled':
      return '当前账号暂不支持使用平台免费体验额度。';
    case 'disabled':
    case 'unconfigured':
      return '平台免费体验通道当前未开启或未配置完成。';
    default:
      return '当前无法使用平台免费体验额度。';
  }
}

export function AiSettings() {
  const [presets, setPresets] = useState<AiPresetDto[]>([]);
  const [entries, setEntries] = useState<DraftEntry[] | null>(null);
  const [trial, setTrial] = useState<AccountAiTrialViewDto | null>(null);
  const [switchingMode, setSwitchingMode] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [revision, setRevision] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [testingKey, setTestingKey] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, TestResult>>({});
  const writing = useRef(false);
  const draftSequence = useRef(0);
  const testSequence = useRef(0);
  const nextLocalKey = () => `model-${++draftSequence.current}`;

  useEffect(() => {
    let active = true;
    setEntries(null);
    setLoadError('');
    setSaveError('');
    setTestingKey(null);
    setTestResults({});
    testSequence.current += 1;
    void Promise.all([listAvailableAiPresets(), getAiSettings()]).then(([presetData, settings]) => {
      if (!active) return;
      setPresets(presetData.presets);
      const loaded = settings.entries.map(entry => fromSummary(entry, nextLocalKey()));
      setEntries(loaded);
      setTrial(settings.trial ?? null);
      const trialReady = settings.trial?.mode === 'trial' && settings.trial.available;
      setGuideOpen(!trialReady && !loaded.some(entry => entry.available && entry.hasKey));
    }, error => {
      if (active) setLoadError(loadErrorMessage(error));
    });
    return () => { active = false; };
  }, [revision]);

  function clearTestResult(localKey: string) {
    testSequence.current += 1;
    setTestResults(current => {
      if (!(localKey in current)) return current;
      const next = { ...current };
      delete next[localKey];
      return next;
    });
  }

  function changeEntry(localKey: string, patch: Partial<DraftEntry>) {
    setEntries(current => current?.map(entry => entry.localKey === localKey ? { ...entry, ...patch } : entry) ?? null);
    setErrors({});
    setSaveError('');
    clearTestResult(localKey);
  }

  function addEntry() {
    if (!entries || entries.length >= MAX_AI_MODEL_ENTRIES || presets.length === 0) return;
    const preset = presets[0]!;
    setEntries([...entries, {
      localKey: nextLocalKey(), presetId: preset.id, model: '', apiKey: '', baseUrl: preset.baseUrl,
      hasKey: false, available: true, thinking: 'auto', reasoningEffort: 'auto', maxTokens: '',
    }]);
    setSaveError('');
  }

  function removeEntry(localKey: string) {
    setEntries(current => current?.filter(entry => entry.localKey !== localKey) ?? null);
    setErrors({});
    setSaveError('');
    clearTestResult(localKey);
  }

  function moveEntry(index: number, offset: number) {
    if (!entries) return;
    const target = index + offset;
    if (target < 0 || target >= entries.length) return;
    const next = [...entries];
    [next[index], next[target]] = [next[target]!, next[index]!];
    setEntries(next);
  }

  async function testEntry(entry: DraftEntry) {
    if (testingKey !== null || writing.current) return;
    const localKey = entry.localKey;
    const result = (next: TestResult) => setTestResults(current => ({ ...current, [localKey]: next }));
    const issue = entryErrors(entry, presets, '测试前请填写 API Key')[0];
    if (issue) {
      result({ ok: false, message: issue.message });
      return;
    }

    setTestingKey(localKey);
    clearTestResult(localKey);
    const token = testSequence.current;
    try {
      const response = await testAiSettings({
        ...(entry.id ? { id: entry.id } : {}),
        presetId: entry.presetId,
        model: entry.model.trim(),
        apiKey: entry.apiKey.trim(),
        thinking: entry.thinking,
        reasoningEffort: entry.reasoningEffort,
        maxTokens: entry.maxTokens.trim() ? Number(entry.maxTokens.trim()) : null,
      });
      if (token !== testSequence.current) return;
      result(response.ok
        ? { ok: true, message: `连接成功，耗时 ${response.latencyMs} ms。` }
        : { ok: false, message: testFailureMessage(response.reason, response.status) });
    } catch (error) {
      if (token !== testSequence.current) return;
      result({ ok: false, message: testErrorMessage(error) });
    } finally {
      setTestingKey(null);
    }
  }

  async function save() {
    if (!entries || writing.current) return;
    const nextErrors: Record<string, string> = {};
    for (const entry of entries) {
      for (const issue of entryErrors(entry, presets, '新增条目或更换预设后必须填写 API Key')) {
        nextErrors[`${entry.localKey}.${issue.field}`] = issue.message;
      }
    }
    setErrors(nextErrors);
    setSaveError('');
    if (Object.keys(nextErrors).length > 0) return;

    writing.current = true;
    setBusy(true);
    try {
      if (entries.length === 0) {
        await clearAiSettings();
        setEntries([]);
        setGuideOpen(true);
        setTestResults({});
        testSequence.current += 1;
        notify('AI 设置与已保存的 API Key 已清空。', 'success');
        return;
      }
      const settings = await updateAiSettings({ entries: entries.map(entry => ({
        ...(entry.id ? { id: entry.id } : {}),
        presetId: entry.presetId,
        model: entry.model.trim(),
        apiKey: entry.apiKey.trim(),
        thinking: entry.thinking,
        reasoningEffort: entry.reasoningEffort,
        maxTokens: entry.maxTokens.trim() ? Number(entry.maxTokens.trim()) : null,
      })) });
      const saved = settings.entries.map(entry => fromSummary(entry, nextLocalKey()));
      setEntries(saved);
      if (settings.trial) setTrial(settings.trial);
      if (saved.some(entry => entry.available && entry.hasKey)) setGuideOpen(false);
      setTestResults({});
      testSequence.current += 1;
      notify('AI 设置已保存。', 'success');
    } catch (error) {
      const message = saveErrorMessage(error);
      if (error instanceof HttpFailure && (error.code === 'invalid-ai-settings' || error.code === 'ai-settings-unreadable')) setSaveError(message);
      else notify(message, 'error');
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  async function selectSource(mode: 'trial' | 'personal') {
    if (!trial || switchingMode || busy || trial.mode === mode) return;
    setSwitchingMode(true);
    try {
      const response = await updateAiTrialMode({ mode });
      setTrial(response.trial);
      if (mode === 'personal' && entries && !entries.some(entry => entry.available && entry.hasKey)) {
        setGuideOpen(true);
      }
      notify(mode === 'trial' ? '已切换为「平台免费体验」。' : '已切换为「使用我的模型配置」。', 'success');
    } catch (error) {
      notify(saveErrorMessage(error), 'error');
    } finally {
      setSwitchingMode(false);
    }
  }
  return <section className="ai-settings" aria-labelledby="ai-settings-title">
    <div className="section-heading">
      <div><h2 id="ai-settings-title"><WandSparkles size={20} />AI 说书人</h2><p>配置供 AI 说书人与 AI 玩家使用的模型；按顺序调用，失败时尝试下一条。</p></div>
      <button type="button" className="button button--secondary button--small" disabled={busy || !entries || entries.length >= MAX_AI_MODEL_ENTRIES || presets.length === 0} onClick={addEntry}><Plus size={15} />添加模型</button>
    </div>
    <p className="ai-settings__privacy">对局中的角色与行动信息会发送到所配置的第三方模型服务。API Key 将加密保存，页面不展示明文。</p>
    {trial && (trial.enabled || trial.explicitMode === 'trial') && <section className="ai-source-card" aria-label="AI 调用来源">
      <div className="ai-source-card__header">
        <strong>AI 调用来源</strong>
        <span className="muted">两种来源互相独立，不会在额度不足时自动跨源扣费。</span>
      </div>
      <div className="ai-source-options" role="radiogroup" aria-label="选择 AI 调用来源">
        <button type="button" role="radio" aria-checked={trial.mode === 'trial'}
          className={`ai-source-option${trial.mode === 'trial' ? ' is-selected' : ''}`}
          disabled={busy || switchingMode}
          onClick={() => void selectSource('trial')}>
          <div className="ai-source-option__title">
            <Gift size={16} aria-hidden="true" />
            <span>平台免费体验</span>
            {trial.available
              ? <em className="ai-source-badge ai-source-badge--ok">剩余 {trial.accountRemaining} 次</em>
              : <em className="ai-source-badge ai-source-badge--warn">当前不可用</em>}
          </div>
          <p>{trialStatusHint(trial)}</p>
          {trial.enabled && <small>全站今日剩余 {trial.siteDailyRemaining} / {trial.siteDailyLimit} 次 · 每日 04:00（北京时间）刷新全站池</small>}
        </button>
        <button type="button" role="radio" aria-checked={trial.mode === 'personal'}
          className={`ai-source-option${trial.mode === 'personal' ? ' is-selected' : ''}`}
          disabled={busy || switchingMode}
          onClick={() => void selectSource('personal')}>
          <div className="ai-source-option__title">
            <KeyRound size={16} aria-hidden="true" />
            <span>使用我的模型配置</span>
            {entries?.some(entry => entry.available && entry.hasKey)
              ? <em className="ai-source-badge ai-source-badge--ok">已配置</em>
              : <em className="ai-source-badge">未配置</em>}
          </div>
          <p>使用下方你自行配置的模型与 API Key，不受平台体验次数与每日上限约束。</p>
          <small>保存个人模型配置后会自动切换至此模式，也可随时切回免费体验。</small>
        </button>
      </div>
    </section>}
    <details className="ai-guide" open={guideOpen} onToggle={event => setGuideOpen(event.currentTarget.open)}>
      <summary className="ai-guide__summary">
        <Cog size={16} aria-hidden="true" />
        <span>1 分钟配置指南与费用参考</span>
        <ChevronDown size={15} className="ai-guide__chevron" aria-hidden="true" />
      </summary>
      <div className="ai-guide__body">
        <p className="ai-guide__lead">
          AI 说书人与 AI 玩家仅消耗<strong>房主账号</strong>的模型额度，同房好友无需重复配置。请求由游戏服务器负责。
        </p>
        <ol className="ai-guide__steps">
          <li><strong>选择服务预设：</strong>点击右上角「添加模型」，从下拉框选择可用的服务预设（若列表为空，请联系管理员添加）。</li>
          <li><strong>填写模型名与密钥：</strong>输入该服务支持的模型名（如 <code>deepseek-flash</code>、<code>gpt-4.1-mini</code>）并粘贴你的 API Key；具体可用的模型名，请点击「查看可用模型」，参见模型提供商的说明；思考模式与上限可保持默认。</li>
          <li><strong>测通后再保存：</strong>先点击「测试连接」确认返回绿色成功提示，再点击右下角「保存 AI 设置」，随后即可返回房间开局。</li>
        </ol>
        <div className="ai-guide__notes">
          <p><strong>费用参考：</strong>第三方模型 API 均为按量计费、无需包月；选用轻量对话模型时，一局 5–7 人体验通常只需几毛到一两元。</p>
          <p><strong>常见排查：</strong><code>401 / 403</code> 通常是密钥填错、已失效或余额不足；<code>404</code> 通常是模型名拼写有误或该预设下无此模型；<code>超时 / 无法连接</code> 说明服务器暂无法直连该接口，请换用其他预设或联系管理员。</p>
        </div>
      </div>
    </details>
    {!entries && !loadError && <LoadingDots label="正在读取 AI 设置…" />}
    {loadError && <div className="records-message" role="alert"><p>{loadError}</p><button type="button" className="button button--secondary" onClick={() => setRevision(value => value + 1)}>重新加载</button></div>}
    {entries && <form className="ai-settings__form" noValidate onSubmit={event => { event.preventDefault(); void save(); }}>
      {entries.length === 0
        ? <EmptyState title="尚未配置 AI 模型" description={presets.length === 0 ? '管理员尚未提供可用的服务预设，请联系管理员。' : '添加模型并选择服务地址，即可启用 AI 说书人。'} />
        : <ol className="ai-model-list">{entries.map((entry, index) => {
          const preset = presets.find(candidate => candidate.id === entry.presetId);
          const usingSavedPreset = entry.presetId === entry.savedPresetId;
          const unavailable = usingSavedPreset && !entry.available;
          const baseUrl = unavailable ? null : preset?.baseUrl ?? entry.baseUrl;
          const docsUrl = unavailable ? undefined : preset?.docsUrl;
          const capabilities = entryCapabilities(entry, presets);
          const supportsReasoningEffort = capabilities.reasoningEfforts.length > 0;
          const outputLimit = Math.min(MAX_AI_OUTPUT_TOKENS, capabilities.maxOutputTokens ?? MAX_AI_OUTPUT_TOKENS);
          const testResult = testResults[entry.localKey];
          const invalid = Object.keys(errors).some(key => key.startsWith(entry.localKey + '.'));
          return <li key={entry.localKey} className="ai-model-entry" aria-label={`模型 ${index + 1}`}>
            <CompactGroup title={entry.model || '新模型'} defaultOpen={!entry.id} revealKey={invalid ? 'invalid' : undefined}
              summary={invalid ? '请检查' : unavailable ? '预设不可用' : requiresKey(entry) ? '需密钥' : preset?.name}>
            <div className="ai-model-entry__heading">
              <strong>模型 {index + 1}</strong>
              <span className={requiresKey(entry) ? 'ai-key-status ai-key-status--missing' : 'ai-key-status'}>{requiresKey(entry) ? '需要 API Key' : '已保存'}</span>
              <div className="ai-model-entry__actions">
                <button type="button" className="icon-button" aria-label={`上移模型 ${index + 1}`} disabled={busy || index === 0} onClick={() => moveEntry(index, -1)}><ArrowUp size={16} /></button>
                <button type="button" className="icon-button" aria-label={`下移模型 ${index + 1}`} disabled={busy || index === entries.length - 1} onClick={() => moveEntry(index, 1)}><ArrowDown size={16} /></button>
                <button type="button" className="icon-button" aria-label={`删除模型 ${index + 1}`} disabled={busy} onClick={() => removeEntry(entry.localKey)}><Trash2 size={16} /></button>
              </div>
            </div>
            <div className="ai-base-url">
              <div className="ai-base-url__address">
                <span>请求地址</span>
                <code>{baseUrl ?? '预设已禁用或删除，请重新选择'}</code>
              </div>
              {docsUrl
                ? <a className="button button--secondary button--small ai-base-url__docs" href={docsUrl} target="_blank" rel="noopener noreferrer">查看可用模型<ExternalLink size={14} aria-hidden="true" /></a>
                : <button type="button" className="button button--secondary button--small ai-base-url__docs" onClick={() => notify('当前服务预设尚未配置 API 文档地址，请联系管理员。', 'info')}>查看可用模型</button>}
            </div>
            <div className="ai-model-entry__fields">
              <ModelChoice label="服务预设" error={errors[`${entry.localKey}.presetId`]}
                value={entry.presetId} disabled={busy} change={presetId => changeEntry(entry.localKey, { presetId })}
                options={[
                  ...(!preset ? [{ value: entry.presetId, label: `当前预设不可用（${entry.presetId}）`, disabled: true }] : []),
                  ...presets.map(option => ({ value: option.id, label: option.name })),
                ]} />
              <Field label="模型名（英文 ID）" error={errors[`${entry.localKey}.model`]} hint="须填平台提供的英文模型 ID（如 deepseek-flash、gpt-4.1-mini），不是自定义昵称。">
                <input value={entry.model} disabled={busy} maxLength={MAX_AI_MODEL_LENGTH} autoComplete="off" spellCheck={false} placeholder="deepseek-flash" onChange={event => changeEntry(entry.localKey, { model: event.target.value })} />
              </Field>
              <Field label="API Key" error={errors[`${entry.localKey}.apiKey`]} hint={requiresKey(entry) ? '新增条目、更换预设或密钥失效后必须重新填写。' : '已保存，留空不修改；填写新值则替换。'}>
                <PasswordInput value={entry.apiKey} disabled={busy} maxLength={MAX_AI_API_KEY_LENGTH} autoComplete="new-password" spellCheck={false} placeholder={requiresKey(entry) ? '输入 API Key' : '留空以沿用已保存的 Key'} onChange={event => changeEntry(entry.localKey, { apiKey: event.target.value })} />
              </Field>
              <ModelChoice label="思考模式" hint={!capabilities.thinking ? '服务预设未声明支持思考模式，请联系管理员配置。' : undefined}
                value={entry.thinking} disabled={busy || !capabilities.thinking}
                options={THINKING_OPTIONS} change={thinking => changeEntry(entry.localKey, { thinking })} />
              <ModelChoice label="思考强度" hint={!supportsReasoningEffort ? '服务预设未声明支持思考强度，请联系管理员配置。' : undefined}
                value={entry.reasoningEffort} change={reasoningEffort => changeEntry(entry.localKey, { reasoningEffort })}
                disabled={busy || (capabilities.thinking && entry.thinking === 'disabled') || !supportsReasoningEffort}
                options={REASONING_OPTIONS.map(option => ({ ...option,
                  disabled: option.value !== 'auto' && !capabilities.reasoningEfforts.includes(option.value),
                }))} />
              <Field label="总输出上限" error={errors[`${entry.localKey}.maxTokens`]}>
                <input value={entry.maxTokens} disabled={busy} inputMode="numeric" autoComplete="off" spellCheck={false} placeholder={`默认（1–${outputLimit}）`} onChange={event => changeEntry(entry.localKey, { maxTokens: event.target.value })} />
              </Field>
            </div>
            <div className="ai-model-entry__test">
              <button type="button" className="button button--secondary button--small" disabled={busy || testingKey !== null} onClick={() => void testEntry(entry)}>
                {testingKey === entry.localKey ? <LoaderCircle className="spin" size={14} /> : <PlugZap size={14} />}
                {testingKey === entry.localKey ? '正在检测…' : '测试连接'}
              </button>
              {testResult && <span className={testResult.ok ? 'ai-test-result ai-test-result--ok' : 'ai-test-result ai-test-result--error'} role={testResult.ok ? 'status' : 'alert'}>{testResult.message}</span>}
            </div>
            {unavailable && <p className="form-error">此预设已禁用或删除，该条目暂时不会参与调用。</p>}
            </CompactGroup>
          </li>;
        })}</ol>}
      {saveError && <p className="form-error" role="alert">{saveError}</p>}
      <div className="ai-settings__footer">
        <span>最多配置 {MAX_AI_MODEL_ENTRIES} 条，调用失败时将按顺序切换下一条。</span>
        <div className="button-row">
          <button type="submit" className="button button--primary" disabled={busy}>{busy ? <LoaderCircle className="spin" size={16} /> : null}{busy ? '正在保存…' : '保存 AI 设置'}</button>
        </div>
      </div>
    </form>}
  </section>;
}
