import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { LoadingDots } from '../../shared/ui/LoadingDots';
import { Check, Copy, LoaderCircle, Plus, RefreshCw } from 'lucide-react';
import type { CreateInvitationCodeRequest, InvitationCodeDto, InvitationCodeListResponse } from '@ticktale/protocol';
import { EmptyState } from '../../shared/ui/EmptyState';
import { Field } from '../../shared/ui/Field';
import { Modal } from '../../shared/ui/Modal';
import { notify } from '../../shared/ui/useToast';
import { HttpFailure } from '../../shared/network';
import { isOffset, useViewState } from '../../shared/pageState';
import { createInvitationCode, listInvitationCodes, revokeInvitationCode } from './remoteTransport';
import { InvitationTimestamp as Timestamp, invitationPerson } from './InvitationDetails';

const kinds = { usage: '限次数', time: '限时间', permanent: '永久' };
function localDate(value: number) {
  const date = new Date(value);
  return new Date(value - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
function status(row: InvitationCodeDto) {
  return row.revokedAt !== null ? '已撤销' : row.expiresAt !== null && row.expiresAt <= Date.now() ? '已过期' : row.maxUses !== null && row.usedCount >= row.maxUses ? '已用完' : '可使用';
}
function message(error: unknown, fallback: string) {
  return error instanceof HttpFailure && error.status === 403 ? '管理权限已失效，请重新登录管理员账号。' : fallback;
}
export function InvitationCodes({ actions }: { actions?: ReactNode }) {
  const limitId = useId();
  const limitHintId = useId();
  const [kind, setKind] = useState<InvitationCodeDto['kind']>('usage');
  const [uses, setUses] = useState('1');
  const [expiry, setExpiry] = useState(() => localDate(Date.now() + 7 * 86400000));
  const [loadedPage, setPage] = useState<{ offset: number; data: InvitationCodeListResponse } | null>(null);
  const [loading, setLoading] = useState(true);
  const [offset, setOffset] = useViewState('invitations.offset', 0, isOffset);
  const page = loadedPage?.offset === offset ? loadedPage.data : null;
  const [revision, setRevision] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [created, setCreated] = useState<InvitationCodeDto | null>(null);
  const [target, setTarget] = useState<InvitationCodeDto | null>(null);
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const loadSequence = useRef(0);
  const permissionEpoch = useRef(0);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'manual'>('idle');
  const copySequence = useRef(0);
  const linkInput = useRef<HTMLInputElement>(null);
  function clearForbiddenData(failure: unknown) {
    if (!(failure instanceof HttpFailure) || failure.status !== 403) return false;
    loadSequence.current++;
    permissionEpoch.current++;
    setPage(null);
    clearCreated();
    setTarget(null);
    setError('');
    setLoadError(message(failure, ''));
    setLoading(false);
    return true;
  }
  useEffect(() => () => { copySequence.current++; }, []);
  useEffect(() => {
    let active = true; setLoading(true); setLoadError('');
    const sequence = ++loadSequence.current;
    setPage(current => current?.offset === offset ? current : null);
    void listInvitationCodes({ offset, limit: 20 }).then(data => {
      if (!active || sequence !== loadSequence.current) return;
      if (offset > 0 && offset >= data.total) { setPage(null); setOffset(Math.max(0, Math.floor((data.total - 1) / 20) * 20)); return; }
      setPage({ offset, data });
      setLoading(false);
    }, failure => {
      if (!active || sequence !== loadSequence.current) return;
      if (clearForbiddenData(failure)) return;
      setLoadError(message(failure, '暂时无法读取邀请码，请重试。'));
      setLoading(false);
    });
    return () => { active = false; };
  }, [offset, revision]);
  function clearCreated() { copySequence.current++; setCreated(null); setCopyState('idle'); }
  async function create() {
    if (writing.current) return;
    const maxUses = Number(uses); const expiresAt = new Date(expiry).getTime();
    if (kind === 'usage' && (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 10000)) { setError('可注册人数须为 1–10000 的整数。'); return; }
    if (kind === 'time' && (!Number.isSafeInteger(expiresAt) || expiresAt <= Date.now())) { setError('请选择未来的截止时间。'); return; }
    const input: CreateInvitationCodeRequest = kind === 'usage' ? { kind, maxUses } : kind === 'time' ? { kind, expiresAt } : { kind };
    const epoch = permissionEpoch.current;
    writing.current = true; setBusy(true); setError('');
    try {
      const { invitation } = await createInvitationCode(input);
      if (epoch !== permissionEpoch.current) return;
      copySequence.current++; setCreated(invitation); setCopyState('idle'); setOffset(0); setRevision(value => value + 1);
    } catch (failure) {
      if (epoch !== permissionEpoch.current) return;
      if (!clearForbiddenData(failure)) notify(message(failure, '邀请码未能生成，请重试。'), 'error');
    }
    finally { writing.current = false; setBusy(false); }
  }
  async function revoke() {
    if (!target || writing.current) return;
    const epoch = permissionEpoch.current;
    writing.current = true; setBusy(true); setError('');
    try {
      const { invitation } = await revokeInvitationCode(target.id);
      if (epoch !== permissionEpoch.current) return;
      if (created?.id === invitation.id) clearCreated();
      setTarget(null);
      notify(invitation.revokedAt !== null ? '邀请码已撤销，已注册的账号不受影响。' : '邀请已过期或状态已变化，请以最新记录为准。', invitation.revokedAt !== null ? 'success' : 'info');
      setRevision(value => value + 1);
    } catch (failure) {
      if (epoch !== permissionEpoch.current) return;
      if (!clearForbiddenData(failure)) notify(message(failure, '未能撤销邀请码，请重试。'), 'error');
    }
    finally { writing.current = false; setBusy(false); }
  }
  const link = created?.code ? `${location.origin}${location.pathname}#register?code=${created.code}` : '';
  async function copy() {
    const sequence = ++copySequence.current;
    try {
      await navigator.clipboard.writeText(link);
      if (sequence === copySequence.current) {
        setCopyState('copied');
        notify('邀请链接已复制。', 'success');
      }
    } catch {
      if (sequence === copySequence.current) {
        setCopyState('manual'); linkInput.current?.focus(); linkInput.current?.select();
        notify('无法自动复制，已选中链接，请手动复制。', 'info');
      }
    }
  }
  function statusBadge(value: string) {
    if (value === '可使用') return 'admin-badge admin-badge--ok';
    if (value === '已撤销' || value === '已过期') return 'admin-badge admin-badge--fail';
    return 'admin-badge admin-badge--muted';
  }
  return <>
    <div className="invitation-toolbar"><div><h2>邀请码管理</h2><p className="muted">选择邀请方式，生成邀请码并分享给受邀者。三类邀请都可随时撤销。</p></div>{actions && <div className="admin-row-actions">{actions}</div>}</div>
    <form className="invitation-create-form" noValidate onSubmit={event => { event.preventDefault(); void create(); }}>
      <div className="invitation-create-row">
        <fieldset className="invitation-kinds invitation-kinds--segmented" disabled={busy}>
          <legend>邀请类型</legend>
          <div className="invitation-kinds__group">
            {(Object.entries(kinds) as [InvitationCodeDto['kind'], string][]).map(([value, label]) => (
              <label key={value} className={kind === value ? 'is-selected' : undefined}>
                <input type="radio" className="sr-only" name="invitation-kind" aria-label={label} checked={kind === value} onChange={() => { setKind(value); setError(''); }} />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </fieldset>
        {kind !== 'permanent' && <div className="field invitation-limit-field">
          <label className="field__label" htmlFor={limitId}>{kind === 'usage' ? '可注册人数' : '截止时间'}</label>
          {kind === 'usage'
            ? <input id={limitId} aria-describedby={limitHintId} type="number" min="1" max="10000" step="1" value={uses} disabled={busy} onChange={event => { setUses(event.target.value); setError(''); }} />
            : <input id={limitId} aria-describedby={limitHintId} type="datetime-local" value={expiry} disabled={busy} onChange={event => { setExpiry(event.target.value); setError(''); }} />}
        </div>}
        <button type="submit" className="button button--primary" disabled={busy}>{busy ? <LoaderCircle className="spin" size={15} /> : <Plus size={15} />}{busy ? '正在处理…' : '生成邀请码'}</button>
      </div>
      <p id={limitHintId} className="field__hint invitation-create-hint">
        {kind === 'usage' ? '每成功注册一人消耗一次，用完后自动失效' : kind === 'time' ? '按当前设备时区显示，截止前不限注册人数' : '不限制注册人数和使用期限，直到管理员撤销。'}
      </p>
    </form>
    {error && !target && <p className="form-error" role="alert">{error}</p>}
    {created && <div className="invitation-created"><div className="invitation-created-heading"><strong>{kinds[created.kind]}邀请码已生成：{created.code}</strong><button type="button" className="button button--ghost" onClick={clearCreated}>收起链接</button></div>
      <p className="muted">受邀者可直接打开链接，也可在注册时填写邀请码。</p><div className="invitation-copy"><Field label="邀请链接"><input ref={linkInput} readOnly value={link} onFocus={event => event.currentTarget.select()} /></Field><button type="button" className="button button--secondary" onClick={() => void copy()}>{copyState === 'copied' ? <Check size={15} /> : <Copy size={15} />}{copyState === 'copied' ? '已复制' : '复制链接'}</button></div>
      </div>}
    <div className="invitation-list-heading"><h3>邀请码记录</h3><button type="button" className="button button--ghost refresh-button" disabled={busy || loading} aria-busy={loading} onClick={() => setRevision(value => value + 1)}><RefreshCw className={loading ? 'spin' : undefined} size={16} />刷新列表</button></div>
    {!page && !loadError && <LoadingDots label="正在读取邀请码…" />}
    {loadError && <div role="alert"><p>{loadError}</p><button type="button" className="button button--secondary" onClick={() => setRevision(value => value + 1)}>重新加载</button></div>}
    {page && <>{page.invitations.length === 0 ? <EmptyState title="还没有邀请码" description="选择邀请类型并生成邀请码。" /> : <div className="admin-table-wrap invitation-rows" role="region" aria-label="邀请码列表" tabIndex={0}>
      <table className="admin-table" aria-label="邀请码列表" aria-busy={loading}>
        <thead><tr><th scope="col">邀请码</th><th scope="col">状态</th><th scope="col">使用 / 有效期</th><th scope="col">创建与使用</th><th scope="col" className="admin-table__actions">操作</th></tr></thead>
        <tbody>{page.invitations.map(row => {
          const rowStatus = status(row);
          return <tr key={row.id}>
            <td className="admin-table__nowrap"><span className="admin-table__primary">{row.code}</span><div className="admin-table__muted">{kinds[row.kind]}</div></td>
            <td className="admin-table__nowrap"><span className={statusBadge(rowStatus)}>{rowStatus}</span></td>
            <td className="admin-table__nowrap">
              <div>{row.maxUses !== null ? `已注册 ${row.usedCount} / ${row.maxUses} 人` : `已注册 ${row.usedCount} 人`}</div>
              <div className="admin-table__muted">{row.expiresAt !== null ? <>截止于 <Timestamp value={row.expiresAt} /></> : row.kind === 'permanent' ? '长期有效' : '用完失效'}</div>
            </td>
            <td>
              <div>创建人：{invitationPerson(row.createdByProfile)}<span className="admin-table__muted"> · <Timestamp value={row.createdAt} /></span></div>
              {row.usedBy && <div className="admin-table__muted">使用人：{invitationPerson(row.usedByProfile)}{row.usedAt != null && <> · <Timestamp value={row.usedAt} /></>}</div>}
            </td>
            <td className="admin-table__actions">{row.revokedAt === null
              ? <button type="button" className="button button--danger" disabled={busy || loading || !!loadError} onClick={() => { setTarget(row); setError(''); }}>撤销邀请码</button>
              : <span className="admin-table__muted">—</span>}</td>
          </tr>;
        })}</tbody>
      </table>
    </div>}
      <nav className="pagination" aria-label="邀请码记录分页"><span>共 {page.total} 项</span><div><button type="button" className="button button--ghost" disabled={busy || loading || offset === 0} onClick={() => setOffset(value => Math.max(0, value - 20))}>上一页</button><button type="button" className="button button--ghost" disabled={busy || loading || offset + 20 >= page.total} onClick={() => setOffset(value => value + 20)}>下一页</button></div></nav></>}
    {target && <Modal title="确认撤销邀请码？" dismissible={!busy} onClose={() => setTarget(null)} footer={<><button type="button" className="button button--ghost" disabled={busy} onClick={() => setTarget(null)}>取消</button><button type="button" className="button button--danger" disabled={busy} onClick={() => void revoke()}>确认撤销</button></>}><p>撤销邀请码 {target.code} 后，受邀者无法再用它注册。已创建的账号不受影响。</p></Modal>}
  </>;
}
