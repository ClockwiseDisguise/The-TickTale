import { useEffect, useRef, useState } from 'react';
import { LoaderCircle, PlugZap, RefreshCw, Search, Sparkles } from 'lucide-react';
import {
  MAX_AI_API_KEY_LENGTH, MAX_AI_MODEL_LENGTH, MAX_AI_OUTPUT_TOKENS,
  type AdminAccountDto, type AdminAiPresetDto, type AdminAiTrialAccountDto, type AdminAiTrialOverviewDto,
  type AiReasoningEffort, type AiSettingsTestFailure,
} from '@ticktale/protocol';
import { HttpFailure } from '../../shared/network';
import { EmptyState } from '../../shared/ui/EmptyState';
import { Field } from '../../shared/ui/Field';
import { LoadingDots } from '../../shared/ui/LoadingDots';
import { Modal } from '../../shared/ui/Modal';
import { PasswordInput } from '../../shared/ui/PasswordInput';
import { notify } from '../../shared/ui/useToast';
import {
  adjustAccountAiTrial, getAiTrialOverview, listAccounts, listAiPresets, testAiTrialConfig, updateAiTrialConfig,
} from './remoteTransport';

function formatTokens(n: number) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

function formatResetTime(ts: number) {
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(ts);
}

function testFailureMessage(reason: AiSettingsTestFailure, status?: number) {
  if (reason === 'timeout') return '连接超时，请检查服务地址或稍后重试。';
  if (reason === 'network') return '无法连接到模型服务，请检查地址与网络。';
  if (reason === 'invalid-response') return '模型服务已响应，但返回内容不符合预期。';
  if (reason === 'http') {
    if (status === 401 || status === 403) return 'API Key 无效或无权访问该模型。';
    if (status === 402) return '模型账户余额不足或额度已用完（HTTP 402）。';
    if (status === 404) return '请求地址或模型不存在（HTTP 404）。';
    if (status === 429) return '模型服务限流，请稍后重试。';
    return `模型服务返回 HTTP ${status ?? '错误'}。`;
  }
  return '配置不完整，请检查服务预设、模型 ID 与 API Key。';
}

