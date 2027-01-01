import { useCopy } from '../../shared/i18n';
import { memo, useMemo } from 'react';
import { Check } from 'lucide-react';
import type { Category } from '../../shared/roles/catalog';
import { ViewportRoleIcon } from '../../shared/roles/RoleIcon';
import { CATEGORY_NAMES, SCRIPT_CATEGORIES, WORKSHOP_ROLES, iconRole, matchesQuery, type WorkshopRole } from './roles';

const groups = SCRIPT_CATEGORIES.map(category => ({
  category, roles: WORKSHOP_ROLES.filter(role => role.category === category),
}));

const RoleOption = memo(function RoleOption({ role, selected, onToggle, detailed }: {
  role: WorkshopRole;
  selected: boolean;
  detailed: boolean;
  onToggle(id: string): void;
}) {
  const { label, ability } = useCopy();
  return <button type="button" className="script-role-option" data-category={role.category}
    aria-label={label(role.name)} aria-description={ability(role)} aria-pressed={selected} title={ability(role) || label(role.name)} onClick={() => onToggle(role.id)}>
    {selected && <span className="script-role-option__check" aria-hidden="true"><Check size={12} /></span>}
    <ViewportRoleIcon role={iconRole(role)} size={42} />
    <span>{label(role.name)}{detailed && <small>{ability(role)}</small>}</span>
  </button>;
});

export const ScriptRolePicker = memo(function ScriptRolePicker({ query, selected, counts, unavailable, onToggle, activeCategory, onFilter, detailed }: {
  query: string;
  selected: ReadonlySet<string>;
  counts: ReadonlyMap<Category, number>;
  unavailable: readonly WorkshopRole[];
  activeCategory: 'all' | Category;
  onFilter(category: 'all' | Category): void;
  detailed: boolean;
  onToggle(id: string): void;
}) {
  const { label, ability, english, t } = useCopy();
  const searching = query.trim().length > 0;
  const visibleGroups = useMemo(() => {
    const filtered = activeCategory === 'all' ? groups : groups.filter(group => group.category === activeCategory);
    if (!searching) return filtered;
    return filtered.map(({ category, roles }) => ({
      category, roles: roles.filter(role => matchesQuery(role, query, role.text) || (english && (label(role.name) + ' ' + ability(role)).toLowerCase().includes(query.trim().toLowerCase()))),
    })).filter(group => group.roles.length > 0);
  }, [query, searching, activeCategory, english, label, ability]);

  return <>
    <div className="script-editor__filters" role="group" aria-label={t('按阵营筛选')}>
      <button type="button" data-category="all" aria-pressed={activeCategory === 'all'} onClick={() => onFilter('all')}>
        {t('全部')}<span>{selected.size}</span>
      </button>
      {SCRIPT_CATEGORIES.map(category => <button key={category} type="button" data-category={category}
        aria-pressed={activeCategory === category} onClick={() => onFilter(category)}>
        {label(CATEGORY_NAMES[category])}<span>{counts.get(category) ?? 0}</span>
      </button>)}
    </div>

    <div className="script-role-results" key={activeCategory + (searching ? '-search' : '')}>
      {visibleGroups.length === 0 && <p className="muted">没有匹配的角色。</p>}
      {visibleGroups.map(({ category, roles }) => <section className="script-role-group" data-category={category} key={category} aria-label={label(CATEGORY_NAMES[category])}>
        <h3>{label(CATEGORY_NAMES[category])}<span>{english ? searching ? `${roles.length} matches` : `${counts.get(category) ?? 0} / ${roles.length} selected` : searching ? `匹配 ${roles.length}` : `已选 ${counts.get(category) ?? 0} / ${roles.length}`}</span></h3>
        <div className={detailed ? 'script-role-grid is-detailed' : 'script-role-grid'}>
          {roles.map(role => <RoleOption key={role.id} role={role} selected={selected.has(role.id)} onToggle={onToggle} detailed={detailed} />)}
        </div>
      </section>)}

      {unavailable.length > 0 && <section className="script-role-group script-role-group--unavailable" aria-label="当前不可用的角色">
        <h3>当前不可用<span>{unavailable.length}</span></h3>
        <p className="muted">这些角色已不在当前构建的注册表中，剧本仍会保留它们；移除后才能在房间中选用。</p>
        <div className="script-role-grid">
          {unavailable.map(role => <button type="button" key={role.id} className="script-role-option" aria-pressed onClick={() => onToggle(role.id)}
            title={ability(role)} aria-label={english ? `Remove ${label(role.name)}` : `移除${role.name}`}>
            <ViewportRoleIcon role={iconRole(role)} size={42} />
            <span>{label(role.name)}</span>
          </button>)}
        </div>
      </section>}
    </div>
  </>;
});
