import { useCopy } from '../../../shared/i18n';
import { useId, useMemo, useState } from 'react';
import { Check, ChevronDown, CircleHelp } from 'lucide-react';
import { scriptInteractions } from '../../../shared/roles/scriptInteractions';
import { scriptNightOrder, type NightOrderNode } from '../../../shared/roles/scriptNightOrder';
import { CATEGORY_NAMES, CUSTOM_SCRIPT_ICON, roleById, scriptById, type Role, type ScriptPreset } from '../../../shared/roles/catalog';
import { RoleIcon } from '../../../shared/roles/RoleIcon';
import { ScriptImageExport } from '../../scripts/ScriptImageExport';
import { ActionIcon } from '../night/ActionIcon';
import { FactionRoleName, roleTone } from '../text/GameText';
import type { Category, RoomSnapshot } from '../model';
import { canPick, type Selection } from '../selection/types';
import { TruthBadge } from '../selection/SelectionTokens';

interface ScriptInfoSnapshot {
  script: Pick<ScriptPreset, 'id' | 'name' | 'minPlayers' | 'maxPlayers' | 'roles'> | null;
  roles: readonly (Role | Pick<RoomSnapshot['roles'][number], 'icon' | 'name' | 'team'>)[];
  interactionRules?: RoomSnapshot['interactionRules'];
}

type ScriptInfoProps<T extends ScriptInfoSnapshot> = {
  snapshot: T;
  collapsedCategories?: Category[];
  onToggleCategory?(category: Category): void;
} & (
  | { selection: Selection | null; choose(id: string): void; onOpenRole?: never }
  | { selection?: never; choose?: never; onOpenRole(id: string): void }
);

