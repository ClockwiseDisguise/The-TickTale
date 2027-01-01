import { useCopy } from '../../shared/i18n';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ArrowDownUp, ArrowLeft, ChevronRight, CopyPlus, Eye, ImageDown, LayoutGrid, List, LoaderCircle, Minus, Palette, Plus, Redo2, Save, Search, Trash2, Undo2, Users, X } from 'lucide-react';
import { scriptFeasibility } from '@ticktale/core';
import type { CustomScriptDto } from '@ticktale/protocol';
import { HttpFailure } from '../../shared/network';
import { MotionTabs } from '../../shared/motion';
import { CompactMenu } from '../../shared/ui/CompactControls';
import { compactViewportQuery, useViewportMatch } from '../../shared/useViewportMatch';
import type { Category } from '../../shared/roles/catalog';
import { Field } from '../../shared/ui/Field';
import { Modal } from '../../shared/ui/Modal';
import { notify } from '../../shared/ui/useToast';
import { ScriptRolePicker } from './ScriptRolePicker';
import { ScriptHints, playableRange } from './ScriptHints';
import { scriptInteractions } from '../../shared/roles/scriptInteractions';
import { ImageStyles } from './ImageStyles';
import { ScriptCanvas, useScriptCanvas } from './ScriptCanvas';
import { ScriptRoleOrder } from './ScriptRoleOrder';
import { useWorkshopRoster } from './useWorkshopRoster';
import { readImageOptions, saveImageOptions } from './scriptImageOptions';
import { ScriptJsonExport } from './ScriptJsonExport';
import type { ScriptRoster } from './scriptJson';
import { CATEGORY_NAMES, SCRIPT_CATEGORIES, unavailableRoles, workshopRegistry, workshopRole } from './roles';
import { scriptsApi } from './transport';
import { discardDraft, newLocalId, removeLocalScript, saveDraft, saveLocalScript, type LocalDraft } from './localScripts';
import './workshop-image.css';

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
const panes = [
  ['pick', '选角', LayoutGrid], ['order', '排序', ArrowDownUp], ['setup', '开局', Users],
  ['style', '版式', Palette], ['preview', '剧本图', Eye],
] as const;
type MobilePane = typeof panes[number][0];

