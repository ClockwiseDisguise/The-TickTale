import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Feather, FileUp, Search } from 'lucide-react';
import { scriptPlayerLimit } from '@ticktale/core';
import type { CustomScriptDto, ScriptDto } from '@ticktale/protocol';
import { CATEGORY_NAMES, matchesRoleSearch, roleById, scriptById, type Category } from '../../../shared/roles/catalog';
import { RoleIcon } from '../../../shared/roles/RoleIcon';
import { Modal } from '../../../shared/ui/Modal';
import { ScriptImageExport } from '../../scripts/ScriptImageExport';
import { ScriptJsonImport } from '../../scripts/ScriptJsonImport';
import { ScriptJsonExport } from '../../scripts/ScriptJsonExport';
import type { ScriptRoster } from '../../scripts/scriptJson';
import { playerRange } from '../../scripts/roles';
import { scriptsApi } from '../../scripts/transport';
import { useGuestExit } from '../../single-player/guest';
import type { RoomSnapshot } from '../model';
import { preparationRegistry } from './rules';

type Props = {
  snapshot: RoomSnapshot;
  disabled: boolean;
  guest?: boolean;
  onSelect(script: ScriptDto): void;
  onSaved?(script: CustomScriptDto): void;
};

export function RoomScriptTools(props: Props) {
  const [open, setOpen] = useState<'edit' | 'import'>();
  const guestStoryteller = !!useGuestExit();
  const script = props.snapshot.script;
  const title = script && !scriptById(script.id) ? '编辑当前剧本' : '自定义剧本';
  const imageButton = script && <ScriptImageExport script={script} rules={props.snapshot.interactionRules?.rules}
    shortLabel={guestStoryteller} />;
  return <>
    {guestStoryteller && imageButton}
    <div className="setup-actions" aria-hidden={!!open}>
      <button type="button" className="button button--secondary" disabled={props.disabled} onClick={() => setOpen('edit')}>
        <Feather size={16} />{title}
      </button>
      <button type="button" className="button button--secondary" disabled={props.disabled} onClick={() => setOpen('import')}>
        <FileUp size={16} />导入 JSON
      </button>
      {!guestStoryteller && imageButton}
    </div>
    {open && <div className="guest-table">
      <RoomScriptEditor {...props} title={title} importFirst={open === 'import'} onClose={() => setOpen(undefined)} />
    </div>}
  </>;
}

function RoomScriptEditor({ snapshot, disabled, guest, onSelect, onSaved, title, importFirst, onClose }: Props & {
  title: string; importFirst: boolean; onClose(): void;
}) {
  const { script } = snapshot;
  const available = snapshot.roles.filter(role => role.enabled);
  const availableIds = new Set(available.map(role => role.id));
  const [name, setName] = useState(script ? script.name + (scriptById(script.id) ? '改编' : '') : '');
  const [direct, setDirect] = useState(importFirst);
  const [saveCopy, setSaveCopy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  // 投影剧本里的角色使用界面图标 ID，交给开局配置时还原为规则引擎的角色 ID。
  const [chosen, setChosen] = useState(() => new Set(script?.roles.flatMap(id =>
    available.find(role => role.icon === id || role.id === id)?.id ?? [])));
  const [importing, setImporting] = useState(false);
  const [category, setCategory] = useState<Category>('townsfolk');
  const [query, setQuery] = useState('');
  const [selectedOnly, setSelectedOnly] = useState(false);
  const filter = query.trim().toLowerCase();
  const visible = available.filter(role => selectedOnly ? chosen.has(role.id)
    : filter ? matchesRoleSearch(role, filter) : role.team === category);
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
  }, [direct, listKey, snapshot.roles, selectedOnly ? chosen : null]);
  const selected = available.filter(role => chosen.has(role.id));
  const registry = useMemo(() => preparationRegistry(snapshot.roles), [snapshot.roles]);
  function limit(roles: readonly string[]) {
    return roles.length && roles.length <= 100
      ? scriptPlayerLimit({ roles, minPlayers: 5, maxPlayers: 15 }, registry) : null;
  }
  function load(roster: ScriptRoster) {
    setName(roster.name);
    setChosen(new Set(roster.roles));
    setQuery('');
    setSelectedOnly(true);
    setError('');
    setDirect(false);
  }
  async function apply(roster: ScriptRoster, maxPlayers: number) {
    if (disabled || saving) return;
    setError('');
    const input = { name: roster.name.trim() || '我的剧本', roles: [...roster.roles], minPlayers: 5, maxPlayers };
    try {
      let id: string;
      if (saveCopy && !guest) {
        setSaving(true);
        // 房间内始终另存，避免改动工坊原稿或其他房间已选用的剧本。
        const saved = await scriptsApi.create(input);
        onSaved?.(saved);
        id = saved.id;
      } else id = (guest ? 'guest-' : 'local-') + crypto.randomUUID();
      onSelect({ id, ...input });
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法应用剧本，请重试。');
    } finally { setSaving(false); }
  }
  function actions(roster?: ScriptRoster, invalid = false) {
    const max = roster ? limit(roster.roles) : null;
    return <div className="room-script-footer">
      {error && <p role="alert" className="inline-error">{error}</p>}
      <div className="room-script-summary">
        {roster && <span role="status">{roster.roles.length > 100 ? '最多选择 100 名角色' : playerRange(5, max)}</span>}
        {!guest && <label><input type="checkbox" checked={saveCopy} disabled={saving}
          onChange={event => setSaveCopy(event.target.checked)} />同时保存到我的剧本库</label>}
      </div>
      <div className="room-script-actions">
        {direct ? <button type="button" className="button button--secondary" disabled={!roster || saving}
          onClick={() => roster && load(roster)}>继续编辑</button>
          : <button type="button" className="text-button" aria-pressed={selectedOnly} disabled={saving}
            onClick={() => { setSelectedOnly(!selectedOnly); setQuery(''); }}>
            {selectedOnly ? '继续选角' : `查看已选 (${chosen.size})`}
          </button>}
        <button type="button" className="button button--primary" disabled={disabled || saving || max === null || invalid}
          onClick={() => roster && max !== null && apply(roster, max)}>{saving ? '保存中…' : '应用到本局'}</button>
      </div>
    </div>;
  }
  if (direct) return <ScriptJsonImport mode="room" available={id => availableIds.has(id)}
    busy={saving} onClose={onClose} actions={actions} />;
  const tooMany = chosen.size > 100;
  const invalidName = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(name.trim());
  function toggle(id: string) {
    const next = new Set(chosen);
    if (!next.delete(id)) next.add(id);
    setChosen(next);
  }
  const draft = { name: name.trim() || '我的剧本', roles: [...chosen].filter(id => availableIds.has(id)) };
  return <><Modal title={title} onClose={onClose} dismissible={!saving}
    footer={actions(draft, invalidName || draft.roles.length !== chosen.size)}>
    <div className="guest-editor" inert={saving}>
      <div className="button-row">
        <button type="button" className="button button--secondary button--small" onClick={() => setImporting(true)}>
          <FileUp size={16} />导入 JSON
        </button>
        <ScriptJsonExport script={draft} disabled={tooMany || invalidName} />
        <button type="button" className="text-button" disabled={!chosen.size}
          onClick={() => { setChosen(new Set()); setQuery(''); setSelectedOnly(false); }}>清空选角</button>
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
      {draft.roles.length !== chosen.size && <p role="alert">有角色已停用，请重新选择。</p>}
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
    {importing && <ScriptJsonImport mode="replace" available={id => availableIds.has(id)}
      onClose={() => setImporting(false)}
      onImport={load} />}
  </>;
}
