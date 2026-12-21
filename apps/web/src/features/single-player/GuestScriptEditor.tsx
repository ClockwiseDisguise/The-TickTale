import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronRight, Feather, FileUp, Search } from 'lucide-react';
import { scriptFeasibility } from '@ticktale/core';
import type { ScriptDto } from '@ticktale/protocol';
import { CATEGORY_NAMES, roleById, type Category } from '../../shared/roles/catalog';
import { RoleIcon } from '../../shared/roles/RoleIcon';
import { Modal } from '../../shared/ui/Modal';
import type { RoomSnapshot } from '../game/model';
import { preparationRegistry } from '../game/preparation/rules';
import { ScriptJsonImport } from '../scripts/ScriptJsonImport';
import { ScriptJsonExport } from '../scripts/ScriptJsonExport';

type Props = { snapshot: RoomSnapshot; disabled: boolean; onSelect(script: ScriptDto): void };

export function GuestScriptButton(props: Props) {
  const [open, setOpen] = useState(false);
  const script = props.snapshot.script;
  const editing = script?.id.startsWith('guest-');
  return <>
    <button type="button" className="guest-compose" disabled={props.disabled} onClick={() => setOpen(true)}>
      <Feather size={18} /><strong>{editing ? '编辑剧本' : '自定义剧本'}</strong>
      <span>{script ? editing ? script.name : `从《${script.name}》修改` : '自由搭配角色'}</span><ChevronRight size={16} />
    </button>
    {open && <GuestScriptEditor {...props} onClose={() => setOpen(false)} />}
  </>;
}

function GuestScriptEditor({ snapshot, disabled, onSelect, onClose }: Props & { onClose(): void }) {
  const { script } = snapshot;
  const available = snapshot.roles.filter(role => role.enabled);
  const availableIds = new Set(available.map(role => role.id));
  const [name, setName] = useState(script?.id.startsWith('guest-') ? script.name : script ? script.name + '改编' : '');
  // 投影剧本里的角色使用界面图标 ID，交给开局配置时还原为规则引擎的角色 ID。
  const [chosen, setChosen] = useState(() => new Set(script?.roles.flatMap(id =>
    available.find(role => role.icon === id || role.id === id)?.id ?? [])));
  const [importing, setImporting] = useState(false);
  const [category, setCategory] = useState<Category>('townsfolk');
  const [query, setQuery] = useState('');
  const [selectedOnly, setSelectedOnly] = useState(false);
  const filter = query.trim().toLowerCase();
  const visible = available.filter(role => selectedOnly ? chosen.has(role.id)
    : filter ? role.name.includes(filter) || role.id.toLowerCase().includes(filter) : role.team === category);
  const listKey = selectedOnly ? 'selected' : filter ? `search:${filter}` : category;
  const grid = useRef<HTMLDivElement>(null);
  const [loaded, setLoaded] = useState(() => new Set<string>());
  useEffect(() => {
    const root = grid.current;
    if (!root || typeof IntersectionObserver === 'undefined') return;
    // Native lazy loading considers almost this entire scroll panel near the viewport.
    const observer = new IntersectionObserver(entries => {
      const nearby = entries.filter(entry => entry.isIntersecting);
      if (!nearby.length) return;
      const ids = nearby.map(({ target }) => {
        observer.unobserve(target);
        return (target as HTMLElement).dataset.role!;
      });
      setLoaded(previous => new Set([...previous, ...ids]));
    }, { root, rootMargin: '64px 0px' });
    root.querySelectorAll('[data-role]').forEach(button => observer.observe(button));
    return () => observer.disconnect();
  }, [listKey, snapshot.roles, selectedOnly ? chosen : null]);
  const selected = available.filter(role => chosen.has(role.id));
  const count = snapshot.seats.length;
  const fit = useMemo(() => chosen.size > 0 && chosen.size <= 100
    ? scriptFeasibility({ roles: [...chosen], minPlayers: count, maxPlayers: count }, preparationRegistry(snapshot.roles))
      .players.find(entry => entry.players === count)
    : undefined, [chosen, count, snapshot.roles]);
  const tooMany = chosen.size > 100;
  const invalidName = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(name.trim());
  function toggle(id: string) {
    const next = new Set(chosen);
    if (!next.delete(id)) next.add(id);
    setChosen(next);
  }
  const draft = { name: name.trim() || '我的剧本', roles: [...chosen].filter(id => availableIds.has(id)) };
  function apply() {
    onSelect({ id: 'guest-' + crypto.randomUUID(), ...draft, minPlayers: 5, maxPlayers: 15 });
    onClose();
  }
  return <><Modal title="自定义剧本" onClose={onClose} footer={<>
    <button type="button" className="text-button" aria-pressed={selectedOnly} onClick={() => { setSelectedOnly(!selectedOnly); setQuery(''); }}>
      {selectedOnly ? '继续选角' : `查看已选 (${chosen.size})`}
    </button>
    <button type="button" className="button button--primary" disabled={disabled || !draft.roles.length || tooMany || invalidName} onClick={apply}>应用到本局</button>
  </>}>
    <div className="guest-editor">
      <div className="button-row">
        <button type="button" className="button button--secondary button--small" onClick={() => setImporting(true)}>
          <FileUp size={16} />导入 JSON
        </button>
        <ScriptJsonExport script={draft} disabled={tooMany || invalidName} />
      </div>
      <div className="guest-editor__fields">
        <label><Feather size={16} /><input aria-label="剧本名称" value={name} maxLength={64} placeholder="剧本名称" onChange={e => setName(e.target.value)} /></label>
        <label><Search size={16} /><input type="search" aria-label="搜索角色" placeholder="搜索角色"
          value={query} onChange={e => { setQuery(e.target.value); setSelectedOnly(false); }} /></label>
      </div>
      <div className="guest-categories">
        {(Object.keys(CATEGORY_NAMES) as Category[]).map(team => <button key={team} type="button"
          aria-pressed={!filter && !selectedOnly && category === team}
          onClick={() => { setCategory(team); setSelectedOnly(false); setQuery(''); }}>
          {CATEGORY_NAMES[team]} <span>{selected.filter(role => role.team === team).length}</span>
        </button>)}
      </div>
      <p className="guest-fit" role="status">{tooMany ? '每个剧本最多可选 100 名角色。'
        : !fit ? '请从四类角色中挑选，看看能组成怎样的一局。'
          : fit.playable ? `这套角色可以开 ${count} 人局。` : `${count} 人局 · ${fit.reason}`}</p>
      {invalidName && <p role="alert">请去掉名称中的控制字符。</p>}
      <div className="guest-roles" ref={grid} key={listKey}>
        {!visible.length && <p className="muted">{selectedOnly ? '还没选择角色。' : '没有匹配的角色。'}</p>}
        {visible.map(role => <button type="button" key={role.id} data-role={role.id} aria-pressed={chosen.has(role.id)}
          onClick={() => toggle(role.id)} title={roleById(role.icon)?.text}>
          {loaded.has(role.id) || typeof IntersectionObserver === 'undefined'
            ? <RoleIcon role={roleById(role.icon)} size={32} />
            : <span className="role-icon" aria-hidden="true" style={{ width: 32, height: 32 }} />}
          <span>{role.name}</span>
          {chosen.has(role.id) && <Check size={15} />}
        </button>)}
      </div>
    </div>
  </Modal>
    {importing && <ScriptJsonImport guest available={id => availableIds.has(id)}
      onClose={() => setImporting(false)}
      onImport={roster => {
        setName(roster.name);
        setChosen(new Set(roster.roles));
        setQuery('');
        setSelectedOnly(true);
      }} />}
  </>;
}
