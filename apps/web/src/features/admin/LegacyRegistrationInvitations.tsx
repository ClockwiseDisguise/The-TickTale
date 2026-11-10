import { useEffect, useState } from 'react';
import type { RegistrationInvitationDto, RegistrationInvitationListResponse } from '@ticktale/protocol';
import { Modal } from '../../shared/ui';
import { listRegistrationInvitations, revokeRegistrationInvitation } from './remoteTransport';
import { InvitationTimestamp as Timestamp, invitationPerson } from './InvitationDetails';

const labels = { active: '可使用', used: '已使用', expired: '已过期', revoked: '已撤销' };
export function LegacyRegistrationInvitations() {
  const [page, setPage] = useState<RegistrationInvitationListResponse | null>(null);
  const [offset, setOffset] = useState(0);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [target, setTarget] = useState<RegistrationInvitationDto | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true; setPage(null); setError('');
    void listRegistrationInvitations({ offset, limit: 20 }).then(data => { if (active) setPage(data); }, () => { if (active) setError('暂时无法读取旧版链接，请重试。'); });
    return () => { active = false; };
  }, [offset, revision]);
  async function revoke() {
    if (!target || busy) return;
    setBusy(true); setError('');
    try {
      const { invitation } = await revokeRegistrationInvitation(target.id);
      setTarget(null); setNotice(invitation.status === 'revoked' ? '邀请已撤销，该链接无法再用于注册。' : invitation.status === 'used' ? '邀请已被使用，无法通过撤销邀请停用已创建的账号。' : '邀请已过期或状态已变化，请以最新记录为准。');
      setRevision(value => value + 1);
    } catch { setError('未能撤销邀请，请重试。'); }
    finally { setBusy(false); }
  }
  return <section aria-label="旧版单次链接">
    <p className="muted">这里保留此前发出的单次链接，可查看使用人或撤销尚未使用的链接。</p>
    <button type="button" className="button button--ghost" disabled={busy} onClick={() => setRevision(value => value + 1)}>刷新旧版记录</button>
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    {!page && !error && <p role="status">正在读取旧版链接…</p>}
    {page && <>{!page.invitations.length ? <p className="muted">没有旧版单次链接。</p> : <ul className="admin-list invitation-list">{page.invitations.map(row => <li key={row.id}>
      <div className="admin-row-main"><strong>{labels[row.status]} · 单次链接</strong>
        <span>创建于 <Timestamp value={row.createdAt} /> · 到期于 <Timestamp value={row.expiresAt} /></span>
        <small>创建人：{invitationPerson(row.createdByProfile)}</small>
        <small>使用人：{row.usedBy ? invitationPerson(row.usedByProfile) : '尚未使用'}</small>
        {row.usedAt !== null && <small>使用于 <Timestamp value={row.usedAt} /></small>}
      </div>
      {row.status === 'active' && <button type="button" className="button button--danger" disabled={busy} onClick={() => { setTarget(row); setError(''); }}>撤销链接</button>}
    </li>)}</ul>}
    <nav className="pagination" aria-label="旧版链接分页"><span>共 {page.total} 项</span><div><button type="button" className="button button--ghost" disabled={busy || offset === 0} onClick={() => setOffset(value => Math.max(0, value - 20))}>上一页</button><button type="button" className="button button--ghost" disabled={busy || offset + 20 >= page.total} onClick={() => setOffset(value => value + 20)}>下一页</button></div></nav></>}
    {target && <Modal title="确认撤销邀请？" dismissible={!busy} onClose={() => setTarget(null)} footer={<><button type="button" className="button button--ghost" disabled={busy} onClick={() => setTarget(null)}>取消</button><button type="button" className="button button--danger" disabled={busy} onClick={() => void revoke()}>确认撤销</button></>}><p>该链接由{invitationPerson(target.createdByProfile)}于 <Timestamp value={target.createdAt} /> 创建。撤销后将无法注册。</p>{error && <p role="alert">{error}</p>}</Modal>}
  </section>;
}