export function AiTrial() {
  const [overview, setOverview] = useState<AdminAiTrialOverviewDto | null>(null);
  const [presets, setPresets] = useState<AdminAiPresetDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [revision, setRevision] = useState(0);

  // Form state
  const [enabled, setEnabled] = useState(false);
  const [presetId, setPresetId] = useState('');
  const [model, setModel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [thinking, setThinking] = useState<'auto' | 'enabled' | 'disabled'>('auto');
  const [reasoningEffort, setReasoningEffort] = useState<AiReasoningEffort>('auto');
  const [maxTokens, setMaxTokens] = useState('');
  const [defaultAccountQuota, setDefaultAccountQuota] = useState('250');
  const [dailySiteLimit, setDailySiteLimit] = useState('3000');
  const [maxAiSeats, setMaxAiSeats] = useState('0');
  const [saveError, setSaveError] = useState('');
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  // Account search & adjust modal
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<AdminAccountDto[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [editingAccount, setEditingAccount] = useState<{
    accountId: string;
    username: string;
    displayName: string;
    usedRequests: number;
    bonusRequests: number;
    disabled: boolean;
  } | null>(null);
  const [bonusInput, setBonusInput] = useState('0');
  const [disabledInput, setDisabledInput] = useState(false);
  const [resetUsedInput, setResetUsedInput] = useState(false);
  const [adjustBusy, setAdjustBusy] = useState(false);
  const writing = useRef(false);

  function hydrateForm(data: AdminAiTrialOverviewDto) {
    setEnabled(data.config.enabled);
    setPresetId(data.config.presetId ?? '');
    setModel(data.config.model);
    setApiKey('');
    setThinking(data.config.thinking);
    setReasoningEffort(data.config.reasoningEffort);
    setMaxTokens(data.config.maxTokens == null ? '' : String(data.config.maxTokens));
    setDefaultAccountQuota(String(data.config.defaultAccountQuota));
    setDailySiteLimit(String(data.config.dailySiteLimit));
    setMaxAiSeats(String(data.config.maxAiSeats));
    setSaveError('');
    setTestResult(null);
  }

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError('');
    void Promise.all([getAiTrialOverview(), listAiPresets()]).then(([data, presetList]) => {
      if (!active) return;
      setOverview(data);
      setPresets(presetList.presets.filter(item => item.disabledAt === null));
      hydrateForm(data);
      setLoading(false);
    }, error => {
      if (!active) return;
      setLoadError(error instanceof HttpFailure && error.status === 403
        ? '管理权限已失效，请重新登录管理员账号。'
        : '暂时无法读取体验额度配置，请重试。');
      setLoading(false);
    });
    return () => { active = false; };
  }, [revision]);

  async function runTest() {
    if (testing || busy) return;
    if (!presetId) { setTestResult({ ok: false, message: '请先选择服务预设。' }); return; }
    if (!model.trim()) { setTestResult({ ok: false, message: '请输入模型 ID。' }); return; }
    const needsKey = !overview?.config.hasKey || presetId !== (overview.config.presetId ?? '');
    if (needsKey && !apiKey.trim()) { setTestResult({ ok: false, message: '请先填写 API Key。' }); return; }
    setTesting(true);
    setTestResult(null);
    try {
      const response = await testAiTrialConfig({
        presetId,
        model: model.trim(),
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        thinking,
        reasoningEffort,
        maxTokens: maxTokens.trim() ? Number(maxTokens.trim()) : null,
      });
      setTestResult(response.ok
        ? { ok: true, message: `连接成功，耗时 ${response.latencyMs} ms。` }
        : { ok: false, message: testFailureMessage(response.reason, response.status) });
    } catch (error) {
      setTestResult({ ok: false, message: error instanceof HttpFailure ? error.message : '测试连接失败，请重试。' });
    } finally {
      setTesting(false);
    }
  }

  async function saveConfig() {
    if (writing.current) return;
    const quota = Number(defaultAccountQuota.trim());
    const daily = Number(dailySiteLimit.trim());
    const maxSeats = Number(maxAiSeats.trim());
    const parsedMaxTokens = maxTokens.trim() ? Number(maxTokens.trim()) : null;
    if (!Number.isInteger(quota) || quota < 0 || !Number.isInteger(daily) || daily < 0 || !Number.isInteger(maxSeats) || maxSeats < 0) {
      setSaveError('默认额度、全站日上限与单房最大 AI 席位必须为非负整数。');
      return;
    }
    if (parsedMaxTokens !== null && (!Number.isInteger(parsedMaxTokens) || parsedMaxTokens < 1 || parsedMaxTokens > MAX_AI_OUTPUT_TOKENS)) {
      setSaveError(`总输出上限须为 1–${MAX_AI_OUTPUT_TOKENS} 的整数或留空。`);
      return;
    }
    if (enabled && (!presetId || !model.trim())) {
      setSaveError('开启平台免费体验前，请选择服务预设并填写英文模型 ID。');
      return;
    }
    const needsKey = enabled && (!overview?.config.hasKey || presetId !== (overview.config.presetId ?? ''));
    if (needsKey && !apiKey.trim()) {
      setSaveError('开启体验通道或更换预设后，必须填写平台体验 API Key。');
      return;
    }

    writing.current = true;
    setBusy(true);
    setSaveError('');
    try {
      const updated = await updateAiTrialConfig({
        enabled,
        presetId: presetId || null,
        model: model.trim(),
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        thinking,
        reasoningEffort,
        maxTokens: parsedMaxTokens,
        defaultAccountQuota: quota,
        dailySiteLimit: daily,
        maxAiSeats: maxSeats,
      });
      setOverview(updated);
      hydrateForm(updated);
      notify('平台体验额度配置已保存。', 'success');
    } catch (error) {
      if (error instanceof HttpFailure && error.code === 'ai-settings-unavailable') {
        setSaveError('服务端未设置 TICKTALE_AI_CREDENTIAL_KEY 主密钥，无法加密保存 API Key。');
      } else {
        setSaveError(error instanceof HttpFailure ? error.message : '保存失败，请重试。');
      }
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  async function searchAccount() {
    const q = searchQuery.trim();
    if (!q || searching) return;
    setSearching(true);
    try {
      const result = await listAccounts({ query: q, limit: 10, offset: 0 });
      setSearchResults(result.accounts);
    } catch {
      notify('搜索账号失败，请重试。', 'error');
    } finally {
      setSearching(false);
    }
  }

  function openAccountEditor(row: {
    accountId: string;
    username: string;
    displayName: string;
    usedRequests: number;
    bonusRequests: number;
    disabled: boolean;
  }) {
    const baseQuota = overview?.config.defaultAccountQuota ?? 0;
    setEditingAccount(row);
    setBonusInput(String(Math.max(0, baseQuota + row.bonusRequests)));
    setDisabledInput(row.disabled);
    setResetUsedInput(false);
  }

  function openEditorForAccount(account: AdminAccountDto) {
    const existing = overview?.accounts.find(item => item.accountId === account.id);
    openAccountEditor({
      accountId: account.id,
      username: account.username,
      displayName: account.displayName,
      usedRequests: existing?.usedRequests ?? 0,
      bonusRequests: existing?.bonusRequests ?? 0,
      disabled: existing?.disabled ?? false,
    });
  }

  async function saveAccountAdjustment() {
    if (!editingAccount || !overview || adjustBusy) return;
    const totalQuota = Number(bonusInput.trim());
    if (!Number.isInteger(totalQuota) || totalQuota < 0 || totalQuota > 1_000_000) {
      notify('账号总额度必须为 0–1000000 之间的整数。', 'error');
      return;
    }
    const bonus = totalQuota - overview.config.defaultAccountQuota;
    if (bonus < -1_000_000 || bonus > 1_000_000) {
      notify('调整幅度超出允许范围。', 'error');
      return;
    }
    setAdjustBusy(true);
    try {
      await adjustAccountAiTrial(editingAccount.accountId, {
        bonusRequests: bonus,
        disabled: disabledInput,
        ...(resetUsedInput ? { resetUsed: true } : {}),
      });
      setEditingAccount(null);
      notify(`已将「${editingAccount.displayName}」的体验总额度设为 ${totalQuota} 次。`, 'success');
      setRevision(v => v + 1);
    } catch (error) {
      notify(error instanceof HttpFailure ? error.message : '更新账号额度失败，请重试。', 'error');
    } finally {
      setAdjustBusy(false);
    }
  }

  if (loading && !overview) return <LoadingDots label="正在读取体验额度…" />;
  if (loadError) {
    return <div className="records-message" role="alert"><p>{loadError}</p><button type="button" className="button button--secondary" onClick={() => setRevision(v => v + 1)}>重新加载</button></div>;
  }
  if (!overview) return null;

  const selectedPreset = presets.find(item => item.id === presetId);
  const todayTokens = overview.today.inputTokens + overview.today.outputTokens;
  const totalTokens = overview.totals.inputTokens + overview.totals.outputTokens;

  return <div className="admin-trial">
    <div className="invitation-toolbar">
      <div>
        <h2><Sparkles size={18} aria-hidden="true" /> 平台免费体验额度</h2>
        <p className="muted">托管官方体验模型与额度上限，新用户可零配置直接体验 AI 说书人与 AI 玩家；全站日上限每天北京时间 04:00 自动刷新。</p>
      </div>
      <div className="admin-row-actions">
        <button type="button" className="button button--ghost refresh-button" disabled={busy || loading} onClick={() => setRevision(v => v + 1)}>
          <RefreshCw className={loading ? 'spin' : undefined} size={16} />刷新
        </button>
      </div>
    </div>

    <div className="trial-stats-grid">
      <div className="trial-stat-card">
        <span>今日全站调用（{overview.today.periodKey}）</span>
        <strong>{overview.today.usedRequests} / {overview.today.dailySiteLimit}</strong>
        <small>下次刷新：{formatResetTime(overview.today.nextResetAt)}（UTC+8 04:00）</small>
      </div>
      <div className="trial-stat-card">
        <span>今日消耗 Token</span>
        <strong>{formatTokens(todayTokens)}</strong>
        <small>输入 {formatTokens(overview.today.inputTokens)}（缓存 {formatTokens(overview.today.cachedTokens)}）· 输出 {formatTokens(overview.today.outputTokens)}</small>
      </div>
      <div className="trial-stat-card">
        <span>历史累计调用</span>
        <strong>{overview.totals.usedRequests} 次</strong>
        <small>累计 Token：{formatTokens(totalTokens)}（输出 {formatTokens(overview.totals.outputTokens)}）</small>
      </div>
    </div>

    <form className="trial-config-card" onSubmit={event => { event.preventDefault(); void saveConfig(); }}>
      <div className="trial-config-card__header">
        <h3>体验通道与额度策略</h3>
        <label className="trial-switch">
          <input type="checkbox" checked={enabled} disabled={busy} onChange={event => { setEnabled(event.target.checked); setSaveError(''); }} />
          <span>{enabled ? '已开启平台免费体验' : '已暂停平台免费体验'}</span>
        </label>
      </div>

      <div className="trial-config-grid">
        <Field label="服务预设" hint={selectedPreset ? selectedPreset.baseUrl : '请先在「AI 预设」中添加可用的模型服务。'}>
          <select value={presetId} disabled={busy} onChange={event => { setPresetId(event.target.value); setSaveError(''); setTestResult(null); }}>
            <option value="">请选择服务预设</option>
            {presets.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </Field>
        <Field label="模型名（英文 ID）" hint="例如 gpt-4.1-mini、gpt-4o-mini、deepseek-chat。">
          <input value={model} disabled={busy} maxLength={MAX_AI_MODEL_LENGTH} autoComplete="off" spellCheck={false} placeholder="gpt-4.1-mini"
            onChange={event => { setModel(event.target.value); setSaveError(''); setTestResult(null); }} />
        </Field>
        <Field label="平台体验 API Key" hint={overview.config.hasKey && presetId === (overview.config.presetId ?? '') ? '已加密保存，留空沿用当前 Key；填写新值则替换。' : '使用服务端主密钥加密保存，页面不展示明文。'}>
          <PasswordInput value={apiKey} disabled={busy} maxLength={MAX_AI_API_KEY_LENGTH} autoComplete="new-password" spellCheck={false}
            placeholder={overview.config.hasKey && presetId === (overview.config.presetId ?? '') ? '留空沿用已保存 Key' : '输入平台体验 API Key'}
            onChange={event => { setApiKey(event.target.value); setSaveError(''); setTestResult(null); }} />
        </Field>
        <Field label="单账号默认额度（次）" hint="所有账号默认享有的免费调用次数（如 250 次）。">
          <input inputMode="numeric" value={defaultAccountQuota} disabled={busy} onChange={event => setDefaultAccountQuota(event.target.value)} />
        </Field>
        <Field label="全站每日上限（次）" hint="每天北京时间 04:00 刷新，触顶自动暂停当日免费通道。">
          <input inputMode="numeric" value={dailySiteLimit} disabled={busy} onChange={event => setDailySiteLimit(event.target.value)} />
        </Field>
        <Field label="单房最大 AI 席位" hint="0 表示不限制人数；填正整数则限制免费体验单房 AI 数量。">
          <input inputMode="numeric" value={maxAiSeats} disabled={busy} onChange={event => setMaxAiSeats(event.target.value)} />
        </Field>
        <Field label="思考模式">
          <select value={thinking} disabled={busy} onChange={event => setThinking(event.target.value as 'auto' | 'enabled' | 'disabled')}>
            <option value="auto">跟随默认</option>
            <option value="enabled">开启</option>
            <option value="disabled">关闭</option>
          </select>
        </Field>
        <Field label="思考强度">
          <select value={reasoningEffort} disabled={busy} onChange={event => setReasoningEffort(event.target.value as AiReasoningEffort)}>
            <option value="auto">跟随默认</option>
            <option value="low">低</option>
            <option value="high">高</option>
            <option value="max">最大</option>
          </select>
        </Field>
        <Field label="总输出上限" hint="留空使用默认上限。">
          <input inputMode="numeric" value={maxTokens} disabled={busy} placeholder="默认" onChange={event => setMaxTokens(event.target.value)} />
        </Field>
      </div>

      {saveError && <p className="form-error" role="alert">{saveError}</p>}

      <div className="trial-config-card__footer">
        <div className="trial-test-row">
          <button type="button" className="button button--secondary button--small" disabled={busy || testing} onClick={() => void runTest()}>
            {testing ? <LoaderCircle className="spin" size={14} /> : <PlugZap size={14} />}
            {testing ? '正在检测…' : '测试连接'}
          </button>
          {testResult && <span className={testResult.ok ? 'ai-test-result ai-test-result--ok' : 'ai-test-result ai-test-result--error'}>{testResult.message}</span>}
        </div>
        <button type="submit" className="button button--primary" disabled={busy}>
          {busy ? '正在保存…' : '保存体验配置'}
        </button>
      </div>
    </form>

    <section className="trial-accounts-section">
      <div className="trial-accounts-section__header">
        <div>
          <h3>账号额度管理</h3>
          <p className="muted">搜索任意账号可单独追加赠送次数（如给种子用户 +500）、重置已用次数或禁用其免费资格。</p>
        </div>
        <form className="admin-search" onSubmit={event => { event.preventDefault(); void searchAccount(); }}>
          <input type="search" maxLength={64} placeholder="按用户名或昵称搜索账号" value={searchQuery} onChange={event => setSearchQuery(event.target.value)} />
          <button type="submit" className="button button--secondary" disabled={searching}><Search size={16} />搜索</button>
        </form>
      </div>

      {searchResults && <div className="trial-search-results">
        {searchResults.length === 0
          ? <p className="muted">未找到匹配的账号。</p>
          : <ul>{searchResults.map(acc => <li key={acc.id}>
            <span><strong>{acc.displayName}</strong> <small className="muted">@{acc.username}</small></span>
            <button type="button" className="button button--secondary button--small" onClick={() => openEditorForAccount(acc)}>调整体验额度</button>
          </li>)}</ul>}
      </div>}

      {overview.accounts.length === 0
        ? <EmptyState title="暂无账号使用记录" description="当玩家使用免费体验或管理员单独调整某账号额度后，会显示在这里。" />
        : <div className="admin-table-wrap" role="region" aria-label="体验额度账号列表" tabIndex={0}>
          <table className="admin-table">
            <thead>
              <tr>
                <th scope="col">账号</th>
                <th scope="col">当前模式</th>
                <th scope="col">已用 / 总额度</th>
                <th scope="col">额外赠送</th>
                <th scope="col">累计 Token</th>
                <th scope="col">状态</th>
                <th scope="col" className="admin-table__actions">操作</th>
              </tr>
            </thead>
            <tbody>
              {overview.accounts.map((row: AdminAiTrialAccountDto) => <tr key={row.accountId}>
                <td><span className="admin-table__primary">{row.displayName}</span> <span className="admin-table__muted">@{row.username}</span></td>
                <td className="admin-table__nowrap">{row.mode === 'trial' ? '免费体验' : row.mode === 'personal' ? '个人配置' : '自动'}</td>
                <td className="admin-table__nowrap"><strong>{row.usedRequests}</strong> / {row.effectiveQuota}（剩 {row.remainingRequests}）</td>
                <td className="admin-table__nowrap">{row.bonusRequests > 0 ? `+${row.bonusRequests}` : row.bonusRequests}</td>
                <td className="admin-table__nowrap">{formatTokens(row.inputTokens + row.outputTokens)}</td>
                <td className="admin-table__nowrap"><span className={`admin-badge ${row.disabled ? 'admin-badge--muted' : 'admin-badge--ok'}`}>{row.disabled ? '已禁用' : '正常'}</span></td>
                <td className="admin-table__actions">
                  <button type="button" className="button button--ghost" onClick={() => openAccountEditor(row)}>调整额度</button>
                </td>
              </tr>)}
            </tbody>
          </table>
        </div>}
    </section>

    {editingAccount && (() => {
      const parsedTotal = Number(bonusInput.trim());
      const validTotal = bonusInput.trim() !== '' && Number.isInteger(parsedTotal) && parsedTotal >= 0;
      const previewDelta = validTotal ? parsedTotal - overview.config.defaultAccountQuota : null;
      const previewUsed = resetUsedInput ? 0 : editingAccount.usedRequests;
      const previewRemaining = validTotal ? Math.max(0, parsedTotal - previewUsed) : null;
      return <Modal
        title={`调整「${editingAccount.displayName}」的体验额度`}
        dismissible={!adjustBusy}
        onClose={() => setEditingAccount(null)}
        footer={<>
          <button type="button" className="button button--ghost" disabled={adjustBusy} onClick={() => setEditingAccount(null)}>取消</button>
          <button type="button" className="button button--primary" disabled={adjustBusy} onClick={() => void saveAccountAdjustment()}>{adjustBusy ? '正在保存…' : '保存调整'}</button>
        </>}>
        <div className="form-grid">
          <p className="muted">@{editingAccount.username} · 当前已用 {editingAccount.usedRequests} 次 · 全站默认额度 {overview.config.defaultAccountQuota} 次。</p>
          <Field label="该账号总额度（次）" hint={validTotal && previewDelta !== null && previewRemaining !== null
            ? `相对默认额度 ${previewDelta >= 0 ? `+${previewDelta}` : previewDelta} 次；保存后剩余 ${previewRemaining} 次。`
            : '直接填写该账号可使用的体验总次数（≥ 0 的整数）。'}>
            <input inputMode="numeric" value={bonusInput} disabled={adjustBusy} onChange={event => setBonusInput(event.target.value)} />
          </Field>
          <label className="trial-checkbox">
            <input type="checkbox" checked={resetUsedInput} disabled={adjustBusy} onChange={event => setResetUsedInput(event.target.checked)} />
            <span>将已用次数清零（当前已用 {editingAccount.usedRequests} 次）</span>
          </label>
          <label className="trial-checkbox">
            <input type="checkbox" checked={disabledInput} disabled={adjustBusy} onChange={event => setDisabledInput(event.target.checked)} />
            <span>禁用该账号的平台免费体验资格</span>
          </label>
        </div>
      </Modal>;
    })()}
  </div>;
}
