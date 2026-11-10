import { useEffect, useId, useRef, useState } from 'react';
import { Check, Copy, LoaderCircle, Plus } from 'lucide-react';
import type { CreateInvitationCodeRequest, InvitationCodeDto, InvitationCodeListResponse } from '@ticktale/protocol';
import { EmptyState, Field, Modal } from '../../shared/ui';
import { HttpFailure } from '../../shared/network';
import { createInvitationCode, listInvitationCodes, revokeInvitationCode } from './remoteTransport';
import { InvitationTimestamp as Timestamp, invitationPerson } from './InvitationDetails';

const kinds = { usage: '限次数', time: '限时间', permanent: '永久' };
function localDate(value: number) {
  const date = new Date(value);
  return new Date(value - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
function status(row: InvitationCodeDto) {
  return row.usedAt != null ? '已使用' : row.revokedAt !== null ? '已撤销' : row.expiresAt !== null && row.expiresAt <= Date.now() ? '已过期' : row.maxUses !== null && row.usedCount >= row.maxUses ? '已用完' : '可使用';
}
function message(error: unknown, fallback: string) {
  return error instanceof HttpFailure && error.status === 403 ? '管理权限已失效，请重新登录管理员账号。' : fallback;
}
export function RegistrationInvitations() {
  const limitId = useId();
  const limitHintId = useId();
  const [kind, setKind] = useState<InvitationCodeDto['kind']>('usage');
  const [uses, setUses] = useState('1');
  const [expiry, setExpiry] = useState(() => localDate(Date.now() + 7 * 86400000));
  const [page, setPage] = useState<InvitationCodeListResponse | null>(null);
  const [offset, setOffset] = useState(0);
  const [revision, setRevision] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [created, setCreated] = useState<InvitationCodeDto | null>(null);
  const [target, setTarget] = useState<InvitationCodeDto | null>(null);
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'manual'>('idle');
  const copySequence = useRef(0);
  const linkInput = useRef<HTMLInputElement>(null);
  useEffect(() => () => { copySequence.current++; }, []);
  useEffect(() => {
    let active = true; setPage(null); setLoadError('');
    void listInvitationCodes({ offset, limit: 20 }).then(data => {
      if (!active) return;
      if (offset > 0 && offset >= data.total) { setOffset(Math.max(0, Math.floor((data.total - 1) / 20) * 20)); return; }
      setPage(data);
    }, failure => { if (active) setLoadError(message(failure, '暂时无法读取邀请码，请重试。')); });
    return () => { active = false; };
  }, [offset, revision]);
  function clearCreated() { copySequence.current++; setCreated(null); setCopyState('idle'); }
  async function create() {
    if (writing.current) return;
    const maxUses = Number(uses); const expiresAt = new Date(expiry).getTime();
    if (kind === 'usage' && (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 10000)) { setError('可注册人数须为 1–10000 的整数。'); return; }
    if (kind === 'time' && (!Number.isSafeInteger(expiresAt) || expiresAt <= Date.now())) { setError('请选择未来的截止时间。'); return; }
    const input: CreateInvitationCodeRequest = kind === 'usage' ? { kind, maxUses } : kind === 'time' ? { kind, expiresAt } : { kind };
    writing.current = true; setBusy(true); setError(''); setNotice('');
    try {
      const { invitation } = await createInvitationCode(input);
      if (invitation.code === null) throw new Error('The created invitation requires a code');
      copySequence.current++; setCreated(invitation); setCopyState('idle'); setOffset(0); setRevision(value => value + 1);
    } catch (failure) { setError(message(failure, '邀请码未能生成，请重试。')); }
    finally { writing.current = false; setBusy(false); }
  }
  async function revoke() {
    if (!target || writing.current) return;
    writing.current = true; setBusy(true); setError('');
    try {
      const { invitation } = await revokeInvitationCode(target.id);
      if (created?.id === invitation.id) clearCreated();
      setTarget(null);
      setNotice(invitation.usedAt != null ? '邀请已被使用，无法通过撤销邀请停用已创建的账号。' : invitation.revokedAt !== null ? '邀请码已撤销，之后无法再用它注册；已创建的账号不受影响。' : '邀请已过期或状态已变化，请以最新记录为准。');
      setRevision(value => value + 1);
    } catch (failure) { setError(message(failure, '未能撤销邀请码，请重试。')); }
    finally { writing.current = false; setBusy(false); }
  }
  const link = created?.code ? `${location.origin}${location.pathname}#register?code=${created.code}` : '';
  async function copy() {
    const sequence = ++copySequence.current;
    try { await navigator.clipboard.writeText(link); if (sequence === copySequence.current) setCopyState('copied'); }
    catch { if (sequence === copySequence.current) { setCopyState('manual'); linkInput.current?.focus(); linkInput.current?.select(); } }
  }
  return <>
    <div className="invitation-toolbar"><div><h2>邀请新旅人</h2><p className="muted">选择邀请方式，生成邀请码并分享给受邀者。三类邀请都可随时撤销。</p></div></div>
    <form className="invitation-create-form" noValidate onSubmit={event => { event.preventDefault(); void create(); }}>
      <fieldset className="invitation-kinds" disabled={busy}><legend>邀请类型</legend>{(Object.entries(kinds) as [InvitationCodeDto['kind'], string][]).map(([value, label]) => <label key={value}><input type="radio" name="invitation-kind" aria-label={label} checked={kind === value} onChange={() => { setKind(value); setError(''); }} /><span>{label}</span></label>)}</fieldset>
      <div className={`invitation-config${kind === 'permanent' ? ' invitation-config--permanent' : ''}`}>
        {kind !== 'permanent' && <label className="field__label" htmlFor={limitId}>{kind === 'usage' ? '可注册人数' : '截止时间'}</label>}
        {kind === 'usage' ? <input id={limitId} aria-describedby={limitHintId} type="number" min="1" max="10000" step="1" value={uses} disabled={busy} onChange={event => { setUses(event.target.value); setError(''); }} /> : kind === 'time' ? <input id={limitId} aria-describedby={limitHintId} type="datetime-local" value={expiry} disabled={busy} onChange={event => { setExpiry(event.target.value); setError(''); }} /> : <p className="muted invitation-config-description">不限制注册人数和使用期限，直到管理员撤销。</p>}
        {kind !== 'permanent' && <p id={limitHintId} className="field__hint">{kind === 'usage' ? '每成功注册一人消耗一次，用完后自动失效' : '按当前设备时区显示，截止前不限注册人数'}</p>}
        <button type="submit" className="button button--primary" disabled={busy}>{busy ? <LoaderCircle className="spin" size={17} /> : <Plus size={17} />}{busy ? '正在处理…' : '生成邀请码'}</button>
      </div>
    </form>
    {error && !target && <p className="form-error" role="alert">{error}</p>}
    {created && <div className="invitation-created"><div className="invitation-created-heading"><strong>{kinds[created.kind]}邀请码已生成：{created.code}</strong><button type="button" className="button button--ghost" onClick={clearCreated}>收起链接</button></div>
      <p className="muted">受邀者可直接打开链接，也可在注册时填写邀请码。</p><div className="invitation-copy"><Field label="邀请链接"><input ref={linkInput} readOnly value={link} onFocus={event => event.currentTarget.select()} /></Field><button type="button" className="button button--secondary" onClick={() => void copy()}>{copyState === 'copied' ? <Check size={17} /> : <Copy size={17} />}{copyState === 'copied' ? '已复制' : '复制链接'}</button></div>
      {copyState === 'copied' && <p role="status" className="text-success">邀请链接已复制。</p>}{copyState === 'manual' && <p role="status">无法自动复制，已选中链接，请手动复制。</p>}</div>}
    <div className="invitation-list-heading"><h3>邀请码记录</h3><button type="button" className="button button--ghost" disabled={busy || !page && !loadError} onClick={() => setRevision(value => value + 1)}>刷新列表</button></div>
    {notice && <p role="status" className="text-success">{notice}</p>}
    {!page && !loadError && <p role="status">正在读取邀请码…</p>}
    {loadError && <div role="alert"><p>{loadError}</p><button type="button" className="button button--secondary" onClick={() => setRevision(value => value + 1)}>重新加载</button></div>}
    {page && <>{page.invitations.length === 0 ? <EmptyState title="还没有邀请码" description="选择一种邀请方式，让新旅人加入钟楼。" /> : <ul className="admin-list invitation-list">{page.invitations.map(row => <li key={row.id}><div className="admin-row-main"><strong><span className={`invitation-status${status(row) === '可使用' ? ' invitation-status--active' : ''}`}>{status(row)}</span> · {kinds[row.kind]} · {row.code ?? '单次邀请'}</strong>
      <span>{row.maxUses !== null ? `已注册 ${row.usedCount} / ${row.maxUses} 人` : `已注册 ${row.usedCount} 人`}{row.expiresAt !== null ? <> · 截止于 <Timestamp value={row.expiresAt} /></> : row.kind === 'permanent' ? ' · 长期有效' : ''}</span>
      <small>创建人：{invitationPerson(row.createdByProfile)} · 创建于 <Timestamp value={row.createdAt} /></small>
      {row.usedBy && <small>使用人：{invitationPerson(row.usedByProfile)}{row.usedAt != null && <> · 使用于 <Timestamp value={row.usedAt} /></>}</small>}
      </div>{row.revokedAt === null && row.usedAt == null && <button type="button" className="button button--danger" disabled={busy} onClick={() => { setTarget(row); setError(''); }}>撤销邀请码</button>}</li>)}</ul>}
      <nav className="pagination" aria-label="邀请码记录分页"><span>共 {page.total} 项</span><div><button type="button" className="button button--ghost" disabled={busy || offset === 0} onClick={() => setOffset(value => Math.max(0, value - 20))}>上一页</button><button type="button" className="button button--ghost" disabled={busy || offset + 20 >= page.total} onClick={() => setOffset(value => value + 20)}>下一页</button></div></nav></>}
    {target && <Modal title="确认撤销邀请码？" dismissible={!busy} onClose={() => setTarget(null)} footer={<><button type="button" className="button button--ghost" disabled={busy} onClick={() => setTarget(null)}>取消</button><button type="button" className="button button--danger" disabled={busy} onClick={() => void revoke()}>确认撤销</button></>}><p>撤销邀请{target.code ? `码 ${target.code}` : '链接'}后，受邀者无法再用它注册。已创建的账号不受影响。</p>{error && <p className="form-error" role="alert">{error}</p>}</Modal>}
  </>;
}
