import { useRef, useState } from 'react';
import { ArrowDown, ArrowUp, GripVertical, X } from 'lucide-react';
import { ViewportRoleIcon } from '../../shared/roles/RoleIcon';
import { CATEGORY_NAMES, iconRole, type WorkshopRole } from './roles';
import { useRoleDrag } from './useRoleDrag';
import type { WorkshopRoster } from './useWorkshopRoster';

const byName = new Intl.Collator('zh-CN').compare;
// 按中文能力的常用起句归类，同类短文在前。展示顺序与规则引擎的夜序相互独立。
const abilityStarts = [
  /^(在你的首个夜晚|你的首夜|开始得知)/,
  /^每(个夜晚|夜)(?!\*)/,
  /^(每(个夜晚|夜)\*|除首夜外)/,
  /^(每个白天|每天)/,
  /^每局/,
  /^你/,
  /^当/,
  /^(如果|若)/,
  /^第/,
];
function abilityGroup(role: WorkshopRole) {
  const index = abilityStarts.findIndex(prefix => prefix.test(role.text));
  return index === -1 ? abilityStarts.length : index;
}

export function ScriptRoleOrder({ roster }: { roster: WorkshopRoster }) {
  const { items, grouped, reorder, group } = roster;
  const list = useRef<HTMLOListElement>(null);
  const [notice, setNotice] = useState('');
  function sort(byAbility: boolean) {
    const sorted = [...items].sort((a, b) =>
      (byAbility && (abilityGroup(a) - abilityGroup(b) || a.text.length - b.text.length))
      || byName(a.name, b.name));
    reorder(sorted.map(role => role.id));
    setNotice(byAbility ? '已按能力排序' : '已按名称排序');
  }
  function move(from: string, to: string) {
    const index = items.findIndex(role => role.id === to);
    roster.move(from, to);
    setNotice(items.find(role => role.id === from)!.name + '已移至第 ' + (index + 1) + ' 位');
    requestAnimationFrame(() => list.current?.children[index]?.scrollIntoView?.({ block: 'nearest' }));
  }
  const { bind } = useRoleDrag(move);
  return <div className="script-order">
    <div className="script-design__segments" role="group" aria-label="角色分组">
      <button type="button" aria-pressed={grouped} onClick={() => group(true)}>按类型分组</button>
      <button type="button" aria-pressed={!grouped} onClick={() => group(false)}>自由混排</button>
    </div>
    <div className="script-order__actions">
      <button type="button" onClick={() => sort(true)} disabled={!items.length} title="按能力起句归类，同类短文在前">按能力排序</button>
      <button type="button" onClick={() => sort(false)} disabled={!items.length}>按名称排序</button>
    </div>
    <p className="field__hint">{items.length ? '拖动调整顺序，跨类型移动会切换为自由混排。' : '先从角色库选择角色。'}</p>
    <span className="sr-only" role="status">{notice}</span>
    <ol className="script-order__list" ref={list} aria-label="角色顺序" data-role-scroll>
      {items.map((role, index) => {
        const category = role.category && CATEGORY_NAMES[role.category];
        const { 'data-dragging': dragging, 'data-target': target, ...handle } = bind(role.id);
        return <li key={role.id} data-category={role.category} data-sort-role={role.id} data-dragging={dragging} data-target={target}>
          {grouped && category && role.category !== items[index - 1]?.category && <h4>{category}</h4>}
          <div className="script-order__row">
            <span className="script-order__handle" aria-hidden="true" title="拖动调整顺序" {...handle}><GripVertical size={17} /></span>
            <ViewportRoleIcon role={iconRole(role)} size={30} />
            <span className="script-order__name" title={role.text}>{role.name}{!grouped && <small>{category}</small>}</span>
            <button type="button" aria-label={'上移' + role.name} disabled={!index}
              onClick={() => move(role.id, items[index - 1]!.id)}><ArrowUp size={16} /></button>
            <button type="button" aria-label={'下移' + role.name} disabled={index === items.length - 1}
              onClick={() => move(role.id, items[index + 1]!.id)}><ArrowDown size={16} /></button>
            <button type="button" aria-label={'移除' + role.name} onClick={() => roster.toggle(role.id)}><X size={16} /></button>
          </div>
        </li>;
      })}
    </ol>
  </div>;
}
