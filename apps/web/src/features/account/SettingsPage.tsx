import { useCopy } from '../../shared/i18n';
import { useRef, useState } from 'react';
import { ArrowRight, Award } from 'lucide-react';
import { AccountPageHeader } from '../../shared/ui/AccountPageHeader';
import { preservePanelViewport, usePanelMotion } from '../../shared/motion';
import { useHashTab } from '../../shared/pageState';
import type { RecordsVisibility, RoomEntry, UserProfile } from '../../shared/types';
import type { Notify } from '../../shared/ui/useToast';
import { AccountSettings } from './AccountSettings';
import { AiSettings } from './AiSettings';
import { AppearanceSettings } from './AppearanceSettings';
import { DisplaySettings } from './DisplaySettings';
import type { ProfileTransport } from './profileTransport';
import { SettingsNavigation, settingsTabFromHash, type SettingsTab } from './SettingsNavigation';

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

export function SettingsPage({ profile, transport, onUpdate, onHome, notify, initialTab, activeRoom, onResume }: {
  profile: UserProfile; transport: ProfileTransport; onUpdate: (profile: UserProfile) => void;
  onHome: () => void; notify: Notify; initialTab?: SettingsTab; activeRoom?: RoomEntry | null; onResume?: () => void;
}) {
  const { t } = useCopy();
  const [tab, setTab] = useHashTab('settings', settingsTabFromHash, 'dressup', initialTab);
  const panel = useRef<HTMLElement>(null);
  usePanelMotion(panel, tab);
  function changeTab(next: SettingsTab) {
    if (next === tab) return;
    preservePanelViewport(panel.current);
    setTab(next);
  }
  return <main className="account-main profile-page settings-page account-section-page">
    <AccountPageHeader title={t('设置')} description={<>{t('调整你的装扮、显示偏好、战绩可见性、')}<em>{t('AI 配置')}</em>{t('与账号信息。')}</>} onHome={onHome}
      actions={activeRoom && onResume && <button className="button button--secondary" type="button" onClick={onResume}>{t('返回未结束的房间')}<ArrowRight size={16} /></button>} />
    <div className="settings-layout">
      <SettingsNavigation tab={tab} onChange={changeTab} />
      <section ref={panel} className="settings-body panel" role="tabpanel" tabIndex={0} id={`settings-panel-${tab}`} aria-labelledby={`settings-tab-${tab}`}>
        {tab === 'dressup' ? <AppearanceSettings profile={profile} transport={transport} onUpdate={onUpdate} notify={notify} />
          : tab === 'display' ? <DisplaySettings />
          : tab === 'privacy' ? <ProfilePrivacy profile={profile} transport={transport} onUpdate={onUpdate} notify={notify} />
          : tab === 'ai' ? <AiSettings />
          : <AccountSettings profile={profile} transport={transport} onUpdate={onUpdate} notify={notify} />}
      </section>
    </div>
  </main>;
}

function ProfilePrivacy({ profile, transport, onUpdate, notify }: {
  profile: UserProfile; transport: ProfileTransport; onUpdate: (profile: UserProfile) => void; notify: Notify;
}) {
  const { t, label: describe } = useCopy();
  const [busy, setBusy] = useState(false);
  const current = profile.recordsVisibility ?? 'public';
  async function choose(next: RecordsVisibility) {
    if (busy || next === current) return;
    setBusy(true);
    try {
      const updated = await transport.updateProfile(profile, { recordsVisibility: next });
      onUpdate(updated);
    } catch (failure) {
      notify(failure instanceof Error ? failure.message : t('隐私设置保存失败，请稍后重试'), 'error');
    } finally { setBusy(false); }
  }
  return <div className="settings-privacy">
    <div className="settings-panel-header">
      <h2>{t('隐私设置')}</h2>
      <p>{t('控制战绩与胜率统计的对外展示范围。')}</p>
    </div>
    <section className="settings-section" aria-labelledby="settings-privacy-records-title">
      <div className="settings-inline-row">
        <div className="settings-inline-row__copy">
          <div className="settings-section__heading"><h3 id="settings-privacy-records-title"><Award size={16} />{t('胜率统计')}</h3></div>
          <p className="settings-section__note">{describe(VISIBILITY_DESCRIPTION[current])}</p>
        </div>
        <div className="profile-visibility-options" role="radiogroup" aria-label={t('胜率统计可见范围')}>
          {VISIBILITY_OPTIONS.map(option => <button key={option.value} type="button" role="radio"
            aria-checked={current === option.value} disabled={busy} onClick={() => void choose(option.value)}>
            {t(option.label)}
          </button>)}
        </div>
      </div>
    </section>
  </div>;
}
