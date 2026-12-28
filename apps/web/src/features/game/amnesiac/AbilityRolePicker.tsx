import { useId, useState } from 'react';
import { BookOpen, Check, Search } from 'lucide-react';
import { CATEGORY_NAMES, matchesRoleSearch, ROLES, roleById, type Category, type Role } from '../../../shared/roles/catalog';
import { RoleIcon, ViewportRoleIcon } from '../../../shared/roles/RoleIcon';
import { Modal } from '../../../shared/ui/Modal';
import type { NightAction, RoomSnapshot } from '../model';
import { FactionRoleName } from '../text/GameText';
import './ability-role-picker.css';

type Props = {
  snapshot: Pick<RoomSnapshot, 'script' | 'phase'>;
  label: string;
  disabled?: boolean;
  selected?: string;
  eligible?: readonly string[];
  onChange(role: Pick<Role, 'id' | 'name'>): void;
};

const categories = Object.keys(CATEGORY_NAMES) as Category[];
const publicRoles = ROLES.map(role => role.id);

export function hiddenAbilityPicker(snapshot: RoomSnapshot, action: NightAction) {
  const decision = action.decision;
  if (snapshot.viewer === 'storyteller' && decision?.kind === 'storyteller' && decision.type === 'chooseRole'
    && (decision.roleId ?? action.roleId).toLowerCase() === 'amnesiac') {
    return { snapshot, label: '选择隐藏能力', eligible: action.eligibleRoles };
  }
}

/** Use only the public script for ordering, never the roles dealt to seats. */
function roleGroups(script: readonly string[], eligible: readonly string[]) {
  const remaining = new Map<string, { id: string; role: Role }>();
  for (const id of eligible) {
    const role = roleById(id);
    if (role && role.id !== 'Amnesiac') remaining.set(role.id, { id, role });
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

export function AbilityRolePicker(props: Props) {
  const [open, setOpen] = useState(false);
  const selectionId = useId();
  const selected = roleById(props.selected);
  return <>
    <button type="button" className="button button--secondary ability-picker-trigger" aria-haspopup="dialog"
      aria-label={props.label} aria-describedby={selected ? selectionId : undefined}
      disabled={props.disabled || props.eligible?.length === 0} onClick={() => setOpen(true)}>
      {selected ? <><RoleIcon role={selected} size={36} /><span id={selectionId}>{selected.name}</span>更换</>
        : <><BookOpen size={18} />{props.label}</>}
    </button>
    {open && <AbilityDialog {...props} close={() => setOpen(false)} />}
  </>;
}

function AbilityDialog({ snapshot, eligible = publicRoles, selected, disabled, label, onChange, close }: Props & { close(): void }) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<Category | 'all'>('all');
  const [draft, setDraft] = useState(roleById(selected)?.id);
  const groups = roleGroups(snapshot.script?.roles ?? [], eligible);
  const pick = groups.flatMap(group => group.entries).find(entry => entry.role.id === draft);
  const visible = groups.map(group => ({ ...group, entries: group.entries.filter(({ role }) =>
    (category === 'all' || role.category === category) && matchesRoleSearch(role, query, role.text)) }));
  function confirm() {
    if (disabled || !pick) return;
    onChange({ id: pick.id, name: pick.role.name });
    close();
  }
  return <Modal title={label} period={snapshot.phase === 'day' ? 'day' : 'night'} onClose={close}
    footer={<div className="ability-picker__footer">
      <div className="ability-picker__preview" aria-live="polite">
        {pick ? <>
          <strong><FactionRoleName id={pick.role.id} /> · {CATEGORY_NAMES[pick.role.category]}</strong>
          <span>{pick.role.text}</span>
        </> : <span>点选角色查看能力</span>}
      </div>
      <button type="button" className="button button--primary" disabled={disabled || !pick} onClick={confirm}>
        <Check size={16} />确认选择
      </button>
    </div>}>
    <div className="ability-picker">
      <label className="ability-picker__search">
        <Search size={17} aria-hidden="true" />
        <input type="search" aria-label="搜索角色或能力" placeholder="搜索角色或能力" value={query}
          onChange={event => setQuery(event.target.value)} />
      </label>
      <div className="ability-picker__filters" role="group" aria-label="按角色类型筛选">
        <button type="button" aria-pressed={category === 'all'} onClick={() => setCategory('all')}>全部</button>
        {categories.map(key => <button type="button" key={key} aria-pressed={category === key}
          onClick={() => setCategory(key)}>{CATEGORY_NAMES[key]}</button>)}
      </div>
      <div className="ability-picker__results" key={category + query}>
        {visible.every(group => !group.entries.length) && <p role="status">没有匹配的角色，请更换关键词或类型。</p>}
        {visible.map(({ title, entries }) => !!entries.length && <section key={title} aria-label={title}>
          <h3>{title}<small>{entries.length}</small></h3>
          <div className="ability-picker__grid">
            {entries.map(({ role }) => <button key={role.id} type="button" aria-label={role.name}
              aria-description={role.text} title={role.text} aria-pressed={pick?.role === role} onClick={() => setDraft(role.id)}>
              <ViewportRoleIcon role={role} size={42} />
              <FactionRoleName id={role.id} />
              {pick?.role === role && <Check size={15} aria-hidden="true" />}
            </button>)}
          </div>
        </section>)}
      </div>
    </div>
  </Modal>;
}
