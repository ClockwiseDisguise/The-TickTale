import { useCallback, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { LoadingDots } from '../../shared/ui/LoadingDots';
import type { AdmissionPluginStatus } from '@ticktale/protocol';
import { EmptyState } from '../../shared/ui/EmptyState';
import { Modal } from '../../shared/ui/Modal';
import { notify } from '../../shared/ui/useToast';
import { HttpFailure } from '../../shared/network';
import { listAdmissionPlugins, updateAdmissionPlugin, updateCaptchaSettings } from './remoteTransport';
import { InvitationTimestamp as Timestamp, invitationPerson } from './InvitationDetails';
import { useAdminList } from './useAdminList';

function actionErrorMessage(error: unknown) {
  if (!(error instanceof HttpFailure)) return '操作未完成，请检查网络后重试。';
  if (error.code === 'admission-plugin-not-found') return '该插件已不在白名单内，请关闭弹窗并刷新列表。';
  return '操作未完成，请重试。';
}

/** 字段与链接参数由插件实现决定，后台只展示不改写；增删插件只能改白名单并重启。 */
function fieldSummary(plugin: AdmissionPluginStatus) {
  if (plugin.fields.length === 0) return '无需填写凭据';
  return plugin.fields.map(field => `${field.label}${field.required ? '（必填）' : '（选填）'}`).join('、');
}

function linkSummary(plugin: AdmissionPluginStatus) {
  const link = plugin.linkParam;
  if (!link) return null;
  const target = plugin.fields.find(field => field.name === link.field)?.label ?? link.field;
  return `注册链接参数 ${link.param} → 预填「${target}」`;
}

/** manage 决定哪些插件行给出管理入口；只有登记了管理页的插件才出现在 ids 里。 */
export function AdmissionPlugins({ manage }: { manage?: { ids: readonly string[]; onOpen(pluginId: string): void } } = {}) {
  const [pending, setPending] = useState<AdmissionPluginStatus | null>(null);
  const [confirmCaptchaOff, setConfirmCaptchaOff] = useState(false);
  const closeConfirmation = useCallback(() => { setPending(null); setConfirmCaptchaOff(false); }, []);
  const { items: settings, setItems: setSettings, busy, loading, loadError, refresh, write } =
    useAdminList(listAdmissionPlugins, '暂时无法读取准入设置，请重试。', closeConfirmation);
  const plugins = settings?.plugins;
  const captchaEnabled = settings?.captchaEnabled;

  function toggleCaptcha(enabled: boolean) {
    return write(() => updateCaptchaSettings(enabled), result => {
      setSettings(current => current && { ...current, captchaEnabled: result.enabled });
      closeConfirmation();
      notify(result.enabled ? '图形验证码已开启。' : '图形验证码已关闭。', 'success');
    }, error => notify(actionErrorMessage(error), 'error'));
  }

  function toggle(plugin: AdmissionPluginStatus, enabled: boolean) {
    return write(() => updateAdmissionPlugin(plugin.id, enabled), ({ plugin: updated }) => {
      // 先按 PATCH 结果就地更新：随后的整表重取若失败，列表显示的也已是新状态，不会与成功提示矛盾。
      setSettings(current => current && { ...current, plugins: current.plugins.map(item => item.id === updated.id ? updated : item) });
      closeConfirmation();
      notify(enabled
        ? `准入插件「${updated.title}」已启用，注册页立即提供该通道。`
        : `准入插件「${updated.title}」已停用，注册页不再提供该通道。`, 'success');
    }, error => notify(actionErrorMessage(error), 'error'));
  }

  const actionsDisabled = busy || loading || !!loadError;
  // 停用最后一个启用中的插件等于关闭注册：照样弹确认，但不做拦截。
  const closesRegistration = pending !== null && pending.enabled && (plugins ?? []).filter(plugin => plugin.enabled).length <= 1;
  return <>
    <div className="invitation-toolbar">
      <div><h2>注册准入</h2><p className="muted">验证码和注册方式可单独开关。修改注册插件白名单需调整环境变量并重启服务。</p></div>
      <div className="admin-row-actions">
        <button type="button" className="button button--ghost refresh-button" disabled={busy || loading} aria-busy={loading} onClick={refresh}><RefreshCw className={loading ? 'spin' : undefined} size={16} />刷新列表</button>
      </div>
    </div>
    {!plugins && !loadError && <LoadingDots label="正在读取准入设置…" />}
    {loadError && <div className="records-message" role="alert"><p>{loadError}</p><button type="button" className="button button--secondary" onClick={refresh}>重新加载</button></div>}
    {captchaEnabled !== undefined && <div className="admin-filters settings-inline-row">
      <div className="admin-row-main">
        <strong><span id="admin-captcha-title">图形验证码</span><span className="admin-status">{captchaEnabled ? '已开启' : '已关闭'}</span></strong>
        <span id="admin-captcha-description">开启后，登录和注册都需要填写验证码。修改后立即生效。</span>
      </div>
      <button type="button" className="settings-switch" role="switch" aria-checked={captchaEnabled}
        aria-labelledby="admin-captcha-title" aria-describedby="admin-captcha-description" disabled={actionsDisabled}
        onClick={() => captchaEnabled ? setConfirmCaptchaOff(true) : void toggleCaptcha(true)}>
        <span className="settings-switch__track" aria-hidden="true"><span className="settings-switch__thumb" /></span>
      </button>
    </div>}
    {plugins && (plugins.length === 0
      ? <EmptyState title="未配置准入插件（TICKTALE_REGISTRATION_PLUGINS 为空），当前注册关闭" description="白名单由环境变量决定，修改后需要重启服务；后台只能在已装配的插件之间切换开关。" />
      : <div className="admin-table-wrap" role="region" aria-label="准入插件列表，支持横向滚动" tabIndex={0}>
        <table className="admin-table" aria-label="准入插件列表" aria-busy={loading}>
          <thead><tr><th scope="col">名称</th><th scope="col">插件 id</th><th scope="col">版本</th><th scope="col">状态</th><th scope="col">最近修改</th><th scope="col">只读字段</th><th scope="col" className="admin-table__actions">操作</th></tr></thead>
          <tbody>{plugins.map(plugin => {
            const link = linkSummary(plugin);
            return <tr key={plugin.id}>
              <td className="admin-table__primary">{plugin.title}</td>
              <td className="admin-table__muted admin-table__plugin-id">{plugin.id}</td>
              <td className="admin-table__nowrap">{plugin.version}</td>
              <td className="admin-table__nowrap"><span className={`admin-badge ${plugin.enabled ? 'admin-badge--ok' : 'admin-badge--muted'}`}>{plugin.enabled ? '启用' : '停用'}</span></td>
              <td>{plugin.updatedAt === null
                ? <span className="admin-table__muted">未修改</span>
                : <div><Timestamp value={plugin.updatedAt} />{plugin.updatedBy && <div className="admin-table__muted">操作人 {invitationPerson(plugin.updatedByProfile)}</div>}</div>}</td>
              <td className="admin-table__fields"><div>{fieldSummary(plugin)}</div>{link && <div className="admin-table__muted">{link}</div>}</td>
              <td className="admin-table__actions"><div className="admin-table__row-actions">
                {manage?.ids.includes(plugin.id) && <button type="button" className="button button--ghost" onClick={() => manage.onOpen(plugin.id)}>管理</button>}
                {plugin.enabled
                  ? <button type="button" className="button button--danger" disabled={actionsDisabled} onClick={() => setPending(plugin)}>停用</button>
                  : <button type="button" className="button button--secondary" disabled={actionsDisabled} onClick={() => setPending(plugin)}>启用</button>}
              </div></td>
            </tr>;
          })}</tbody>
        </table>
      </div>)}
    {confirmCaptchaOff && <Modal title="关闭图形验证码？" dismissible={!busy} onClose={closeConfirmation}
      footer={<><button type="button" className="button button--ghost" disabled={busy} onClick={closeConfirmation}>取消</button>
        <button type="button" className="button button--danger" disabled={busy} onClick={() => void toggleCaptcha(false)}>{busy ? '正在关闭…' : '确认关闭'}</button></>}>
      <p>关闭后，全站登录和注册都无需填写图形验证码，自动化登录和批量注册的风险会增加。</p>
      <p className="muted">注册方式和请求频率限制保持不变。</p>
    </Modal>}
    {pending && <Modal
      title={`确认${pending.enabled ? '停用' : '启用'}「${pending.title}」？`}
      dismissible={!busy}
      onClose={() => { if (!busy) setPending(null); }}
      footer={<><button type="button" className="button button--ghost" disabled={busy} onClick={() => setPending(null)}>取消</button><button type="button" className={`button ${pending.enabled ? 'button--danger' : 'button--primary'}`} disabled={busy} onClick={() => void toggle(pending, !pending.enabled)}>{busy ? '正在处理…' : pending.enabled ? '确认停用' : '确认启用'}</button></>}
    >
      {pending.enabled ? <>
        <p>停用「{pending.title}」后，该通道将立即从注册页消失；全部停用等于关闭注册。</p>
        {closesRegistration && <p>这是最后一个启用中的准入插件，停用后注册将完全关闭，直到重新启用任一插件。</p>}
        <p className="muted">停用不影响已注册账号，也不撤销已发出的邀请码；重新启用即可恢复。</p>
      </> : <>
        <p>启用「{pending.title}」后，该通道将立即出现在注册页，满足其凭据要求的人都可以注册。</p>
        {pending.id === 'open' && <p>启用公开注册等于向公网开放注册，任何人都可以直接注册。{captchaEnabled === false && '当前图形验证码已关闭。'}</p>}
        <p className="muted">启用只影响新的注册，不影响已注册账号；停用即可恢复原状。</p>
      </>}
    </Modal>}
  </>;
}
