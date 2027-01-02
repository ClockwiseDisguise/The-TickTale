import { useCopy, getCopy } from '../../shared/i18n';
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { BookOpen, Copy, Download, FileUp, ImageDown, Library as LibraryIcon, LoaderCircle, Monitor, PencilLine, Plus, RefreshCw, Trash2, Upload } from 'lucide-react';
import type { CustomScriptDto } from '@ticktale/protocol';
import { SCRIPT_PAGE_LIMIT_MAX } from '@ticktale/protocol';
import { ViewportRoleIcon } from '../../shared/roles/RoleIcon';
import { compactViewportQuery, useViewportMatch } from '../../shared/useViewportMatch';
import { AccountPageHeader } from '../../shared/ui/AccountPageHeader';
import { CompactMenu } from '../../shared/ui/CompactControls';
import { EmptyState } from '../../shared/ui/EmptyState';
import { LoadingDots } from '../../shared/ui/LoadingDots';
import { Modal } from '../../shared/ui/Modal';
import { notify } from '../../shared/ui/useToast';
import { useRemarkName } from '../friends/remarkStore';
import { ScriptEditor } from './ScriptEditor';
import { ScriptPool } from './ScriptPool';
import { PublishScript } from './PublishScript';
import { ScriptJsonImport } from './ScriptJsonImport';
import { ScriptJsonExport } from './ScriptJsonExport';
import type { ScriptRoster } from './scriptJson';
import { iconRole, unavailableRoles, workshopPlayerLimit, workshopRegistry, workshopRole } from './roles';
import { scriptsApi } from './transport';
import { discardDraft, localDrafts, localScripts, removeLocalScript, type LocalDraft } from './localScripts';
import { saveImageOptions } from './scriptImageOptions';
import './scripts.css';
import './workshop-library-mobile.css';
import './script-pool.css';

const SCRIPT_ID = /^[A-Za-z0-9_-]{1,128}$/;
const errorText = (error: unknown) => (error instanceof Error ? error.message : '操作未完成，请稍后重试。');
const sharedLabel = (script: CustomScriptDto) => (script.refCount > 1 ? `被 ${script.refCount} 人引用` : '仅你持有');

function nextScriptName(scripts: readonly CustomScriptDto[]) {
  const names = new Set(scripts.map(script => script.name));
  const base = getCopy().t('未命名剧本');
  if (!names.has(base)) return base;
  let number = 2;
  while (names.has(`${base} ${number}`)) number++;
  return `${base} ${number}`;
}

/** 单独成组件，列表长度变化时不能在 map 里直接调 hook。 */
function CreatorName({ script }: { script: CustomScriptDto }) {
  return <>{useRemarkName(script.creatorId, script.creatorDisplayName ?? '已注销账号')}</>;
}

type Shelf = 'local' | 'account' | 'pool';
const shelves = [
  ['account', '我的剧本库', LibraryIcon], ['pool', '剧本广场', BookOpen], ['local', '本机剧本', Monitor],
] as const;

export function ScriptWorkshopPage({ onHome, guest = false, admin = false, accountId, onLogin }: {
  onHome(): void; guest?: boolean; admin?: boolean; accountId?: string; onLogin?(): void;
}) {
  // 游客在编辑中登录，继续显示本机版本，切换到账号库前不发送剧本内容。
  const [shelf, setShelf] = useState<Shelf>(guest ? 'local' : 'account');
  const current = guest && shelf === 'account' ? 'local' : shelf;
  const navigation = <nav className="workshop-shelves" aria-label={getCopy().t('切换剧本库')}>
    {shelves.map(([id, title, Icon]) => guest && id === 'account' ? null :
      <button type="button" key={id} aria-pressed={current === id} onClick={() => setShelf(id)}>
        <Icon size={17} aria-hidden="true" />{getCopy().label(title)}
      </button>)}
  </nav>;
  if (current === 'pool') return <ScriptPool key={accountId ?? (guest ? 'guest' : 'account')} navigation={navigation}
    guest={guest} admin={admin} onHome={onHome} onLogin={onLogin} onLibrary={() => setShelf('account')} />;
  return <Library key={current === 'local' ? 'local' : accountId ?? 'account'} onHome={onHome} local={current === 'local'}
    navigation={navigation} signedIn={!guest} />;
}

