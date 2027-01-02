import { useCopy } from '../../../shared/i18n';
import { useState } from 'react';
import { Check, Search } from 'lucide-react';
import { CATEGORY_NAMES, matchesRoleSearch, roleById, type Category, type Role } from '../../../shared/roles/catalog';
import { ViewportRoleIcon } from '../../../shared/roles/RoleIcon';
import { FactionRoleName } from '../text/GameText';
import './ability-library.css';

/** Use only the public script for ordering, never the roles dealt to seats. */
function roleGroups(script: readonly string[], eligible: readonly string[]) {
  const remaining = new Map<string, { id: string; role: Role }>();
  for (const id of eligible) {
    const role = roleById(id);
    if (role) remaining.set(role.id, { id, role });
  }
  const current = script.flatMap(id => {
    const entry = remaining.get(roleById(id)?.id ?? id);
    if (!entry) return [];
    remaining.delete(entry.role.id);
    return [entry];
  });
  return [
    { title: '本局剧本', entries: current },
    { title: '剧本外角色', entries: [...remaining.values()] },
  ];
}

export function AbilityLibrary({ script, eligible, selected, onPick, byCategory, marker, groupNote, details, unavailable, categories = Object.keys(CATEGORY_NAMES) as Category[] }: {
  unavailable?: Map<string,string>;
  byCategory?: boolean;
  groupNote?(title:string): React.ReactNode;
  details?: boolean;
  marker?(id:string): React.ReactNode;
  script: readonly string[]; eligible: readonly string[]; selected: readonly string[];
  categories?: readonly Category[]; onPick(id: string): void;
}) {
  const { t } = useCopy();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<Category | 'all'>('all');
  const ordered = roleGroups(script, eligible);
  const groups = byCategory ? categories.map(key => ({ title: CATEGORY_NAMES[key], entries: ordered[0]!.entries.filter(e => e.role.category === key) })) : ordered;
  const visible = groups.map(group => ({ ...group, entries: group.entries.filter(({ role }) =>
    (category === 'all' || role.category === category) && matchesRoleSearch(role, query, role.text)) }));
  return <div className="ability-picker">
      {!byCategory && <><label className="ability-picker__search">
        <Search size={17} aria-hidden="true" />
        <input type="search" aria-label={t('搜索角色或能力')} placeholder={t('搜索角色或能力')} value={query}
          onChange={event => setQuery(event.target.value)} />
      </label>
      <div className="ability-picker__filters" role="group" aria-label={t('按角色类型筛选')}>
        <button type="button" aria-pressed={category === 'all'} onClick={() => setCategory('all')}>{t('全部')}</button>
        {categories.map(key => <button type="button" key={key} aria-pressed={category === key}
          onClick={() => setCategory(key)}>{CATEGORY_NAMES[key]}</button>)}
      </div></>}
      <div className="ability-picker__results" key={category + query}>
        {visible.every(group => !group.entries.length) && <p role="status">{t('没有匹配的角色，请更换关键词或类型。')}</p>}
        {visible.map(({ title, entries }) => !!entries.length && <section key={title} aria-label={title}>
          <h3>{title}<small>{entries.length}</small>{groupNote?.(title)}</h3>
          <div className="ability-picker__grid">
            {entries.map(({ id, role }) => <button key={role.id} type="button" aria-label={role.name}
              disabled={unavailable?.has(id)} aria-description={unavailable?.get(id) ?? role.text} title={unavailable?.get(id) ?? role.text} aria-pressed={selected.includes(id)} onClick={() => onPick(id)}>
              <ViewportRoleIcon role={role} size={42} />
              {details ? <span className="pool-candidate"><FactionRoleName id={role.id} /><span>{role.text}</span></span> : <FactionRoleName id={role.id} />}
              {marker?.(id) ?? (selected.includes(id) && <Check size={15} aria-hidden="true" />)}
            </button>)}
          </div>
        </section>)}
      </div>
    </div>;
}
