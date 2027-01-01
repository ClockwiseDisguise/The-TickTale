import { useCopy } from '../../shared/i18n';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BookmarkPlus, Check, ChevronLeft, ChevronRight, RefreshCw, Search, SlidersHorizontal } from 'lucide-react';
import { POOL_PAGE_SIZE, type ScriptPoolAction, type ScriptPoolItem, type ScriptPoolPage, type ScriptPoolQuery } from '@ticktale/protocol';
import { HttpFailure } from '../../shared/http';
import { ViewportRoleIcon } from '../../shared/roles/RoleIcon';
import { AccountPageHeader } from '../../shared/ui/AccountPageHeader';
import { EmptyState } from '../../shared/ui/EmptyState';
import { LoadingDots } from '../../shared/ui/LoadingDots';
import { notify } from '../../shared/ui/useToast';
import { compactViewportQuery, useViewportMatch } from '../../shared/useViewportMatch';
import { CATEGORY_NAMES, iconRole, SCRIPT_CATEGORIES, WORKSHOP_ROLES, workshopRole } from './roles';
import { playerCountLabel } from './ScriptHints';
import { reportSummary, ScriptPoolPreview } from './ScriptPoolPreview';
import { scriptsApi } from './transport';

const initial: ScriptPoolQuery = { sort: 'newest', scope: 'all', offset: 0 };
const scopes = { all: '全部剧本', mine: '我的发布', reported: '被举报' } as const;
const completed = { collect: '已加入我的剧本库', withdraw: '已撤回发布', report: '已提交举报', dismiss: '已忽略举报', takedown: '已下架剧本' };
const date = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'numeric', day: 'numeric' });

function actionError(failure: unknown) {
  if (failure instanceof HttpFailure) {
    if (failure.code === 'script-limit-reached') return '我的剧本库已满，请先移除一部再收录。';
    if (failure.code === 'version-conflict') return '公共版已更新，请刷新列表后重新预览。';
    if (failure.code === 'script-not-found') return '该剧本已撤回或下架，请刷新列表。';
  }
  return failure instanceof Error ? failure.message : '操作失败，请重试。';
}

function Composition({ roles, highlight }: { roles: string[]; highlight?: string }) {
  const roster = roles.map(workshopRole);
  return <dl className="pool-composition" aria-label="角色阵容">
    {SCRIPT_CATEGORIES.map(category => {
      const group = roster.filter(role => role.category === category);
      const face = group.find(role => role.id === highlight) ?? group[0];
      return <div key={category} data-category={category}>
        <dt>{CATEGORY_NAMES[category]}</dt>
        <dd>{face && <ViewportRoleIcon role={iconRole(face)} size={34} />}{group.length}</dd>
      </div>;
    })}
  </dl>;
}

