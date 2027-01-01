import { useCopy } from '../../shared/i18n';
import { useMemo } from 'react';
import { ChevronRight, Swords, X } from 'lucide-react';
import { scriptInteractions } from '../../shared/roles/scriptInteractions';
import { ViewportRoleIcon } from '../../shared/roles/RoleIcon';
import { CATEGORY_NAMES, SCRIPT_CATEGORIES, iconRole, workshopRole, type WorkshopRole } from './roles';

export function ScriptPreview({ roles, onRemove }: {
  roles: readonly string[];
  onRemove?(id: string): void;
}) {
  const { t } = useCopy();
  const grouped = useMemo(() => {
    const resolved = roles.map(workshopRole);
    return SCRIPT_CATEGORIES
      .map(category => ({
        category,
        items: resolved.filter(role => role.category === category),
      }))
      .filter(group => group.items.length > 0);
  }, [roles]);

  const jinxes = useMemo(() => scriptInteractions(roles), [roles]);

  return <section className="script-preview" aria-label="剧本预览">
    {onRemove && <div className="script-preview__header">
      <h3>剧本预览</h3>
    </div>}

    {grouped.length === 0 ? (
      <p className="script-preview__empty muted">从左侧点击角色加入剧本，这里会实时展示完整角色单与技能说明。</p>
    ) : (
      <div className="script-preview__body">
        {grouped.map(({ category, items }) => (
          <details className="script-preview__group" data-category={category} key={category} open={!onRemove}>
            <summary className="script-preview__group-summary">
              <h4>{CATEGORY_NAMES[category]}<span>{items.length}</span></h4>
              <ChevronRight size={14} className="script-preview__group-chevron" aria-hidden="true" />
            </summary>
            <ul className="script-preview__list">
              {items.map((role: WorkshopRole) => (
                <li key={role.id} className="script-preview__card" data-category={category}>
                  <div className="script-preview__card-top">
                    <ViewportRoleIcon role={iconRole(role)} size={34} />
                    <strong className="script-preview__name">{role.name}</strong>
                    {onRemove && <button
                      type="button"
                      className="script-preview__remove"
                      aria-label={`移除${role.name}`}
                      title={`移除${role.name}`}
                      onClick={() => onRemove(role.id)}
                    >
                      <X size={14} aria-hidden="true" />
                    </button>}
                  </div>
                  {role.text && <p className="script-preview__text">{role.text}</p>}
                </li>
              ))}
            </ul>
          </details>
        ))}

        {jinxes.length > 0 && (
          <div className="script-preview__jinxes">
            <h4><Swords size={14} aria-hidden="true" />{t('相克规则')}<span>{jinxes.length}</span></h4>
            <ul>
              {jinxes.map(rule => {
                const pair = rule.participantIds.map(id => workshopRole(id).name).join(' × ');
                return <li key={rule.id}>
                  <strong>{pair}</strong>
                  <span>{rule.text}</span>
                </li>;
              })}
            </ul>
          </div>
        )}
      </div>
    )}
  </section>;
}
