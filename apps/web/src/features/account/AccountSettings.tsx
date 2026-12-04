import { useState } from 'react';
import { Check, KeyRound, LoaderCircle, Pencil, UserRound } from 'lucide-react';
import { Field } from '../../shared/ui/Field';
import type { Notify } from '../../shared/ui/useToast';
import type { UserProfile } from '../../shared/types';
import type { ProfileTransport } from './profileTransport';
import { validateDisplayName } from './validation';

export function AccountSettings({ profile, transport, onUpdate, notify }: {
  profile: UserProfile; transport: ProfileTransport; onUpdate(profile: UserProfile): void; notify: Notify;
}) {
  const [editing, setEditing] = useState(false);
  const [nickname, setNickname] = useState(profile.displayName);
  const [nameError, setNameError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function save() {
    const error = validateDisplayName(nickname); setNameError(error); if (error || busy) return;
    setBusy(true);
    try { onUpdate(await transport.updateProfile(profile, { displayName: nickname })); setEditing(false); }
    catch (failure) { notify(failure instanceof Error ? failure.message : '昵称修改失败，请稍后重试', 'error'); }
    finally { setBusy(false); }
  }

  return <div className="settings-account">
    <div className="settings-panel-header">
      <h2>账号设置</h2>
      <p>管理昵称与账号安全选项。</p>
    </div>
    <section className="settings-section" aria-labelledby="settings-nickname-title">
      <div className="settings-section__heading"><h3 id="settings-nickname-title"><UserRound size={16} />昵称</h3></div>
      {editing
        ? <div className="nickname-editor">
          <Field label="新昵称" error={nameError}>
            <input value={nickname} autoFocus maxLength={48} onChange={event => { setNickname(event.target.value); setNameError(undefined); }} onBlur={() => setNameError(validateDisplayName(nickname))} />
          </Field>
          <div className="button-row">
            <button type="button" className="button button--primary button--small" disabled={busy || !!validateDisplayName(nickname)} onClick={() => void save()}>{busy ? <LoaderCircle className="spin" size={15} /> : <Check size={15} />}保存</button>
            <button type="button" className="button button--ghost button--small" onClick={() => { setEditing(false); setNickname(profile.displayName); setNameError(undefined); }}>取消</button>
          </div>
        </div>
        : <div className="nickname-view"><span>{profile.displayName}</span><button type="button" className="icon-button" aria-label="编辑昵称" onClick={() => { setNickname(profile.displayName); setEditing(true); }}><Pencil size={16} /></button></div>}
      <p className="settings-section__note">昵称会显示在房间座位与聊天中；用户名注册后不可更改。</p>
    </section>
    <div className="profile-security"><span><KeyRound size={16} />账号安全</span><button className="text-button" type="button" disabled>修改密码（暂未开放）</button></div>
  </div>;
}