function PoolFilters({ query, change }: { query: ScriptPoolQuery; change(next: ScriptPoolQuery): void }) {
  const { t } = useCopy();
  const compact = useViewportMatch(compactViewportQuery);
  const [expanded, setExpanded] = useState(false);
  const [search, setSearch] = useState(query.q ?? '');
  const q = search.trim().normalize('NFC') || undefined;
  const filter = (values: Partial<ScriptPoolQuery>) => change({ ...query, q, ...values, offset: 0 });
  useEffect(() => {
    if (q === query.q) return;
    const timer = window.setTimeout(() => change({ ...query, q, offset: 0 }), 350);
    return () => window.clearTimeout(timer);
  }, [q, query, change]);
  const narrowed = !!query.players || !!query.role;
  return <form className="pool-filters" onSubmit={event => { event.preventDefault(); filter({}); }}>
    <label className="pool-search"><span className="sr-only">搜索剧本名、发布者或原作者</span>
      <Search size={17} aria-hidden="true" />
      <input value={search} maxLength={64} type="search" placeholder="搜索剧本名、发布者或原作者"
        onChange={event => setSearch(event.target.value)} />
    </label>
    {compact && <button type="button" className="button button--secondary" aria-expanded={expanded}
      onClick={() => setExpanded(!expanded)}><SlidersHorizontal size={16} />{t('筛选')}{narrowed ? ' · ' + [query.players, query.role].filter(Boolean).length : ''}</button>}
    {(!compact || expanded) && <div className="pool-filters__options">
      <label><span className="sr-only">适用人数</span>
        <select value={query.players ?? ''} onChange={e => filter({ players: Number(e.target.value) || undefined })}>
          <option value="">全部人数</option>
          {Array.from({ length: 11 }, (_, i) => <option key={i} value={i + 5}>{i + 5} {t('人')}</option>)}
        </select>
      </label>
      <label><span className="sr-only">包含角色</span>
        <select value={query.role ?? ''} onChange={e => filter({ role: e.target.value || undefined })}>
          <option value="">全部角色</option>
          {SCRIPT_CATEGORIES.map(category => <optgroup key={category} label={CATEGORY_NAMES[category]}>
            {WORKSHOP_ROLES.filter(role => role.category === category).map(role =>
              <option key={role.id} value={role.id}>{role.name}</option>)}
          </optgroup>)}
        </select>
      </label>
      <label><span className="sr-only">{t('排序')}</span>
        <select value={query.sort} onChange={e => filter({ sort: e.target.value as ScriptPoolQuery['sort'] })}>
          <option value="newest">{t('最新发布')}</option><option value="popular">最多收录</option>
        </select>
      </label>
      <button type="button" className="text-button" disabled={!narrowed && !search && query.sort === initial.sort}
        onClick={() => { setSearch(''); change({ ...initial, scope: query.scope }); }}>{t('重置')}</button>
    </div>}
    {compact && !expanded && (narrowed || query.sort === 'popular') && <p className="pool-filters__active">
      {[query.players && query.players + ' 人', query.role && '包含' + workshopRole(query.role).name,
        query.sort === 'popular' && '最多收录'].filter(Boolean).join(' · ')}
    </p>}
  </form>;
}