export function ScriptEditor({ script, draft, local = false, restored, preview, defaultName, onBack, onSaved, onRemoved }: {
  script: CustomScriptDto | null;
  draft?: ScriptRoster;
  local?: boolean;
  restored?: LocalDraft;
  preview?: boolean;
  defaultName: string;
  onBack(): void;
  onSaved(saved: CustomScriptDto, previousId?: string): void;
  onRemoved(scriptId: string): void;
}) {
  const { t, label: translate, english } = useCopy();
  const [initialId] = useState(() => local ? restored?.id ?? script?.id ?? newLocalId() : '');
  const draftId = script?.id ?? initialId;
  const [draftError, setDraftError] = useState('');
  const [name, setName] = useState(restored?.name ?? script?.name ?? draft?.name ?? '');
  const [minPlayers, setMinPlayers] = useState(restored?.minPlayers ?? String(script?.minPlayers ?? MIN_PLAYERS));
  const minField = useId();
  const title = useRef<HTMLInputElement>(null);
  const setup = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState(() => readImageOptions(script?.id));
  const roster = useWorkshopRoster(restored?.roles ?? script?.roles ?? draft?.roles ?? [], style.grouped);
  const { roles, toggle } = roster;
  const selected = useMemo(() => new Set(roles), [roles]);
  const options = { ...style, grouped: roster.grouped };
  const [query, setQuery] = useState('');
  const compact = useViewportMatch(compactViewportQuery);
  const [category, setCategory] = useState<'all' | Category>('all');
  const [detailed, setDetailed] = useState(false);
  const [mobilePane, setMobilePane] = useState<MobilePane>(preview ? 'preview' : 'pick');
  const ordering = mobilePane === 'order';
  const [busy, setBusy] = useState(false);
  const [forkConfirm, setForkConfirm] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [source, setSource] = useState<Source | null>(null);

  useEffect(() => {
    const from = script?.derivedFromId;
    if (local || !from) { setSource(null); return; }
    let active = true;
    setSource({ state: 'loading' });
    void scriptsApi.get(from).then(found => { if (active) setSource({ state: 'found', name: found.name }); })
      .catch(error => { if (active) setSource({ state: error instanceof HttpFailure && error.status === 404 ? 'deleted' : 'unknown' }); });
    return () => { active = false; };
  }, [script?.derivedFromId, local]);

  const dirty = name !== (script?.name ?? '') || minPlayers !== String(script?.minPlayers ?? MIN_PLAYERS)
    || roles.length !== (script?.roles.length ?? 0) || roles.some((role, index) => script?.roles[index] !== role);
  useEffect(() => {
    if (!local) return;
    try {
      if (dirty) saveDraft({ id: draftId, name, roles, minPlayers, updatedAt: Date.now() });
      else discardDraft(draftId);
      setDraftError('');
    } catch (failure) { setDraftError(errorText(failure)); }
  }, [local, dirty, draftId, name, roles, minPlayers, restored, script]);
  const unavailable = useMemo(() => unavailableRoles(roles), [roles]);
  const hasJinxes = useMemo(() => scriptInteractions(roles).length > 0, [roles]);
  const counts = useMemo(() => {
    const tally = new Map(SCRIPT_CATEGORIES.map(category => [category, 0]));
    for (const id of roles) { const category = workshopRole(id).category; if (category) tally.set(category, (tally.get(category) ?? 0) + 1); }
    return tally;
  }, [roles]);

  const nameProblem = nameError(name);
  const minProblem = playersError(minPlayers);
  const hintMin = Number(minPlayers) || MIN_PLAYERS;
  const feasibility = useMemo(() => minProblem || !roles.length || unavailable.length ? null
    : scriptFeasibility({ roles, minPlayers: hintMin, maxPlayers: MAX_PLAYERS }, workshopRegistry),
  [roles, hintMin, minProblem, unavailable.length]);
  const maxPlayers = feasibility?.playerLimit ?? null;
  const playerLabel = playableRange(feasibility);
  const roleProblem = roles.length === 0 ? '至少选择一名角色' : roles.length > 100 ? '角色数量不能超过 100' : '';
  const valid = !nameProblem && !minProblem && !roleProblem;

  const view = useScriptCanvas({ name: name.trim() || defaultName, minPlayers: hintMin, maxPlayers, playerLabel, roles },
    options, roles.length > 0 && !unavailable.length && !roleProblem && !nameProblem);
  async function run(operation: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    try { await operation(); }
    catch (error) { notify(errorText(error), 'error'); }
    finally { setBusy(false); }
  }
  function request() {
    // 未配完的剧本仍可保存为草稿，选用前按角色重新计算。
    return { name: name.trim() || defaultName, roles, minPlayers: Number(minPlayers), maxPlayers: maxPlayers ?? MAX_PLAYERS };
  }
  function finishSave(saved: CustomScriptDto, previousId?: string) {
    if (local) discardDraft(draftId);
    if (!saveImageOptions(saved.id, options)) notify('剧本已保存，当前浏览器无法记住图片样式。', 'info');
    setName(current => current === name ? saved.name : current);
    onSaved(saved, previousId);
  }
  function save() {
    if (!valid) return;
    // 引用量大于 1 时服务端会写时复制，保存前必须让用户知道会分叉。
    if (script && script.refCount > 1) { setForkConfirm(true); return; }
    void run(async () => {
      const saved = local ? saveLocalScript(request(), script ?? undefined)
        : script ? await scriptsApi.update(script.id, request()) : await scriptsApi.create(request());
      notify(script ? '剧本已保存' : '剧本已创建', 'success');
      finishSave(saved, script?.id);
    });
  }
  function saveAs() {
    if (!valid) return;
    void run(async () => {
      const saved = local ? saveLocalScript(request()) : await scriptsApi.create(request());
      notify('已另存为新剧本', 'success');
      // 另存为不会动原剧本，库里两条引用并存；不传 previousId。
      finishSave(saved);
    });
  }
  function remove() {
    if (!script) return;
    void run(async () => {
      if (local) removeLocalScript(script.id);
      else await scriptsApi.removeRef(script.id);
      setDeleteConfirm(false);
      notify('已从你的剧本库中移除', 'success');
      saveImageOptions(script.id);
      onRemoved(script.id);
    });
  }

  const removeAction = script && <button type="button" className={compact ? 'button button--danger' : 'icon-button'}
    aria-label={compact ? '移除剧本' : t('删除')} title="移除剧本" disabled={busy} onClick={() => setDeleteConfirm(true)}>
    <Trash2 size={16} />{compact && '移除剧本'}
  </button>;
  const saveAsActions = <>
    <button type="button" className="button button--ghost" disabled={!valid || busy} onClick={saveAs}><CopyPlus size={16} />另存为</button>
    <ScriptJsonExport script={request()} disabled={busy || !!nameProblem || !!roleProblem} />
  </>;
  const download = <button type="button" className="button button--primary" disabled={!valid || !view.ready || view.saving}
    onClick={() => void view.download()}>
    {view.saving ? <LoaderCircle size={16} className="spin" /> : <ImageDown size={16} />}
    {(view.sheet?.count ?? 1) > 1 ? '下载本张' : '导出 PNG'}
  </button>;
  const storage = local && !draftError && <span className="script-editor__saved" role="status">{dirty ? '草稿已自动保存在本机' : '仅保存在当前浏览器'}</span>;
  const origin = source ? <p className="script-editor__source" role="status">
    {source.state === 'loading' ? '正在确认副本来源…' : source.state === 'deleted' ? '原剧本已被删除' : source.state === 'found' ? `副本来源：${source.name}` : '副本来源'}（来源 id {script?.derivedFromId}）
  </p> : script?.publication?.status === 'published' && <p className="script-editor__source" role="status">
    保存只修改个人库。要更新公共版，请返回剧本库选择「更新发布」。
  </p>;
  const status = minProblem ? t('请检查人数') : unavailable.length ? t('有不可用角色') : !roles.length ? t('查看基础配比')
    : playerLabel ? english ? `${playerLabel.replace('人', '')} players` : playerLabel + '可配' : maxPlayers ? t('手动配角') : t('查看角色缺口');
  function inspectSetup() {
    if (window.matchMedia?.('(max-width: 1000px)').matches) setMobilePane('setup');
    else {
      setup.current?.focus({ preventScroll: true });
      setup.current?.scrollIntoView?.({ block: 'nearest' });
    }
  }

  return <section className="script-editor" aria-label={script ? '编辑剧本' : t('新建剧本')}>
    <div className="script-editor__toolbar">
      <button type="button" className="back-link" aria-label="返回剧本库" onClick={onBack}><ArrowLeft size={16} /><span>返回剧本库</span></button>
      <label className="script-editor__field--name">
        <img src="/workshop/quill.webp" alt="" />
        <span className="sr-only">{t('剧本名称（选填）')}</span>
        <input ref={title} value={name} maxLength={NAME_MAX_CODE_POINTS * 2} aria-invalid={!!nameProblem}
          placeholder={defaultName} onChange={event => setName(event.target.value)} />
      </label>
      {!compact && storage}
      <div className="script-editor__actions">
        {!compact && <>{removeAction}{saveAsActions}</>}
        <button type="button" className={compact ? 'button button--primary' : 'button button--secondary'} disabled={!valid || busy} onClick={save}>
          {busy ? <LoaderCircle size={16} className="spin" /> : <Save size={16} />}{t('保存')}
        </button>
        {compact ? <CompactMenu title="更多剧本操作" disabled={busy}>
          {storage}{origin}{saveAsActions}{download}{removeAction}
        </CompactMenu> : download}
      </div>
    </div>
    {nameProblem && <p className="inline-error" role="alert">{nameProblem}</p>}
    {draftError && <p className="inline-error" role="alert">{draftError}</p>}
    {!compact && origin}
    {script && script.refCount > 1 && <p className="script-editor__shared">该剧本被 {script.refCount} 人引用，保存时会生成新副本。</p>}

    <MotionTabs activeKey={mobilePane} className="script-editor__mobile-tabs" label="编辑器视图切换">
      {panes.map(([key, label, Icon]) => <button key={key} type="button" role="tab"
        aria-selected={mobilePane === key} onClick={() => setMobilePane(key)}>
        <Icon size={18} aria-hidden="true" />{translate(label)}
      </button>)}
    </MotionTabs>

    <div className="script-editor__layout" data-mobile-pane={mobilePane}>
      <div className="script-editor__main script-design">
        <div className="script-design__switch">
          <button type="button" aria-pressed={!ordering} onClick={() => setMobilePane('pick')}><LayoutGrid size={15} />角色库</button>
          <button type="button" aria-pressed={ordering} onClick={() => setMobilePane('order')}><ArrowDownUp size={15} />角色排序</button>
        </div>
        {ordering && <ScriptRoleOrder roster={roster} />}
        <div className="script-editor__picker" hidden={ordering}>
          <div className="script-editor__find">
            <div className="script-editor__search">
              <Search size={16} className="script-editor__search-icon" aria-hidden="true" />
              <input type="search" aria-label={t('搜索角色')} value={query} placeholder={t('搜索角色、能力、来源或 id')} onChange={event => setQuery(event.target.value)} />
              {query && <button type="button" className="script-editor__search-clear" aria-label="清除搜索" onClick={() => setQuery('')}><X size={16} /></button>}
            </div>
            {compact && <button type="button" className="icon-button" aria-label="显示角色能力" aria-pressed={detailed}
              onClick={() => setDetailed(!detailed)}>{detailed ? <LayoutGrid size={18} /> : <List size={19} />}</button>}
          </div>
          <ScriptRolePicker query={query} selected={selected} counts={counts} unavailable={unavailable} onToggle={toggle}
            activeCategory={category} onFilter={setCategory} detailed={compact && detailed} />
        </div>
        {compact ? <div className="script-editor__status">
          <button className="icon-button" type="button" aria-label="撤销" disabled={!roster.undo} onClick={roster.undo}><Undo2 size={17} /></button>
          <button className="icon-button" type="button" aria-label="重做" disabled={!roster.redo} onClick={roster.redo}><Redo2 size={17} /></button>
          <button type="button" className="script-editor__inspect" onClick={inspectSetup}>
            {roles.length > 0 && <strong>{t('已选')} {roles.length}</strong>}<span>{status}</span><ChevronRight size={16} />
          </button>
        </div> : <div className="script-summary">
          <div className="script-summary__top">
            <h3>剧本概览</h3>
            <p className="script-summary__total"><strong>{roles.length}</strong>名角色 · <button type="button" className="text-button"
              onClick={inspectSetup}>{status}<ChevronRight size={14} /></button></p>
          </div>
          <ul>{SCRIPT_CATEGORIES.map(category => <li key={category} data-category={category}><span>{translate(CATEGORY_NAMES[category])}</span><strong>{counts.get(category) ?? 0}</strong></li>)}</ul>
        </div>}
        {roles.length > 100 && <p className="inline-error" role="alert">{roleProblem}</p>}
      </div>

      <ScriptCanvas view={view} roster={roster} download={compact && download} onTitle={() => { title.current?.focus(); title.current?.select(); }} />

      <aside className="script-editor__side">
        <div className="script-design">
          <h3><Palette size={16} />图面样式</h3>
          <ImageStyles options={options} hasJinxes={hasJinxes} update={changes => setStyle(current => ({ ...current, ...changes }))} />
          <p className="field__hint">保存剧本时，版式和署名会保存在本机。</p>
        </div>
        <div className="script-editor__setup" ref={setup} tabIndex={-1}>
          <div className="script-editor__fields">
            <div className="field">
              <label className="field__label" htmlFor={minField}>最少人数</label>
              <div className="script-editor__minimum">
                {compact && <button type="button" className="icon-button" aria-label="减少最少人数" disabled={!minProblem && hintMin <= MIN_PLAYERS}
                  onClick={() => setMinPlayers(String(minProblem ? MIN_PLAYERS : hintMin - 1))}><Minus size={16} /></button>}
                <input id={minField} type="number" inputMode="numeric" min={MIN_PLAYERS} max={MAX_PLAYERS} value={minPlayers}
                  aria-invalid={!!minProblem} onChange={event => setMinPlayers(event.target.value)} />
                {compact && <button type="button" className="icon-button" aria-label="增加最少人数" disabled={!minProblem && hintMin >= MAX_PLAYERS}
                  onClick={() => setMinPlayers(String(minProblem ? MIN_PLAYERS : hintMin + 1))}><Plus size={16} /></button>}
              </div>
              {minProblem && <span className="field__error" role="alert">{minProblem}</span>}
            </div>
            <Field label="最多人数（自动）">
              <input type="number" readOnly value={maxPlayers ?? ''} placeholder="—" />
            </Field>
          </div>
          <ScriptHints feasibility={feasibility} minPlayers={minProblem ? null : hintMin} unavailable={unavailable}
            onPick={team => { setQuery(''); setCategory(team); setMobilePane('pick'); }} />
        </div>
      </aside>
    </div>

    {forkConfirm && <Modal title="保存会复制出新剧本" onClose={() => setForkConfirm(false)} footer={<>
      <button type="button" className="button button--ghost" onClick={() => setForkConfirm(false)}>{t('取消')}</button>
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
      <button type="button" className="button button--ghost" onClick={() => setDeleteConfirm(false)}>{t('取消')}</button>
      <button type="button" className="button button--danger" disabled={busy} onClick={remove}>确认移除</button>
    </>}>
      {local ? <p>将删除本机的「{script.name}」及其草稿，无法恢复。</p> : script.refCount > 1
        ? <p>该剧本仍被 {script.refCount} 人引用，只会从你的库中移除；其他引用者不受影响。</p>
        : <p>你是最后一个引用者，移除后「{script.name}」的个人库原稿将被删除，无法恢复。</p>}
      {script.publication?.status === 'published' && <p>公共版仍会保留。如需撤回，请前往「公共共享池 → 我的发布」。</p>}
    </Modal>}
  </section>;
}
