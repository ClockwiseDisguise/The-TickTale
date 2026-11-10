import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Link, LoaderCircle, Plus } from 'lucide-react';
import type { RegistrationInvitationDto, RegistrationInvitationListResponse } from '@ticktale/protocol';
import { EmptyState, Field, Modal } from '../../shared/ui';
import { HttpFailure } from '../../shared/network';
import { createRegistrationInvitation, listRegistrationInvitations, revokeRegistrationInvitation } from './remoteTransport';

const PAGE_SIZE = 20;
const statusLabel: Record<RegistrationInvitationDto['status'], string> = { active: '可使用', used: '已使用', expired: '已过期', revoked: '已撤销' };
const revokeNotice: Record<RegistrationInvitationDto['status'], string> = {
  active: '邀请仍可使用，请刷新列表后重试撤销。',
  used: '邀请已被使用，无法通过撤销邀请停用已创建的账号。',
  expired: '邀请已过期，该链接无法再用于注册。',
  revoked: '邀请已撤销，该链接无法再用于注册。',
};
type LoadState = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; data: RegistrationInvitationListResponse };
type CreatedInvitation = { invitation: RegistrationInvitationDto; link: string };
function Timestamp({ value }: { value: number }) {
  return <time dateTime={new Date(value).toISOString()}>{new Date(value).toLocaleString('zh-CN')}</time>;
}
function failureMessage(error: unknown, fallback: string): string {
  if (error instanceof HttpFailure && error.status === 403) return '管理权限已失效，请重新登录管理员账号。';
  if (error instanceof HttpFailure && error.code === 'registration-invitation-not-found') return '邀请已不存在，请刷新列表后重试。';
  return fallback;
}