export function ScriptInfo<T extends ScriptInfoSnapshot>({ snapshot, selection, choose, collapsedCategories, onToggleCategory, onOpenRole }: ScriptInfoProps<T>) {
  const { t, label: translate, scriptName, ability, english } = useCopy();
  const script = snapshot.script; const [localCollapsed, setLocalCollapsed] = useState<Category[]>([]);
  const [jinxesCollapsed, setJinxesCollapsed] = useState(false);
  const [orderCollapsed, setOrderCollapsed] = useState(false);
  const collapsed = collapsedCategories ?? localCollapsed;
  const toggleCategory = (category: Category) => {
    if (onToggleCategory) onToggleCategory(category);
    else setLocalCollapsed(list => list.includes(category) ? list.filter(id => id !== category) : [...list, category]);
  };
  const groupId = useId();
  const availableRoles = useMemo(() => snapshot.roles.map(role => 'category' in role ? role : roleById(role.icon)
    ?? { id: role.icon, name: role.name, category: role.team, text: '请按行动提示操作。', icon: `/char-avatar/${role.icon}.webp` }),
  [snapshot.roles]);
  const nightOrder = useMemo(() => scriptNightOrder(availableRoles.filter(role => script?.roles.includes(role.id))),
    [script, availableRoles]);
  const jinxes = useMemo(() => scriptInteractions(script?.roles ?? [], snapshot.interactionRules?.rules),
    [script, snapshot.interactionRules]);
  if (!script) return <div className="game-empty"><CircleHelp size={36} /><h3>{t('剧本尚未选定')}</h3><p>{t('说书人选定剧本后，角色与能力列表将在此展示。')}</p></div>;
  const roles = availableRoles.filter(role => script.roles.includes(role.id) || (selection?.kind === 'roles' && selection.eligible.includes(role.id)));
  const card = (role: Role) => {
    const selecting = selection?.kind === 'roles';
    const eligible = onOpenRole ? !!roleById(role.id) : !selecting || canPick(selection, role.id);
    const selected = selection?.selected.includes(role.id);
    const truthful = selecting && eligible && selection.truthfulId === role.id && 'viewer' in snapshot && snapshot.viewer === 'storyteller';
    const activate = selecting ? choose : onOpenRole;
    return <button key={role.id} className={`script-role ${selecting && eligible ? 'script-role--eligible' : ''} ${selected ? 'script-role--selected' : ''}`} aria-pressed={selecting ? selected : undefined} disabled={!eligible} onClick={() => activate?.(role.id)} aria-label={translate(role.name) + (english ? ': ' : '：') + ability(role) + (selecting ? english ? eligible ? ', available' : ', unavailable' : translate(eligible ? '，可选择' : '，不可选') : '')}
      aria-description={truthful ? t('真实结果') : undefined}>
      {truthful && <TruthBadge />}
      <RoleIcon role={role.icon ? role : undefined} /><span className="script-role__identity"><strong><FactionRoleName id={role.id} fallback={role.name} /></strong><small>{translate(CATEGORY_NAMES[role.category])}</small></span><span className="script-role__text">{ability(role)}</span>{selected && <Check size={18} />}
    </button>;
  };
  const renderOrderRow = (label: string, items: NightOrderNode[]) => (
    <div className="script-night-order__block">
      <h4 className="script-night-order__label">{label}</h4>
      <ol className="script-night-order__list" aria-label={`${label}行动顺序`}>
        {items.map(item => (
          <li key={item.id} className="script-night-order__item" title={translate(item.label)}>
            <span className="script-night-order__icon"><ActionIcon roleId={item.id} size={32} /></span>
            <span className={`script-night-order__name${item.category ? ` script-night-order__name--${item.category}` : item.tone ? ` script-night-order__name--${item.tone}` : ''}`}>{translate(item.label)}</span>
          </li>
        ))}
      </ol>
    </div>
  );
  const preset = scriptById(script.id);
  const jinxContentId = `${groupId}-jinxes`;
  const orderContentId = `${groupId}-night-order`;
  return <div className="script-info">
    {!onOpenRole && <div className="script-info__heading">
      <img src={preset?.icon ?? CUSTOM_SCRIPT_ICON} alt="" />
      <div><h2>{scriptName(script.id, script.name)}</h2><p>{script.minPlayers === script.maxPlayers ? script.minPlayers : `${script.minPlayers}–${script.maxPlayers}`} {t('人')}</p></div>
      <ScriptImageExport script={script} rules={snapshot.interactionRules?.rules} />
    </div>}
    {preset?.editionNote && <p className="muted">{preset.editionNote}</p>}
    {(Object.keys(CATEGORY_NAMES) as Category[]).map(category => {
      const closed = collapsed.includes(category);
      const contentId = `${groupId}-${category}`;
      return <section className="role-group" key={category}>
        <button className="role-group__title" data-tone={roleTone(category)} data-role-kind={category} id={`${contentId}-title`} aria-controls={contentId} aria-expanded={!closed} onClick={() => toggleCategory(category)}><span>{translate(CATEGORY_NAMES[category])}<small>{roles.filter(role => role.category === category).length}</small></span><ChevronDown size={16} aria-hidden="true" /></button>
        <div id={contentId} className={`role-group__content${closed ? ' role-group__content--collapsed' : ''}`} role="region" aria-labelledby={`${contentId}-title`} aria-hidden={closed} inert={closed}>
          <div className="role-group__clip"><div className="role-group__roles">{roles.filter(role => role.category === category).map(card)}</div></div>
        </div>
      </section>;
    })}
    {jinxes.length > 0 && <section className="role-group script-jinxes">
      <button className="role-group__title" id={`${jinxContentId}-title`} aria-controls={jinxContentId} aria-expanded={!jinxesCollapsed} onClick={() => setJinxesCollapsed(value => !value)}><span>{t('相克规则')}<small>{jinxes.length}</small></span><ChevronDown size={16} aria-hidden="true" /></button>
      <div id={jinxContentId} className={`role-group__content${jinxesCollapsed ? ' role-group__content--collapsed' : ''}`} role="region" aria-labelledby={`${jinxContentId}-title`} aria-hidden={jinxesCollapsed} inert={jinxesCollapsed}>
        <div className="role-group__clip">
          <ul className="script-jinxes__list">
            {jinxes.map(rule => (
              <li key={rule.id} className="script-jinxes__item">
                <div className="script-jinxes__pair">
                  {rule.roles.map((role, index) => (
                    <span key={rule.participantIds[index]} className="script-jinxes__role">
                      {index > 0 && <span className="script-jinxes__sep" aria-hidden="true">×</span>}
                      {role && <RoleIcon role={role} size={22} />}
                      <strong>{role ? <FactionRoleName id={role.id} /> : rule.participantIds[index]}</strong>
                    </span>
                  ))}
                </div>
                <p className="script-jinxes__text">{rule.text}</p>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>}
    <section className="role-group script-night-order">
      <button className="role-group__title" id={`${orderContentId}-title`} aria-controls={orderContentId} aria-expanded={!orderCollapsed} onClick={() => setOrderCollapsed(value => !value)}><span>{t('行动顺序')}</span><ChevronDown size={16} aria-hidden="true" /></button>
      <div id={orderContentId} className={`role-group__content${orderCollapsed ? ' role-group__content--collapsed' : ''}`} role="region" aria-labelledby={`${orderContentId}-title`} aria-hidden={orderCollapsed} inert={orderCollapsed}>
        <div className="role-group__clip">
          <div className="script-night-order__body">
            {renderOrderRow(t('首夜'), nightOrder.firstNight)}
            {renderOrderRow(t('其他夜晚'), nightOrder.otherNights)}
          </div>
        </div>
      </div>
    </section>
  </div>;
}