export function ScriptPool({ navigation, guest, admin, onHome, onLogin, onLibrary }: {
  navigation: ReactNode; guest: boolean; admin: boolean; onHome(): void; onLogin?(): void; onLibrary(): void;
}) {
  const { t } = useCopy();
  const [query, setQuery] = useState(initial);
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState<{ query: ScriptPoolQuery; page: ScriptPoolPage }>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [preview, setPreview] = useState<ScriptPoolItem>();
  const [failure, setFailure] = useState('');
  const compact = useViewportMatch(compactViewportQuery);
  const top = useRef<HTMLElement>(null);
  const page = result?.query === query ? result.page : undefined;
  const reload = () => setRefresh(value => value + 1);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    void scriptsApi.pool(query, controller.signal).then(data => {
      if (controller.signal.aborted) return;
      if (!data.items.length && query.offset) {
        setQuery({ ...query, offset: Math.max(0, query.offset - POOL_PAGE_SIZE) });
      } else setResult({ query, page: data });
    }).catch(reason => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '读取公共共享池失败');
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [query, refresh]);

  async function act(input: Exclude<ScriptPoolAction, { action: 'publish' }>) {
    if (busy) return;
    setBusy(true);
    setFailure('');
    try {
      await scriptsApi.poolAction(input);
      notify(completed[input.action], 'success');
      setPreview(undefined);
      reload();
    } catch (reason) {
      if (preview) setFailure(actionError(reason));
      else notify(actionError(reason), 'error');
    } finally { setBusy(false); }
  }
  function turn(step: number) {
    setQuery({ ...query, offset: query.offset + step * POOL_PAGE_SIZE });
    top.current?.focus({ preventScroll: true });
    top.current?.scrollIntoView?.({ block: 'start' });
  }
  const filtered = !!(query.q || query.role || query.players);
  return <main className="account-main scripts-page account-section-page">
    <AccountPageHeader title={t('剧本工坊')} description="在公共共享池挑选剧本，收录到自己的库中再编辑或开局。" onHome={onHome}
      actions={<button type="button" className={compact ? 'refresh-button' : 'button button--secondary refresh-button'} aria-label={t('刷新')}
        disabled={busy || loading} onClick={reload}><RefreshCw size={16} className={loading ? 'spin' : ''} />{!compact && '刷新'}</button>} />
    {navigation}
    <section className="script-pool" aria-label={t('公共共享池')} ref={top} tabIndex={-1}>
      <PoolFilters query={query} change={setQuery} />
      {!guest && <div className="pool-scope" role="group" aria-label="发布范围">
        {(Object.keys(scopes) as ScriptPoolQuery['scope'][]).map(scope => (scope !== 'reported' || admin) &&
          <button type="button" key={scope} aria-pressed={scope === query.scope}
            onClick={() => setQuery({ ...query, scope, offset: 0 })}>{scopes[scope]}</button>)}
      </div>}
      {error && <div className="scripts-load-error" role="alert"><p>公共共享池读取失败，{error}</p>
        <button type="button" className="text-button" onClick={reload}>{t('重新加载')}</button></div>}
      {loading && !page && <LoadingDots label="正在读取共享剧本…" fill />}
      {page && !page.items.length && <div className="scripts-empty">
        <img src="/workshop/floating-books.webp" alt="" />
        <EmptyState title={filtered ? '没有匹配的剧本' : query.scope === 'reported' ? '暂无待处理举报'
          : query.scope === 'mine' ? '你还没有公开的剧本' : '共享池还没有剧本'}
          description={filtered ? '试试其他剧本名、人数或角色。' : query.scope === 'reported' ? '收到举报的剧本会显示在这里。'
            : '在「我的剧本库」中选择已保存的剧本，点击「发布」。'} />
        {!filtered && query.scope !== 'reported' && <button className="button button--secondary" type="button"
          onClick={guest ? onLogin : onLibrary}>{guest ? '登录后发布' : '去我的剧本库'}</button>}
      </div>}
      {page && page.items.length > 0 && <ul className="pool-list" aria-busy={loading}>
        {page.items.map(item => {
          const { id, snapshot, revision, collected, mine } = item;
          const reports = reportSummary(item);
          return <li className="pool-row" key={id}>
            <div className="pool-row__copy">
              <div className="pool-row__title"><h3>{snapshot.name}</h3><strong>{playerCountLabel(snapshot.playable)}</strong></div>
              <p className="pool-row__byline">{mine ? '我发布的' : snapshot.publisher} · {date.format(item.publishedAt)} · {item.collections} 人收录</p>
              {item.description && <p className="pool-row__intro">{item.description}</p>}
              {admin && reports && <p className="pool-row__reports">举报 · {reports}</p>}
            </div>
            <Composition roles={snapshot.roles} highlight={query.role} />
            <div className="pool-row__actions">
              <button type="button" className="button button--secondary" aria-label={`预览「${snapshot.name}」`}
                aria-haspopup="dialog" onClick={() => { setFailure(''); setPreview(item); }}>{mine ? '预览与管理' : t('预览')}</button>
              {!guest && !mine && <button className="button button--primary" type="button" disabled={collected || busy || loading}
                aria-label={`${collected ? '已收录' : '收录'}「${snapshot.name}」`} onClick={() => void act({ action: 'collect', id, revision })}>
                {collected ? <Check size={16} /> : <BookmarkPlus size={16} />}{collected ? '已收录' : '收录'}
              </button>}
            </div>
          </li>;
        })}
      </ul>}
      {page && (query.offset > 0 || page.more) && <div className="pool-pages">
        <button type="button" className="button button--ghost" disabled={loading || !query.offset} onClick={() => turn(-1)}><ChevronLeft size={16} />{t('上一页')}</button>
        <span>第 {1 + query.offset / POOL_PAGE_SIZE} 页</span>
        <button type="button" className="button button--ghost" disabled={loading || !page.more} onClick={() => turn(1)}>{t('下一页')}<ChevronRight size={16} /></button>
      </div>}
    </section>
    {preview && <ScriptPoolPreview item={preview} guest={guest} admin={admin} busy={busy} error={failure}
      onAction={action => void act(action)} onClose={() => setPreview(undefined)}
      onLogin={() => { setPreview(undefined); onLogin?.(); }} />}
  </main>;
}
