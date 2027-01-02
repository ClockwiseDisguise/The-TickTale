import { useCopy } from '../../../shared/i18n';
import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, Search, X } from 'lucide-react';
import { matchesRoleSearch } from '../../../shared/roles/catalog';
import { RoleIcon } from '../../../shared/roles/RoleIcon';
import { extraRoleById, extraRoles, type ExtraRole } from '../../../shared/roles/roomCatalog';
import { Modal } from '../../../shared/ui/Modal';
import type { TableControls } from './useTableExtras';

const travelers = extraRoles.filter(role => role.category === 'traveler');
const fabled = extraRoles.filter(role => role.category === 'fabled');

export function Emblem({ role }: { role?: ExtraRole }) {
  return <span className={`table-emblem table-emblem--${role?.category}`}><RoleIcon role={role} size={31} /></span>;
}

export function RoleGrid({ category, selected, current, taken = [], reserved = [], onChoose }: {
  category: ExtraRole['category']; selected: string[]; current?: string; taken?: string[]; reserved?: string[]; onChoose(id: string): void;
}) {
  const { t } = useCopy();
  const items = category === 'traveler' ? travelers : fabled;
  const [query, setQuery] = useState('');
  const [source, setSource] = useState('');
  const grid = useRef<HTMLDivElement>(null);
  const results = items.filter(role => (!source || role.source === source)
    && matchesRoleSearch(role, query, role.source + ' ' + role.text))
    .sort((a, b) => Number(taken.includes(a.id) || reserved.includes(a.id)) - Number(taken.includes(b.id) || reserved.includes(b.id)));
  const focus = extraRoleById(current);
  useEffect(() => { if (grid.current) grid.current.scrollTop = 0; }, [query, source]);
  return <>
    <div className="extras-find">
      <div className="extras-search">
        <Search size={16} aria-hidden="true" />
        <input placeholder={t('搜索角色或能力')} aria-label={t('搜索角色或能力')} value={query} onChange={event => setQuery(event.target.value)} />
        {query && <button type="button" onClick={() => setQuery('')} aria-label="清空搜索"><X size={15} /></button>}
      </div>
      <select aria-label="按来源筛选" value={source} onChange={event => setSource(event.target.value)}>
        <option value="">全部来源</option>
        {[...new Set(items.map(role => role.source))].map(label => <option key={label} value={label}>{label}</option>)}
      </select>
    </div>
    <div className="extras-library" role="group" aria-label="角色库" ref={grid}>
      {results.map(role => {
        const status = reserved.includes(role.id) ? t('已预约') : taken.includes(role.id) ? '已在场' : '';
        const chosen = selected.includes(role.id);
        return <button type="button" key={role.id} className="extras-tile" disabled={!!status}
          aria-pressed={chosen} aria-label={role.name + (status ? '，' + status : '')} onClick={() => onChoose(role.id)}>
          <Emblem role={role} /><span>{role.name}</span>
          {status ? <small>{status}</small> : chosen && <i><Check size={12} strokeWidth={3} /></i>}
        </button>;
      })}
      {!results.length && <div className="extras-nothing">没有匹配的角色
        <button type="button" onClick={() => { setQuery(''); setSource(''); }}>{t('清除筛选')}</button>
      </div>}
    </div>
    <div className="extras-description" role="status">
      {focus ? <><strong>{focus.name}</strong><span>{focus.text}</span></>
        : <span>{category === 'fabled' ? '可多选，点「完成」后生效。' : '点选角色，查看能力。'}</span>}
    </div>
  </>;
}

export function RoleLibrary({ controls, readOnly }: { controls: TableControls; readOnly: boolean }) {
  const { t } = useCopy();
  const { table, manage, commit, blocked } = controls;
  const [ids, setIds] = useState(table.fabled);
  const [current, select] = useState<string>();
  function toggle(id: string) {
    select(id);
    if (!readOnly) setIds(previous => previous.includes(id) ? previous.filter(item => item !== id) : [...previous, id]);
  }
  function save() {
    if (ids.length === table.fabled.length && ids.every(id => table.fabled.includes(id))) return manage();
    commit({ kind: 'fabled', roles: ids }, manage);
  }
  return <Modal title={readOnly ? '旅行者角色库' : t('选择传奇')} period="theme" onClose={manage}
    footer={<div className="table-actions">
      <button type="button" className="table-subtle" onClick={manage}><ArrowLeft size={15} />{t('返回')}</button>
      {readOnly ? <span className="extras-count">共 {travelers.length} 个角色</span>
        : <button type="button" className="button button--primary" disabled={blocked} onClick={save}>完成 · 已选 {ids.length}</button>}
    </div>}>
    <div className="table-panel extras-catalog">
      <RoleGrid category={readOnly ? 'traveler' : 'fabled'} onChoose={toggle}
        selected={readOnly ? (current ? [current] : []) : ids} current={current} />
    </div>
  </Modal>;
}