export function RegistrationInvitations() {
  const [offset, setOffset] = useState(0);
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [created, setCreated] = useState<CreatedInvitation | null>(null);
  const [revoking, setRevoking] = useState<RegistrationInvitationDto | null>(null);
  const [busy, setBusy] = useState<'create' | 'revoke' | null>(null);
  const writing = useRef(false);
  const linkInput = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const [revokeError, setRevokeError] = useState('');
  const [notice, setNotice] = useState('');
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'manual'>('idle');
  const copySequence = useRef(0);

  useEffect(() => () => { copySequence.current++; }, []);

  useEffect(() => {
    let active = true;
    setState({ status: 'loading' });
    void listRegistrationInvitations({ offset, limit: PAGE_SIZE }).then(data => {
      if (!active) return;
      if (offset > 0 && offset >= data.total) { setOffset(Math.max(0, Math.floor((data.total - 1) / PAGE_SIZE) * PAGE_SIZE)); return; }
      setState({ status: 'ready', data });
    }, failure => { if (active) setState({ status: 'error', message: failureMessage(failure, '暂时无法读取注册邀请，请重试。') }); });
    return () => { active = false; };
  }, [offset, revision]);

  function clearCreated() { copySequence.current++; setCreated(null); setCopyState('idle'); }
  async function create() {
    if (writing.current) return;
    writing.current = true; setBusy('create'); setError(''); setNotice('');
    try {
      const result = await createRegistrationInvitation();
      copySequence.current++;
      setCreated({ invitation: result.invitation, link: `${location.origin}${location.pathname}#register?invite=${result.token}` });
      setCopyState('idle'); setOffset(0); setRevision(value => value + 1);
    } catch (failure) { setError(failureMessage(failure, '邀请链接未能生成，请重试。')); }
    finally { writing.current = false; setBusy(null); }
  }
  async function revoke() {
    if (!revoking || writing.current) return;
    writing.current = true; setBusy('revoke'); setRevokeError(''); setNotice('');
    try {
      const { invitation } = await revokeRegistrationInvitation(revoking.id);
      if (invitation.status !== 'active' && created?.invitation.id === invitation.id) clearCreated();
      setRevoking(null); setNotice(revokeNotice[invitation.status]); setRevision(value => value + 1);
    } catch (failure) { setRevokeError(failureMessage(failure, '未能撤销邀请，请重试，或取消后刷新列表确认状态。')); }
    finally { writing.current = false; setBusy(null); }
  }
  async function copy() {
    if (!created) return;
    const sequence = ++copySequence.current;
    try {
      await navigator.clipboard.writeText(created.link);
      if (sequence !== copySequence.current) return;
      setCopyState('copied');
    } catch {
      if (sequence !== copySequence.current) return;
      setCopyState('manual'); linkInput.current?.focus(); linkInput.current?.select();
    }
  }
  const data = state.status === 'ready' ? state.data : null;
  return <>
    <div className="invitation-toolbar">
      <div><h2>邀请新旅人</h2><p className="muted">每个链接仅供一人注册，生成后 7 天内有效。公开注册关闭时也可使用。</p></div>
      <button type="button" className="button button--primary" disabled={!!busy} onClick={() => void create()}>{busy === 'create' ? <LoaderCircle className="spin" size={17} /> : <Plus size={17} />}{busy === 'create' ? '正在生成…' : '生成邀请链接'}</button>
    </div>
    {error && <p className="form-error" role="alert">{error}</p>}
    {created && <div className="invitation-created">
      <div className="invitation-created-heading"><strong><Link size={17} />邀请链接已生成</strong><button type="button" className="button button--ghost" onClick={clearCreated}>收起链接</button></div>
      <p className="muted">请现在复制并自行发送给受邀人。收起、切换页面或刷新后，无法再次查看完整链接。</p>
      <div className="invitation-copy"><Field label="邀请链接"><input ref={linkInput} readOnly value={created.link} onFocus={event => event.currentTarget.select()} /></Field><button type="button" className="button button--secondary" onClick={() => void copy()}>{copyState === 'copied' ? <Check size={17} /> : <Copy size={17} />}{copyState === 'copied' ? '已复制' : '复制链接'}</button></div>
      <p className="invitation-expiry">有效期至 <Timestamp value={created.invitation.expiresAt} /></p>
      {copyState === 'manual' && <p role="status">无法自动复制，已选中链接，请使用键盘或长按复制。</p>}
      {copyState === 'copied' && <p className="text-success" role="status">邀请链接已复制。</p>}
    </div>}
    <div className="invitation-list-heading"><h3>邀请记录</h3><button type="button" className="button button--ghost" disabled={!!busy || state.status === 'loading'} onClick={() => setRevision(value => value + 1)}>刷新列表</button></div>
    {notice && <p className="admin-notice text-success" role="status">{notice}</p>}
    {state.status === 'loading' && <p className="records-message" role="status"><LoaderCircle className="spin" size={18} />正在读取注册邀请…</p>}
    {state.status === 'error' && <div className="records-message" role="alert"><p>{state.message}</p><button type="button" className="button button--secondary" onClick={() => setRevision(value => value + 1)}>重新加载</button></div>}
    {data && <>
      {data.invitations.length === 0 ? <EmptyState title="还没有注册邀请" description="生成邀请链接，让新旅人加入钟楼。" /> : <ul className="admin-list invitation-list">{data.invitations.map(invitation => <li key={invitation.id}>
        <div className="admin-row-main"><strong><span className={`invitation-status invitation-status--${invitation.status}`}>{statusLabel[invitation.status]}</span><span className="invitation-id">{invitation.id}</span></strong>
          <span>创建于 <Timestamp value={invitation.createdAt} /> · 到期于 <Timestamp value={invitation.expiresAt} /></span>
          <small>创建人：{invitation.createdBy}{invitation.usedBy ? ` · 使用人：${invitation.usedBy}` : ''}</small>
          {invitation.usedAt !== null && <small>使用于 <Timestamp value={invitation.usedAt} /></small>}
          {invitation.revokedAt !== null && <small>撤销于 <Timestamp value={invitation.revokedAt} /></small>}
        </div>
        {invitation.status === 'active' && <button type="button" className="button button--danger" disabled={!!busy} onClick={() => { setRevoking(invitation); setRevokeError(''); }}>撤销邀请</button>}
      </li>)}</ul>}
      <nav className="pagination" aria-label="邀请记录分页"><span>共 {data.total} 项{data.total > 0 ? ` · ${offset + 1}–${Math.min(offset + PAGE_SIZE, data.total)}` : ''}</span><div><button type="button" className="button button--ghost" disabled={!!busy || offset === 0} onClick={() => setOffset(value => Math.max(0, value - PAGE_SIZE))}>上一页</button><button type="button" className="button button--ghost" disabled={!!busy || offset + PAGE_SIZE >= data.total} onClick={() => setOffset(value => value + PAGE_SIZE)}>下一页</button></div></nav>
    </>}
    {revoking && <Modal title="确认撤销邀请？" dismissible={!busy} onClose={() => setRevoking(null)} footer={<><button type="button" className="button button--ghost" disabled={!!busy} onClick={() => setRevoking(null)}>取消</button><button type="button" className="button button--danger" disabled={!!busy} onClick={() => void revoke()}>{busy === 'revoke' ? '正在撤销…' : '确认撤销'}</button></>}><p>撤销后，该邀请链接将立即失效，受邀人无法再通过它创建账号。</p><p className="muted invitation-id">{revoking.id}</p>{revokeError && <p className="form-error" role="alert">{revokeError}</p>}</Modal>}
  </>;
}
