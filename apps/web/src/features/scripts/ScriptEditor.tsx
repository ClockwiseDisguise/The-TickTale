import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Check, CopyPlus, Eye, LayoutGrid, LoaderCircle, Save, Search, Trash2, X } from 'lucide-react';
import type { CustomScriptDto } from '@ticktale/protocol';
import { HttpFailure } from '../../shared/network';
import { MotionTabs } from '../../shared/motion';
import { Field } from '../../shared/ui/Field';
import { Modal } from '../../shared/ui/Modal';
import { notify } from '../../shared/ui/useToast';
import { RoleIcon } from '../../shared/roles/RoleIcon';
import { ScriptHints } from './ScriptHints';
import { ScriptJsonExport } from './ScriptJsonExport';
import type { ScriptRoster } from './scriptJson';
import { ScriptPreview } from './ScriptPreview';
import { CATEGORY_NAMES, SCRIPT_CATEGORIES, WORKSHOP_ROLES, iconRole, matchesQuery, unavailableRoles, workshopRole } from './roles';
import { scriptsApi } from './transport';

const NAME_MAX_CODE_POINTS = 64;
const UNSAFE_TEXT = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
const MIN_PLAYERS = 5;
const MAX_PLAYERS = 15;
const errorText = (error: unknown) => (error instanceof Error ? error.message : '操作未完成，请稍后重试。');

function nameError(value: string): string {
  const name = value.trim();
  if ([...name].length > NAME_MAX_CODE_POINTS) return `名称不能超过 ${NAME_MAX_CODE_POINTS} 个字符`;
  return UNSAFE_TEXT.test(name) ? '名称不能包含控制或格式字符' : '';
}
function playersError(value: string): string {
  return /^\d+$/.test(value) && Number(value) >= MIN_PLAYERS && Number(value) <= MAX_PLAYERS ? '' : `人数需在 ${MIN_PLAYERS}–${MAX_PLAYERS} 之间`;
}
type Source = { state: 'loading' | 'found' | 'deleted' | 'unknown'; name?: string };
type MobilePane = 'pick' | 'preview';

