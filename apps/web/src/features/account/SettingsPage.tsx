import { useState } from 'react';
import { ArrowLeft, ArrowRight, EyeOff, KeyRound } from 'lucide-react';
import type { RecordsVisibility, UserProfile } from '../../shared/types';
import type { Notify } from '../../shared/ui/useToast';
import { AiSettings } from './AiSettings';
import type { ProfileTransport } from './ProfilePage';

const VISIBILITY_OPTIONS = [
  { value: 'public', label: '所有人' },
  { value: 'friends', label: '仅好友' },
  { value: 'private', label: '仅自己' },
] as const;
const VISIBILITY_DESCRIPTION: Record<RecordsVisibility, string> = {
  public: '所有玩家都能查看你的对局回顾与胜率统计。',
  friends: '只有你的好友能查看你的对局回顾与胜率统计。',
  private: '对局回顾与胜率统计只有你自己能看到。',
};
const VISIBILITY_NOTICE: Record<RecordsVisibility, string> = {
  public: '战绩与胜率已对所有人可见',
  friends: '战绩与胜率仅好友可见',
  private: '战绩与胜率仅自己可见',
};

export function SettingsPage({ profile, transport, onUpdate, onHome, notify }: {
  profile: UserProfile; transport: ProfileTransport; onUpdate: (profile: UserProfile) => void; onHome: () => void; notify: Notify;
}) {
  return <main className="account-main profile-page settings-page">
    <button type="button" className="back-link" onClick={onHome}><ArrowLeft size={16} />返回大厅</button>
    <div className="profile-heading"><div><h1>设置</h1><p className="muted">管理战绩隐私、AI 说书人与账号安全。</p></div></div>
    <section className="panel settings-panel">
      <ProfilePrivacy profile={profile} transport={transport} onUpdate={onUpdate} notify={notify} />
      <AiSettings />
      <div className="profile-security"><span><KeyRound size={16} />账号安全</span><button className="text-button" type="button" onClick={() => notify('修改密码功能开发中')}>修改密码<ArrowRight size={14} /></button></div>
    </section>
  </main>;
}

function ProfilePrivacy({ profile, transport, onUpdate, notify }: {
  profile: UserProfile; transport: ProfileTransport; onUpdate: (profile: UserProfile) => void; notify: Notify;
}) {
  const [busy, setBusy] = useState(false);
  const current = profile.recordsVisibility ?? 'public';
  async function choose(next: RecordsVisibility) {
    if (busy || next === current) return;
    setBusy(true);
    try {
      const updated = await transport.updateProfile(profile, { recordsVisibility: next });
      onUpdate(updated);
      notify(VISIBILITY_NOTICE[next], 'success');
    } catch (failure) {
      notify(failure instanceof Error ? failure.message : '隐私设置保存失败，请稍后重试', 'error');
    } finally { setBusy(false); }
  }
  return <div className="profile-privacy">
    <div>
      <span><EyeOff size={16} />战绩与胜率</span>
      <p className="muted">{VISIBILITY_DESCRIPTION[current]}</p>
    </div>
    <div className="profile-visibility-options" role="radiogroup" aria-label="战绩与胜率可见范围">
      {VISIBILITY_OPTIONS.map(option => <button key={option.value} type="button" role="radio"
        aria-checked={current === option.value} disabled={busy} onClick={() => void choose(option.value)}>
        {option.label}
      </button>)}
    </div>
  </div>;
}
