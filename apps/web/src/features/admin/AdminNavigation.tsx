import { useState } from 'react';
import { Modal } from '../../shared/ui/Modal';
import { SelectionRail } from '../../shared/ui/SelectionRail';
import { compactViewportQuery, useViewportMatch } from '../../shared/useViewportMatch';
import { BookUser, ChartNoAxesColumn, Check, CircleUserRound, Cpu, DoorOpen, FileClock, Headphones, Layers, LayoutGrid, MessageCircleHeart, ScrollText, Server, Sparkles, UserRoundCog } from 'lucide-react';

const groups = [
  { label: '用户与权限', items: [{ id: 'accounts', label: '账号管理', Icon: BookUser }, { id: 'admission', label: '注册准入', Icon: UserRoundCog }] },
  { label: '房间与对局', items: [{ id: 'rooms', label: '房间管理', Icon: DoorOpen }, { id: 'games', label: '对局记录', Icon: FileClock },
    { id: 'usage', label: '使用情况', Icon: ChartNoAxesColumn }, { id: 'voice', label: '语音管理', Icon: Headphones }] },
  { label: '外观资源', items: [{ id: 'avatarFrames', label: '头像框', Icon: CircleUserRound }, { id: 'bubbleThemes', label: '气泡主题', Icon: MessageCircleHeart }, { id: 'cardBacks', label: '卡背', Icon: Layers }] },
  { label: 'AI 与系统', items: [{ id: 'traces', label: 'AI 日志', Icon: ScrollText }, { id: 'aiPresets', label: 'AI 预设', Icon: Cpu }, { id: 'aiTrial', label: '体验额度', Icon: Sparkles }, { id: 'status', label: '服务器状态', Icon: Server }] },
] as const;
export type AdminTab = typeof groups[number]['items'][number]['id'];
const modules = groups.flatMap(group => [...group.items]);

export function adminTabFromHash(hash: string): AdminTab | undefined {
  const [page, segment] = (hash.slice(1).split('?')[0] ?? '').split('/');
  return page === 'admin' ? modules.find(item => item.id === segment)?.id : undefined;
}

type NavigationProps = { tab: AdminTab; onChange(tab: AdminTab): void };

function ModulePicker({ tab, onChange }: NavigationProps) {
  const [open, setOpen] = useState(false);
  const current = modules.find(item => item.id === tab)!;
  return <>
    <button type="button" className="admin-module-trigger" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
      <current.Icon size={18} aria-hidden="true" /><strong id={`admin-tab-${tab}`}>{current.label}</strong>
      <LayoutGrid size={16} aria-hidden="true" />切换模块
    </button>
    {open && <Modal title="切换管理模块" onClose={() => setOpen(false)}>
      {groups.map(group => <section className="admin-module-group" key={group.label}>
        <h3>{group.label}</h3>
        {group.items.map(({ id, label, Icon }) => <button type="button" key={id} aria-current={tab === id ? 'page' : undefined}
          onClick={() => { setOpen(false); onChange(id); }}>
          <Icon size={17} aria-hidden="true" /><span>{label}</span>{tab === id && <Check size={16} aria-hidden="true" />}
        </button>)}
      </section>)}
    </Modal>}
  </>;
}

export function AdminNavigation({ tab, onChange }: NavigationProps) {
  const compact = useViewportMatch(compactViewportQuery);
  if (compact) return <nav className="admin-navigation" aria-label="后台管理导航"><ModulePicker tab={tab} onChange={onChange} /></nav>;
  return <nav className="admin-navigation" aria-label="后台管理导航">
    <div className="admin-navigation__groups" role="tablist" aria-label="后台管理模块" aria-orientation="vertical" onKeyDown={event => {
      if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
      const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
      const index = buttons.indexOf(event.target as HTMLButtonElement);
      if (index < 0) return;
      event.preventDefault();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
      buttons[next]?.focus(); buttons[next]?.click();
    }}>
      <SelectionRail activeKey={tab} selector={'[role="tab"][aria-selected="true"]'} className="admin-navigation__indicator" />
      {groups.map(group => <div key={group.label} className="admin-navigation__group" role="presentation"><p>{group.label}</p>
        {group.items.map(({ id, label, Icon }) => <button key={id} type="button" role="tab" id={`admin-tab-${id}`}
          tabIndex={tab === id ? 0 : -1} aria-selected={tab === id} aria-controls={`admin-panel-${id}`} onClick={() => onChange(id)}>
          <Icon size={17} aria-hidden="true" /><span>{label}</span>
        </button>)}
      </div>)}
    </div>
  </nav>;
}