export function ScriptEditor({ script, draft, defaultName, onBack, onSaved, onRemoved }: {
  script: CustomScriptDto | null;
  draft?: ScriptRoster;
  defaultName: string;
  onBack(): void;
  onSaved(saved: CustomScriptDto, previousId?: string): void;
  onRemoved(scriptId: string): void;
}) {
  const [name, setName] = useState(script?.name ?? draft?.name ?? '');
  const [minPlayers, setMinPlayers] = useState(String(script?.minPlayers ?? MIN_PLAYERS));
  const [maxPlayers, setMaxPlayers] = useState(String(script?.maxPlayers ?? MAX_PLAYERS));
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set(script?.roles ?? draft?.roles));
  const [preserveOrder] = useState(Boolean(script || draft));
  const [query, setQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<'all' | (typeof SCRIPT_CATEGORIES)[number]>('all');
  const [mobilePane, setMobilePane] = useState<MobilePane>('pick');
  const [busy, setBusy] = useState(false);
  const [forkConfirm, setForkConfirm] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [source, setSource] = useState<Source | null>(null);

  useEffect(() => {
    const from = script?.derivedFromId;
    if (!from) { setSource(null); return; }
    let active = true;
    setSource({ state: 'loading' });
    void scriptsApi.get(from).then(found => { if (active) setSource({ state: 'found', name: found.name }); })
      .catch(error => { if (active) setSource({ state: error instanceof HttpFailure && error.status === 404 ? 'deleted' : 'unknown' }); });
    return () => { active = false; };
  }, [script?.derivedFromId]);

  // 保留文件或已存剧本的角色顺序，手动新建时仍按工坊目录排列。
  const roles = useMemo(() => preserveOrder ? [...selected] : WORKSHOP_ROLES
    .filter(role => selected.has(role.id)).map(role => role.id), [selected, preserveOrder]);
  const unavailable = useMemo(() => unavailableRoles(roles), [roles]);
  const counts = useMemo(() => {
    const tally = new Map(SCRIPT_CATEGORIES.map(category => [category, 0]));
    for (const id of roles) { const category = workshopRole(id).category; if (category) tally.set(category, (tally.get(category) ?? 0) + 1); }
    return tally;
  }, [roles]);
  const groups = useMemo(() => SCRIPT_CATEGORIES.map(category => ({
    category, roles: WORKSHOP_ROLES.filter(role => role.category === category && matchesQuery(role, query)),
  })), [query]);
  const searching = query.trim().length > 0;
  const visibleGroups = useMemo(() => (searching || activeCategory === 'all'
    ? groups
    : groups.filter(group => group.category === activeCategory)), [groups, searching, activeCategory]);

  const nameProblem = nameError(name);
  const minProblem = playersError(minPlayers);
  const maxProblem = playersError(maxPlayers);
  const rangeProblem = !minProblem && !maxProblem && Number(minPlayers) > Number(maxPlayers) ? '最少人数不能大于最多人数' : '';
  const roleProblem = roles.length === 0 ? '至少选择一名角色' : roles.length > 100 ? '角色数量不能超过 100' : '';
  const valid = !nameProblem && !minProblem && !maxProblem && !rangeProblem && !roleProblem;

  function toggle(id: string) {
    setSelected(current => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }
  async function run(operation: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    try { await operation(); }
    catch (error) { notify(errorText(error), 'error'); }
    finally { setBusy(false); }
  }
  function request() {
    return { name: name.trim() || defaultName, roles, minPlayers: Number(minPlayers), maxPlayers: Number(maxPlayers) };
  }
  function finishSave(saved: CustomScriptDto, previousId?: string) {
    setName(current => current === name ? saved.name : current);
    onSaved(saved, previousId);
  }
  function save() {
    if (!valid) return;
    // 引用量大于 1 时服务端会写时复制，保存前必须让用户知道会分叉。
    if (script && script.refCount > 1) { setForkConfirm(true); return; }
    void run(async () => {
      const saved = script ? await scriptsApi.update(script.id, request()) : await scriptsApi.create(request());
      notify(script ? '剧本已保存' : '剧本已创建', 'success');
      finishSave(saved, script?.id);
    });
  }
  function saveAs() {
    if (!valid) return;
    void run(async () => {
      const saved = await scriptsApi.create(request());
      notify('已另存为新剧本', 'success');
      // 另存为不会动原剧本，库里两条引用并存；不传 previousId。
      finishSave(saved);
    });
  }
  function remove() {
    if (!script) return;
    void run(async () => {
      await scriptsApi.removeRef(script.id);
      setDeleteConfirm(false);
      notify('已从你的剧本库中移除', 'success');
      onRemoved(script.id);
    });
  }

  return <section className="script-editor" aria-label={script ? '编辑剧本' : '新建剧本'}>
    <div className="script-editor__toolbar">
      <button type="button" className="back-link" onClick={onBack}><ArrowLeft size={16} />返回剧本库</button>
      <div className="script-editor__heading">
        <img src="/workshop/quill.webp" alt="" aria-hidden="true" />
        <h2>{script ? '编辑剧本' : '新建剧本'}</h2>
      </div>
      <div className="script-editor__actions">
        <button type="button" className="button button--primary" disabled={!valid || busy} onClick={save}>
          {busy ? <LoaderCircle size={16} className="spin" /> : <Save size={16} />}保存
        </button>
        <button type="button" className="button button--secondary" disabled={!valid || busy} onClick={saveAs}><CopyPlus size={16} />另存为</button>
        <ScriptJsonExport script={request()} disabled={busy || !!nameProblem || !!roleProblem} />
        {script && <button type="button" className="button button--danger" disabled={busy} onClick={() => setDeleteConfirm(true)}><Trash2 size={16} />删除</button>}
      </div>
    </div>

    {source && <p className="script-editor__source" role="status">
      {source.state === 'loading' ? '正在确认副本来源…' : source.state === 'deleted' ? '原剧本已被删除' : source.state === 'found' ? `副本来源：${source.name}` : '副本来源'}（来源 id {script?.derivedFromId}）
    </p>}
    {script && script.refCount > 1 && <p className="script-editor__shared">该剧本被 {script.refCount} 人引用，保存时会复制出一份新剧本，新剧本具有不同的 id。</p>}

    <MotionTabs activeKey={mobilePane} className="script-editor__mobile-tabs" label="编辑器视图切换">
      <button type="button" role="tab" aria-selected={mobilePane === 'pick'} onClick={() => setMobilePane('pick')}>
        <LayoutGrid size={15} aria-hidden="true" />选角
      </button>
      <button type="button" role="tab" aria-selected={mobilePane === 'preview'} onClick={() => setMobilePane('preview')}>
        <Eye size={15} aria-hidden="true" />剧本预览<span>{roles.length}</span>
      </button>
    </MotionTabs>

    <div className="script-editor__layout" data-mobile-pane={mobilePane}>
      <div className="script-editor__main">
        <div className="script-editor__fields">
          <div className="script-editor__field script-editor__field--name">
            <Field label="剧本名称（选填）" error={nameProblem || undefined} hint={`${[...name.trim()].length}/${NAME_MAX_CODE_POINTS} 字`}>
              <input value={name} maxLength={NAME_MAX_CODE_POINTS * 2} placeholder={`留空时使用「${defaultName}」`} onChange={event => setName(event.target.value)} />
            </Field>
          </div>
          <div className="script-editor__field script-editor__field--min">
            <Field label="最少人数" error={minProblem || undefined}>
              <input type="number" inputMode="numeric" min={MIN_PLAYERS} max={MAX_PLAYERS} value={minPlayers} onChange={event => setMinPlayers(event.target.value)} />
            </Field>
          </div>
          <div className="script-editor__field script-editor__field--max">
            <Field label="最多人数" error={maxProblem || rangeProblem || undefined}>
              <input type="number" inputMode="numeric" min={MIN_PLAYERS} max={MAX_PLAYERS} value={maxPlayers} onChange={event => setMaxPlayers(event.target.value)} />
            </Field>
          </div>
          <div className="script-editor__field script-editor__field--search">
            <Field label="搜索角色" hint="按名称、来源或 id 过滤">
              <div className="script-editor__search">
                <Search size={15} className="script-editor__search-icon" aria-hidden="true" />
                <input type="search" value={query} placeholder="搜索角色名称、来源或 id" onChange={event => setQuery(event.target.value)} />
                {query && <button type="button" className="script-editor__search-clear" aria-label="清除搜索" onClick={() => setQuery('')}><X size={14} /></button>}
              </div>
            </Field>
          </div>
        </div>

        <div className="script-editor__filters" role="group" aria-label="按阵营筛选">
          <button type="button" data-category="all" aria-pressed={!searching && activeCategory === 'all'} onClick={() => setActiveCategory('all')}>
            全部<span>{roles.length}</span>
          </button>
          {SCRIPT_CATEGORIES.map(category => <button key={category} type="button" data-category={category}
            aria-pressed={!searching && activeCategory === category} onClick={() => setActiveCategory(category)}>
            {CATEGORY_NAMES[category]}<span>{counts.get(category) ?? 0}</span>
          </button>)}
        </div>

        {visibleGroups.map(({ category, roles: options }) => <section className="script-role-group" data-category={category} key={category} aria-label={CATEGORY_NAMES[category]}>
          <h3>{CATEGORY_NAMES[category]}<span>已选 {counts.get(category) ?? 0} / {options.length}</span></h3>
          {options.length === 0 ? <p className="muted">没有匹配的角色。</p> : <div className="script-role-grid">
            {options.map(role => {
              const isSelected = selected.has(role.id);
              return <button
                type="button"
                key={role.id}
                className="script-role-option"
                data-category={category}
                aria-pressed={isSelected}
                title={role.text || role.name}
                onClick={() => toggle(role.id)}
              >
                {isSelected && <span className="script-role-option__check" aria-hidden="true"><Check size={12} /></span>}
                <RoleIcon role={iconRole(role)} size={42} />
                <span>{role.name}</span>
              </button>;
            })}
          </div>}
        </section>)}

        {unavailable.length > 0 && <section className="script-role-group script-role-group--unavailable" aria-label="当前不可用的角色">
          <h3>当前不可用<span>{unavailable.length}</span></h3>
          <p className="muted">这些角色已不在当前构建的注册表中，剧本仍会保留它们；移除后才能在房间中选用。</p>
          <div className="script-role-grid">
            {unavailable.map(role => <button type="button" key={role.id} className="script-role-option" aria-pressed onClick={() => toggle(role.id)}
              title={role.text} aria-label={`移除${role.name}`}>
              <RoleIcon role={iconRole(role)} size={42} />
              <span>{role.name}</span>
            </button>)}
          </div>
        </section>}
      </div>

      <aside className="script-editor__side">
        <div className="script-summary">
          <div className="script-summary__top">
            <h3>剧本概览</h3>
            <p className="script-summary__total"><strong>{roles.length}</strong>名角色 · {minPlayers || '?'}–{maxPlayers || '?'} 人</p>
          </div>
          <ul>{SCRIPT_CATEGORIES.map(category => <li key={category} data-category={category}><span>{CATEGORY_NAMES[category]}</span><strong>{counts.get(category) ?? 0}</strong></li>)}</ul>
          {roleProblem && <p className="inline-error" role="alert">{roleProblem}</p>}
        </div>
        <ScriptHints roles={roles} minPlayers={Number(minPlayers) || MIN_PLAYERS} maxPlayers={Number(maxPlayers) || MAX_PLAYERS} unavailable={unavailable} />
        <ScriptPreview roles={roles} onRemove={toggle} />
      </aside>
    </div>

    {forkConfirm && <Modal title="保存会复制出新剧本" onClose={() => setForkConfirm(false)} footer={<>
      <button type="button" className="button button--ghost" onClick={() => setForkConfirm(false)}>取消</button>
      <button type="button" className="button button--primary" disabled={busy} onClick={() => { setForkConfirm(false); void run(async () => {
        const saved = await scriptsApi.update(script!.id, request());
        notify('已保存为新剧本', 'success');
        finishSave(saved, script!.id);
      }); }}>确认保存</button>
    </>}>
      <p>编辑将复制出新剧本，并把原剧本引用量 -1。</p>
      <p className="muted">其他引用者继续使用原剧本，内容不受影响；你的修改只会体现在这份新剧本上。</p>
    </Modal>}

    {deleteConfirm && script && <Modal title="从剧本库中移除" onClose={() => setDeleteConfirm(false)} footer={<>
      <button type="button" className="button button--ghost" onClick={() => setDeleteConfirm(false)}>取消</button>
      <button type="button" className="button button--danger" disabled={busy} onClick={remove}>确认移除</button>
    </>}>
      {script.refCount > 1
        ? <p>该剧本仍被 {script.refCount} 人引用，只会从你的库中移除；其他引用者不受影响。</p>
        : <p>你是最后一个引用者，移除后「{script.name}」将被彻底删除，无法恢复。</p>}
    </Modal>}
  </section>;
}