function Library({ onHome, local, navigation, signedIn }: { onHome(): void; local: boolean; navigation: ReactNode; signedIn: boolean }) {
  const { t } = useCopy();
  const compact = useViewportMatch(compactViewportQuery);
  const [drafts, setDrafts] = useState<LocalDraft[]>([]);
  const [discarding, setDiscarding] = useState<LocalDraft>();
  const [uploading, setUploading] = useState<CustomScriptDto>();
  const [publishing, setPublishing] = useState<CustomScriptDto>();
  const importFieldId = useId();
  const [scripts, setScripts] = useState<CustomScriptDto[]>();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<{ script: CustomScriptDto | null; draft?: ScriptRoster; restored?: LocalDraft; preview?: boolean } | null>(null);
  const [removing, setRemoving] = useState<CustomScriptDto>();
  const [importId, setImportId] = useState('');
  const [importError, setImportError] = useState('');
  const [importing, setImporting] = useState(false);
  const [importingJson, setImportingJson] = useState(false);
  const alive = useRef(true);

  const load = useCallback(async () => {
    setLoading(true); setLoadError('');
    try {
      if (local) setDrafts(localDrafts());
      const items = local ? localScripts() : await scriptsApi.list();
      if (alive.current) setScripts(items);
    } catch (failure) { if (alive.current) setLoadError(errorText(failure)); }
    finally { if (alive.current) setLoading(false); }
  }, [local]);
  useEffect(() => {
    alive.current = true; void load();
    return () => { alive.current = false; };
  }, [load]);

  function applySaved(saved: CustomScriptDto, previousId?: string) {
    if (previousId && editing?.script?.publication) saved = { ...saved, publication: editing.script.publication };
    setScripts(current => {
      const list = current ?? [];
      // 写时复制会把我的引用从原剧本移到新剧本，原剧本不再属于我的库。
      const kept = previousId && previousId !== saved.id ? list.filter(item => item.id !== previousId) : list;
      return kept.some(item => item.id === saved.id) ? kept.map(item => (item.id === saved.id ? saved : item)) : [saved, ...kept];
    });
    setEditing({ script: saved });
    if (local) setDrafts(localDrafts());
  }
  function applyRemoved(scriptId: string) {
    setScripts(current => (current ?? []).filter(item => item.id !== scriptId));
    setEditing(null);
    if (local) setDrafts(localDrafts());
  }

  async function upload({ name, roles, minPlayers, maxPlayers }: CustomScriptDto) {
    if (busy || !local || !signedIn) return;
    setBusy(true);
    try {
      await scriptsApi.create({ name, roles, minPlayers, maxPlayers });
      notify('已另存到账号，本机剧本仍保留', 'success');
      setUploading(undefined);
    } catch (failure) { notify(errorText(failure), 'error'); }
    finally { setBusy(false); }
  }

  async function importById() {
    const target = importId.trim();
    if (!SCRIPT_ID.test(target)) { setImportError('剧本 id 只能包含字母、数字、下划线与连字符。'); return; }
    if (importing) return;
    setImporting(true); setImportError('');
    try {
      const { script, imported } = await scriptsApi.importRef(target);
      if (!alive.current) return;
      setScripts(current => {
        const list = current ?? [];
        return list.some(item => item.id === script.id) ? list.map(item => (item.id === script.id ? { ...item, ...script } : item)) : [script, ...list];
      });
      setImportId('');
      notify(imported ? `已导入「${script.name}」` : `「${script.name}」已在你的库中`, imported ? 'success' : 'info');
    } catch (failure) { if (alive.current) setImportError(errorText(failure)); }
    finally { if (alive.current) setImporting(false); }
  }
  async function remove(script: CustomScriptDto) {
    if (busy) return;
    setBusy(true);
    try {
      if (local) removeLocalScript(script.id);
      else await scriptsApi.removeRef(script.id);
      saveImageOptions(script.id);
      if (!alive.current) return;
      setRemoving(undefined);
      applyRemoved(script.id);
      notify('已从你的剧本库中移除', 'success');
    } catch (failure) { if (alive.current) notify(errorText(failure), 'error'); }
    finally { if (alive.current) setBusy(false); }
  }
  async function copyId(script: CustomScriptDto) {
    try { await navigator.clipboard.writeText(script.id); notify('已复制剧本 id', 'success'); }
    catch { notify('浏览器不允许复制，请手动选中 id', 'error'); }
  }

  if (editing) return <main className="account-main scripts-page account-section-page">
    <ScriptEditor local={local} restored={editing.restored} script={editing.script} defaultName={nextScriptName(scripts ?? [])}
      draft={editing.draft} preview={editing.preview} onBack={() => { setEditing(null); if (local) void load(); }} onSaved={applySaved} onRemoved={applyRemoved} />
  </main>;

  const create = <button type="button" className="button button--primary" onClick={() => setEditing({ script: null })}><Plus size={16} />{t('新建剧本')}</button>;
  const actions = <>
    <button type="button" className="button button--secondary" onClick={() => setImportingJson(true)}><FileUp size={16} />{t('导入 JSON')}</button>
    {create}
  </>;
  return <main className="account-main scripts-page account-section-page">
    <AccountPageHeader title={t('剧本工坊')} description={local ? '在本机编排剧本，导入、导出 JSON 或生成剧本图。' : '编排角色阵容，通过剧本 id 分享，或导入、导出集石格式的 JSON 文件。'} onHome={onHome}
      actions={<>
        <button type="button" className={compact ? 'refresh-button' : 'button button--secondary refresh-button'} aria-label={t('刷新')} aria-busy={loading} disabled={loading || busy} onClick={() => void load()}>
          <RefreshCw size={16} className={loading ? 'spin' : ''} />{!compact && t('刷新')}
        </button>
        {!compact && actions}
      </>} />

    {navigation}
    <section className="scripts-hero" aria-label={t('剧本工坊')}>
      <img src="/workshop/bookshelf.webp" alt="" aria-hidden="true" />
      <div className="scripts-hero__body">
        <h2>{local ? t('本机剧本') : t('我的剧本库')}{compact && local && scripts && <small>{scripts.length}{!getCopy().english && ' 部'}</small>}</h2>
        {local ? <p className="muted">{getCopy().english ? 'Clearing browser data deletes local scripts and drafts. Sign in to save a copy to your account.' : <>清除浏览器数据会删除本机剧本和草稿。{!signedIn && '登录后'}可将剧本另存到账号。</>}</p> : <>
        <p className="muted">{getCopy().english ? `${scripts?.length ?? '—'} / ${SCRIPT_PAGE_LIMIT_MAX} scripts` : `已收录 ${scripts ? scripts.length : '—'} 部，上限 ${SCRIPT_PAGE_LIMIT_MAX} 部`}</p>
        <form className="scripts-import" onSubmit={event => { event.preventDefault(); void importById(); }}>
          <label className={compact ? 'sr-only' : 'scripts-import__label'} htmlFor={importFieldId}>{t('通过 id 导入')}</label>
          <div className="scripts-import__row">
            <input
              id={importFieldId}
              className="scripts-import__input"
              value={importId}
              aria-invalid={Boolean(importError) || undefined}
              placeholder={compact ? t('粘贴剧本 id') : t('粘贴同伴分享的剧本 id（例如 3f1c…-…）')}
              onChange={event => { setImportId(event.target.value); setImportError(''); }}
            />
            <button type="submit" className="button button--secondary scripts-import__submit" disabled={importing || !importId.trim()}>
              {importing ? <LoaderCircle size={16} className="spin" /> : <Download size={16} />}{compact ? t('按 id 导入') : t('导入')}
            </button>
          </div>
          {importError && <p className="scripts-import__error" role="alert">{importError}</p>}
        </form></>}
      </div>
    </section>
    {compact && <div className="scripts-library-actions">{actions}</div>}

    {local && drafts.length > 0 && <section className="local-drafts" aria-label="本机草稿">
      <h2>本机草稿</h2>
      {drafts.map(draft => <div className="local-drafts__row" key={draft.id}>
        <strong title={draft.name}>{draft.name.trim() || t('未命名剧本')}</strong>
        <button type="button" className="text-button" onClick={() => setEditing({
          script: scripts?.find(item => item.id === draft.id) ?? null, restored: draft,
        })}>继续编辑</button>
        <button type="button" className="text-button" aria-label={compact ? `丢弃「${draft.name.trim() || t('未命名剧本')}」草稿` : undefined}
          onClick={() => setDiscarding(draft)}>{compact ? <Trash2 size={16} /> : '丢弃草稿'}</button>
      </div>)}
    </section>}
    {loadError && <div className="scripts-load-error" role="alert"><p>{loadError}</p><button type="button" className="button button--secondary" onClick={() => void load()} disabled={loading}>{t('重新加载')}</button></div>}
    {loading && !scripts && <LoadingDots label="正在读取剧本库…" fill />}
    {scripts && (scripts.length === 0
      ? <div className="scripts-empty">
        <img src="/workshop/floating-books.webp" alt="" aria-hidden="true" />
        {drafts.length
          ? <EmptyState title="还没有已保存的剧本" description="继续编辑草稿，保存后就会出现在这里。" />
          : <EmptyState title={t('剧本库还是空的')} description={local ? t('新建剧本，或从 JSON 文件导入。') : t('新建剧本，或通过 JSON 文件、同伴分享的 id 导入。')} />}
        {!compact && create}
      </div>
      : <ul className="script-cards">{scripts.map(script => {
        const unavailable = unavailableRoles(script.roles);
        const limit = unavailable.length ? null : workshopPlayerLimit(script);
        const restored = drafts.find(draft => draft.id === script.id);
        const more = <>
          {!local && <button type="button" className="button button--ghost" onClick={() => void copyId(script)} aria-label={`复制「${script.name}」的 id`}><Copy size={16} />复制 id</button>}
          {local && signedIn && <button type="button" className="button button--secondary" onClick={() => setUploading(script)}>另存到账号</button>}
          <ScriptJsonExport script={script} label={`导出「${script.name}」的 JSON`} />
          <button type="button" className="button button--ghost" onClick={() => setRemoving(script)} aria-label={`从库中移除「${script.name}」`}><Trash2 size={16} />{t('移除')}</button>
        </>;
        return <li key={script.id} className="script-card">
          <header>
            <h3 title={script.name}>{script.name}</h3>
            {!compact && <span className="script-card__shared">{local ? '仅本机' : sharedLabel(script)}</span>}
          </header>
          {compact && <span className="script-card__tokens" aria-hidden="true">
            {script.roles.slice(0, 3).map(id => <ViewportRoleIcon key={id} role={iconRole(workshopRole(id))} size={32} />)}
          </span>}
          <p className="script-card__meta">{script.roles.length} 名角色 · {limit === null ? t('暂无可用人数') : `最多 ${limit} 人`}{!local && !compact && <> · 创建者 <CreatorName script={script} /></>}</p>
          {compact && !local && <p className="script-card__shared">创建者 <CreatorName script={script} /> · {sharedLabel(script)}</p>}
          {script.origin && <p className="script-card__meta">剧本广场 · 第 {script.origin.revision} 版 · 原作者 {script.origin.author}
            {script.origin.publisher !== script.origin.author && <> · 发布者 {script.origin.publisher}</>}</p>}
          {script.publication && <p className="script-card__meta">
            {script.publication.status === 'removed' ? '管理员已下架' : script.publication.status === 'withdrawn' ? '已撤回' : `已公开第 ${script.publication.revision} 版`}
          </p>}
          {unavailable.length > 0 && <p className="script-card__warning">含当前不可用角色：{unavailable.map(role => role.name).join('、')}</p>}
          <div className="script-card__actions">
            <button type="button" className="button button--primary" onClick={() => setEditing({ script, restored })}><PencilLine size={16} />{t('编辑')}</button>
            <button className="button button--ghost" type="button" disabled={!!unavailable.length} onClick={() => setEditing({ script, restored, preview: true })}>
              <ImageDown size={16} />{t('剧本图')}
            </button>
            {!local && script.publication?.status !== 'removed' && <button className="button button--secondary script-publish" type="button"
              aria-haspopup="dialog" onClick={() => setPublishing(script)} disabled={busy || loading}>
              <Upload size={16} />{script.publication?.status === 'published' ? '更新发布' : '发布'}
            </button>}
            {compact ? <CompactMenu title={`「${script.name}」更多操作`} disabled={busy}>{more}</CompactMenu> : more}
          </div>
        </li>;
      })}</ul>)}

    {publishing && <PublishScript script={publishing} onClose={() => setPublishing(undefined)}
      onDone={() => { setPublishing(undefined); void load(); }} />}
    {importingJson && <ScriptJsonImport available={id => workshopRegistry.has(id)}
      onImport={draft => setEditing({ script: null, draft })} onClose={() => setImportingJson(false)} />}
    {discarding && <Modal title="丢弃草稿？" onClose={() => setDiscarding(undefined)} footer={<>
      <button type="button" className="button button--ghost" onClick={() => setDiscarding(undefined)}>{t('取消')}</button>
      <button type="button" className="button button--danger" onClick={() => {
        try { discardDraft(discarding.id); setDrafts(localDrafts()); setDiscarding(undefined); }
        catch (failure) { notify(errorText(failure), 'error'); }
      }}>确认丢弃</button>
    </>}>
      <p>将丢弃「{discarding.name.trim() || t('未命名剧本')}」的未保存修改，已保存的剧本会保留。</p>
    </Modal>}
    {uploading && <Modal title="另存到账号" onClose={() => setUploading(undefined)} dismissible={!busy} footer={<>
      <button type="button" className="button button--ghost" disabled={busy} onClick={() => setUploading(undefined)}>{t('取消')}</button>
      <button type="button" className="button button--primary" disabled={busy} onClick={() => void upload(uploading)}>确认另存</button>
    </>}>
      <p>将「{uploading.name}」已保存的版本复制到当前账号。保留本机原稿和草稿，不覆盖账号里的同名剧本。</p>
    </Modal>}
    {removing && <Modal title="从剧本库中移除" onClose={() => setRemoving(undefined)} dismissible={!busy} footer={<>
      <button type="button" className="button button--ghost" disabled={busy} onClick={() => setRemoving(undefined)}>{t('取消')}</button>
      <button type="button" className="button button--danger" disabled={busy} onClick={() => void remove(removing)}>确认移除</button>
    </>}>
      {local ? <p>将删除本机的「{removing.name}」及其草稿，无法恢复。</p> : removing.refCount > 1
        ? <p>该剧本仍被 {removing.refCount} 人引用，只会从你的库中移除；其他引用者不受影响。</p>
        : <p>你是最后一个引用者，移除后「{removing.name}」的个人库原稿将被删除，无法恢复。</p>}
      {removing.publication?.status === 'published' && <p>公共版仍会保留。如需撤回，请前往「剧本广场 → 我的发布」。</p>}
    </Modal>}
  </main>;
}
