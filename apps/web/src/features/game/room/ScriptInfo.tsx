import { useId, useState } from 'react';
import { Check, ChevronDown, CircleHelp } from 'lucide-react';
import { CATEGORY_NAMES, roleById, scriptById, type Role } from '../../../shared/roles/catalog';
import { RoleIcon } from '../../../shared/roles/RoleIcon';
import { RoleName } from '../text/GameText';
import type { Category, RoomSnapshot } from '../model';
import { canPick, type Selection } from '../selection/types';

export function ScriptInfo({ snapshot, selection, choose, collapsedCategories, onToggleCategory }: { snapshot: RoomSnapshot; selection: Selection | null; choose(id: string): void; collapsedCategories?: Category[]; onToggleCategory?(category: Category): void }) {
  const script = snapshot.script; const [localCollapsed, setLocalCollapsed] = useState<Category[]>([]);
  const collapsed = collapsedCategories ?? localCollapsed;
  const toggleCategory = (category: Category) => {
    if (onToggleCategory) onToggleCategory(category);
    else setLocalCollapsed(list => list.includes(category) ? list.filter(id => id !== category) : [...list, category]);
  };
  const groupId = useId();
  if (!script) return <div className="game-empty"><CircleHelp size={36} /><h3>剧本尚未选定</h3><p>说书人选定剧本后，角色、能力与夜晚顺序将在这里展开。</p></div>;
  const roles = snapshot.roles.filter(role => (script.roles.includes(role.icon) || (selection?.kind === 'roles' && selection.eligible.includes(role.icon)))).map(role => roleById(role.icon) ?? { id: role.icon, name: role.name, category: role.team, text: '请按服务器提供的行动提示操作。', icon: `/char-avatar/${role.icon}.webp` });
  const card = (role: Role) => {
    const selecting = selection?.kind === 'roles'; const eligible = !selecting || canPick(selection, role.id); const selected = selection?.selected.includes(role.id);
    return <button key={role.id} className={`script-role ${selecting && eligible ? 'script-role--eligible' : ''} ${selected ? 'script-role--selected' : ''}`} aria-pressed={selecting ? selected : undefined} disabled={!eligible} onClick={() => selecting && choose(role.id)} aria-label={`${role.name}：${role.text}${selecting ? eligible ? '，可选择' : '，不可选' : ''}`}>
      <RoleIcon role={role} /><span className="script-role__identity"><strong><RoleName id={role.id} fallback={role.name} /></strong><small>{CATEGORY_NAMES[role.category]}</small></span><span className="script-role__text">{role.text}</span>{selected && <Check size={18} />}
    </button>;
  };
  const artwork = scriptById(script.id)?.icon;
  return <div className="script-info"><div className="script-info__heading">{artwork ? <img src={artwork} alt="" /> : <CircleHelp className="script-info__icon" size={48} aria-hidden="true" />}<div><h2>{script.name}</h2><p>{`${script.minPlayers}–${script.maxPlayers} 人`}</p></div></div>
    {(Object.keys(CATEGORY_NAMES) as Category[]).map(category => {
      const closed = collapsed.includes(category);
      const contentId = `${groupId}-${category}`;
      return <section className="role-group" key={category}>
        <button className="role-group__title" id={`${contentId}-title`} aria-controls={contentId} aria-expanded={!closed} onClick={() => toggleCategory(category)}><span>{CATEGORY_NAMES[category]}<small>{roles.filter(role => role.category === category).length}</small></span><ChevronDown size={16} aria-hidden="true" /></button>
        <div id={contentId} className={`role-group__content${closed ? ' role-group__content--collapsed' : ''}`} role="region" aria-labelledby={`${contentId}-title`} aria-hidden={closed} inert={closed}>
          <div className="role-group__clip"><div className="role-group__roles">{roles.filter(role => role.category === category).map(card)}</div></div>
        </div>
      </section>;
    })}
  </div>;
}
