import { useRef, useState } from 'react';
import { ArrowRight, FileClock, IdCard, Settings, Trophy, UserRound } from 'lucide-react';
import { AccountPageHeader } from '../../shared/ui/AccountPageHeader';
import { MotionTabs, preservePanelViewport, usePanelMotion } from '../../shared/motion';
import type { RoomEntry, UserProfile } from '../../shared/types';
import { GameStats } from './Records';
import { GameArchive } from '../records/GameArchive';
import { FramedAvatar } from './FramedAvatar';
import { useAvatarFrames } from './useAvatarFrames';
import { useBubbleThemes } from './useBubbleThemes';
import { maskEmail } from './validation';

const formatDate = (time: number) => new Intl.DateTimeFormat('sv-SE', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(time);

type ProfileTab = 'info' | 'history' | 'stats';

export function ProfilePage({ profile, onHome, onSettings, activeRoom, onResume }: {
  profile: UserProfile; onHome: () => void; onSettings: () => void; activeRoom: RoomEntry | null; onResume: () => void;
}) {
  const [tab, setTab] = useState<ProfileTab>('info');
  const profilePanel = useRef<HTMLElement>(null);
  usePanelMotion(profilePanel, tab);
  const frames = useAvatarFrames();
  const themes = useBubbleThemes();
  const currentFrame = profile.avatarFrameId ? frames?.get(profile.avatarFrameId) : undefined;
  const currentTheme = profile.bubbleThemeId ? themes?.get(profile.bubbleThemeId) : undefined;
  function changeTab(next: ProfileTab) {
    if (next === tab) return;
    preservePanelViewport(profilePanel.current);
    setTab(next);
  }
  return <main className="account-main profile-page account-section-page">
    <AccountPageHeader title="个人主页" description={<>你的名字，你的故事，你走过的<em>每一个夜晚</em>。</>} onHome={onHome}
      actions={activeRoom && <button className="button button--secondary" type="button" onClick={onResume}>返回未结束的房间<ArrowRight size={16} /></button>} />
    <MotionTabs activeKey={tab} className="profile-tabs" label="个人主页模块">{([{ id: 'info', text: '个人信息', Icon: UserRound }, { id: 'history', text: '我的对局', Icon: FileClock }, { id: 'stats', text: '胜率统计', Icon: Trophy }] as const).map(({ id, text, Icon }) => <button key={id} id={`profile-tab-${id}`} type="button" role="tab" aria-selected={tab === id} aria-controls={`profile-panel-${id}`} tabIndex={tab === id ? 0 : -1} onClick={() => changeTab(id)}><Icon size={18} />{text}</button>)}</MotionTabs>
    <section ref={profilePanel} role="tabpanel" id={`profile-panel-${tab}`} aria-labelledby={`profile-tab-${tab}`} className="profile-body">
      {tab === 'info' ? <div className="profile-info-layout">
        <aside className="profile-avatar-card panel">
          <FramedAvatar profile={profile} frame={currentFrame} size={110} />
          <h2>{profile.displayName}</h2>
          <span className="muted">@{profile.username}</span>
          <button type="button" className="button button--secondary" onClick={onSettings}><Settings size={17} />前往设置</button>
          <p className="profile-avatar-frame">{currentFrame ? `头像框：${currentFrame.name}` : '当前未佩戴头像框'}</p>
          <p className="profile-avatar-frame">{currentTheme ? `气泡主题：${currentTheme.name}` : '当前使用原生气泡'}</p>
          <p>头像、头像框、气泡主题与昵称都在设置中修改</p>
        </aside>
        <div className="profile-details panel">
          <div className="section-heading"><div><h2>个人信息</h2><p>你的资料会展示给同局的同伴。</p></div><IdCard size={22} className="gold" /></div>
          <dl className="profile-data">
            <div><dt>邮箱</dt><dd>{profile.email ? maskEmail(profile.email) : <span className="muted">未绑定</span>}<small>如需更改请联系管理员</small></dd></div>
            <div><dt>用户名</dt><dd>{profile.username}<small>用户名注册后不可更改</small></dd></div>
            <div><dt>昵称</dt><dd>{profile.displayName}<small>可在设置中修改</small></dd></div>
            <div><dt>注册时间</dt><dd>{formatDate(profile.createdAt)}</dd></div>
          </dl>
        </div>
      </div> : tab === 'history' ? <GameArchive key={profile.id} /> : <GameStats accountId={profile.id} />}
    </section>
  </main>;
}
