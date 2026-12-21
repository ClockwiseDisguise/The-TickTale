import { KeyRound, MonitorCog, ShieldCheck, Shirt, WandSparkles } from 'lucide-react';
import { MotionTabs } from '../../shared/motion';
import { SelectionRail } from '../../shared/ui/SelectionRail';
import { compactViewportQuery, useViewportMatch } from '../../shared/useViewportMatch';

export const SETTINGS_TABS = [
  { id: 'dressup', label: '装扮', Icon: Shirt },
  { id: 'display', label: '显示', Icon: MonitorCog },
  { id: 'privacy', label: '隐私', Icon: ShieldCheck },
  { id: 'ai', label: 'AI 配置', Icon: WandSparkles },
  { id: 'account', label: '账号', Icon: KeyRound },
] as const;

export type SettingsTab = typeof SETTINGS_TABS[number]['id'];

/** 支持 `#settings/ai` 这类深链；其余 hash 返回 undefined，落到默认分栏。 */
export function settingsTabFromHash(hash: string): SettingsTab | undefined {
  const [page, segment] = (hash.slice(1).split('?')[0] ?? '').split('/');
  return page === 'settings' ? SETTINGS_TABS.find(item => item.id === segment)?.id : undefined;
}

export function SettingsNavigation({ tab, onChange }: { tab: SettingsTab; onChange(tab: SettingsTab): void }) {
  const compact = useViewportMatch(compactViewportQuery);
  const tabs = SETTINGS_TABS.map(({ id, label, Icon }) => <button key={id} type="button" role="tab" id={`settings-tab-${id}`}
    tabIndex={tab === id ? 0 : -1} aria-selected={tab === id} aria-controls={tab === id ? `settings-panel-${id}` : undefined} onClick={() => onChange(id)}>
    <Icon size={17} aria-hidden="true" /><span>{label}</span>
  </button>);
  return <nav className="settings-navigation" aria-label="设置导航">
    {compact ? <MotionTabs activeKey={tab} label="设置分类" className="profile-tabs settings-tabs">{tabs}</MotionTabs> :
    <div className="settings-navigation__list" role="tablist" aria-label="设置分类" aria-orientation="vertical" onKeyDown={event => {
      if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
      const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
      const index = buttons.indexOf(event.target as HTMLButtonElement);
      if (index < 0) return;
      event.preventDefault();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
      buttons[next]?.focus(); buttons[next]?.click();
    }}>
      <SelectionRail activeKey={tab} selector={'[role="tab"][aria-selected="true"]'} className="settings-navigation__indicator" />
      {tabs}
    </div>}
  </nav>;
}
