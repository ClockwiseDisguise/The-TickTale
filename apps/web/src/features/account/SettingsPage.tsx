import { useId, useState } from 'react';
import { ArrowLeft, ArrowRight, Award, KeyRound, Sparkles } from 'lucide-react';
import type { RecordsVisibility, UserProfile } from '../../shared/types';
import { useMotionMode, type MotionMode } from '../../shared/motionMode';
import { MotionModeOptions } from '../../shared/ui/MotionModeOptions';
import type { Notify } from '../../shared/ui/useToast';
import { AiSettings } from './AiSettings';
import type { ProfileTransport } from './ProfilePage';

const VISIBILITY_OPTIONS = [
  { value: 'public', label: '所有人' },
  { value: 'friends', label: '仅好友' },
  { value: 'private', label: '仅自己' },
] as const;
const VISIBILITY_DESCRIPTION: Record<RecordsVisibility, string> = {
  public: '所有玩家都能查看你的胜率统计。',
  friends: '只有你的好友能查看你的胜率统计。',
  private: '胜率统计只有你自己能看到。',
};
const VISIBILITY_NOTICE: Record<RecordsVisibility, string> = {
  public: '胜率统计已对所有人可见',
  friends: '胜率统计仅好友可见',
  private: '胜率统计仅自己可见',
};
const MOTION_DESCRIPTION: Record<MotionMode, string> = {
  subtle: '克制灵动：保留干脆的按压、滑块与折叠反馈，长对局专注耐看',
  dramatic: '戏剧沉浸：开启昼夜交替微光、夜晚密信滑入与终局揭幕光晕',
};

export function SettingsPage({ profile, transport, onUpdate, onHome, notify }: {
  profile: UserProfile; transport: ProfileTransport; onUpdate: (profile: UserProfile) => void; onHome: () => void; notify: Notify;
}) {
  const [motion, setMotion] = useMotionMode();
  const motionLabelId = useId();
  return <main className="account-main profile-page settings-page">
    <button type="button" className="back-link" onClick={onHome}><ArrowLeft size={16} />返回大厅</button>
    <div className="profile-heading"><div><h1>设置</h1><p className="muted">管理统计隐私、AI 说书人与账号安全。</p></div></div>
    <section className="panel settings-panel">
      <ProfilePrivacy profile={profile} transport={transport} onUpdate={onUpdate} notify={notify} />
      <div className="profile-motion">
        <div>
          <span id={motionLabelId}><Sparkles size={16} />动效表现</span>
          <p className="muted">{MOTION_DESCRIPTION[motion]}</p>
        </div>
        <MotionModeOptions labelId={motionLabelId} mode={motion} onChange={setMotion} />
      </div>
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
      <span><Award size={16} />胜率统计</span>
      <p className="muted">{VISIBILITY_DESCRIPTION[current]}</p>
    </div>
    <div className="profile-visibility-options" role="radiogroup" aria-label="胜率统计可见范围">
      {VISIBILITY_OPTIONS.map(option => <button key={option.value} type="button" role="radio"
        aria-checked={current === option.value} disabled={busy} onClick={() => void choose(option.value)}>
        {option.label}
      </button>)}
    </div>
  </div>;
}
