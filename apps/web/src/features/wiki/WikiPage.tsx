import { useCopy } from '../../shared/i18n';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { LoadingDots } from '../../shared/ui/LoadingDots';
import { ChevronRight, Search, X } from 'lucide-react';
import { CATEGORY_NAMES, ROLES as GAME_ROLES, WIKI_SCRIPTS, matchesRoleSearch, roleSourceLabel } from '../../shared/roles/catalog';
import type { Category } from '../../shared/roles/catalog';
import { ViewportRoleIcon } from '../../shared/roles/RoleIcon';
import { AccountPageHeader } from '../../shared/ui/AccountPageHeader';
import { EmptyState } from '../../shared/ui/EmptyState';
import { MotionTabs } from '../../shared/motion';
import { navigateView, pushView, replaceView, subscribeView } from '../../shared/viewHistory';
import { roleFeedbackHash } from '../feedback/feedbackLinks';
import { RoleWikiPage } from './RoleWikiPage';
import { RuleWikiArticle } from './RuleWikiArticle';
import { ScriptWikiIndex } from './ScriptWikiIndex';
import { ScriptWikiPage } from './ScriptWikiPage';
import { useScriptPreferences } from '../scripts/useScriptPreferences';
import { KNOWLEDGE_VERSION, readFull, wikiAbilityText, wikiRoleTitle, type RuleArticle } from '@ticktale/content/knowledge/full';
import { wikiRoleHash, wikiRoleIdFromHash, wikiRoleSectionFromHash, wikiScriptHash, wikiScriptIdFromHash, wikiTabFromHash, wikiTabHash } from './wikiLinks';
import type { WikiTab } from './wikiLinks';
import './wiki.css';

const categories = Object.keys(CATEGORY_NAMES) as Category[];
// 独立阅读包不包含主应用，需从线上站点进入登录流程。
const appRoot = import.meta.env.MODE === 'wiki-reading' ? 'https://ticktale.online/' : '/';
const ROLES = GAME_ROLES.map(role => ({ ...role, name: wikiRoleTitle(role.id), text: wikiAbilityText(role.id) }));
const roleGroups = categories.map(category => ({ category, roles: ROLES.filter(role => role.category === category) }));
const isEvilCategory = (category: Category) => category === 'minion' || category === 'demon';

export function WikiPage({ onBack, onHome, offline = false }: { onBack?(): void; onHome?(): void; offline?: boolean }) {
  const { t, label, ability, english } = useCopy();
  const totals = english ? `${ROLES.length} characters · ${WIKI_SCRIPTS.length} scripts` : label(`${ROLES.length} 个角色 · ${WIKI_SCRIPTS.length} 个剧本`);
  const searchId = useId();
  const searchHintId = useId();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<Category | 'all'>('all');
  const [hash, setHash] = useState(() => location.hash);
  const hashRef = useRef(location.hash);
  const tab = wikiTabFromHash(hash) ?? 'roles';
  const selectedId = wikiRoleIdFromHash(hash);
  const scriptId = wikiScriptIdFromHash(hash);
  const selectedScript = WIKI_SCRIPTS.find(script => script.id === scriptId);
  const favorites = useScriptPreferences(tab === 'scripts' && !offline);
  const groups = useMemo(() => roleGroups
    .filter(group => category === 'all' || group.category === category)
    .map(group => query ? { ...group, roles: group.roles.filter(role => matchesRoleSearch(role, query, role.text) || (
      [label(role.name), label(roleSourceLabel(role.id) ?? ''), ability(role)].some(value => value.toLowerCase().includes(query.trim().toLowerCase())))) } : group)
    .filter(group => group.roles.length > 0), [query, category, english, label, ability]);
  const count = groups.reduce((sum, group) => sum + group.roles.length, 0);
  const selectedRole = ROLES.find(role => role.id === selectedId);
  const [articlesByTab, setArticlesByTab] = useState<Partial<Record<WikiTab, RuleArticle>>>({});
  const [failedArticle, setFailedArticle] = useState<string | null>(null);
  const article = articlesByTab[tab];
  useEffect(() => {
    if (tab === 'roles' || tab === 'scripts' || articlesByTab[tab]) return;
    let active = true;
    setFailedArticle(null);
    void readFull(KNOWLEDGE_VERSION, tab, 'article').then(result => {
      if (active && result?.article) setArticlesByTab(prev => ({ ...prev, [tab]: result.article! }));
      else if (active) setFailedArticle(tab);
    }, () => { if (active) setFailedArticle(tab); });
    return () => { active = false; };
  }, [tab, articlesByTab]);
  const clearFilters = () => { setQuery(''); setCategory('all'); };

  function commitHash() {
    hashRef.current = location.hash;
    setHash(hashRef.current);
  }

  useEffect(() => {
    const sync = () => {
      // 目录锚点跳转只改章节参数，且会同时触发 popstate 和 hashchange；仅在路由变化时回到顶部。
      const nextRoute = location.hash.split('?')[0];
      const previousRoute = hashRef.current.split('?')[0];
      commitHash();
      if (nextRoute !== previousRoute) window.scrollTo({ top: 0, behavior: 'instant' });
    };
    return subscribeView(sync);
  }, []);

  function openRole(roleId: string) {
    pushView({ accountPage: 'wiki', roleId }, wikiRoleHash(roleId));
    commitHash();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function openScript(scriptId: string) {
    pushView({ accountPage: 'wiki', scriptId }, wikiScriptHash(scriptId));
    commitHash();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  // 切换百科顶部栏目只替换当前历史条目，避免“返回上一页”在几个 Tab 之间来回打转。
  function openTab(next: WikiTab) {
    replaceView({ accountPage: 'wiki', wikiTab: next }, wikiTabHash(next));
    commitHash();
    if (selectedRole || selectedScript || window.scrollY > 140) window.scrollTo({ top: 0, behavior: 'instant' });
  }

  if (selectedRole) return <RoleWikiPage key={selectedRole.id} role={selectedRole} section={wikiRoleSectionFromHash(hash)} onBack={() => openTab('roles')} onHome={onHome} onOpenRole={openRole} />;
  if (selectedScript) return <ScriptWikiPage key={selectedScript.id} script={selectedScript} favorites={favorites} onOpenRole={openRole} onBack={() => openTab('scripts')} onHome={onHome} />;

  return <main className="account-main wiki-page">
    {onBack
      ? <AccountPageHeader title={t('钟楼百科')} description={totals} onHome={onBack} />
      : <div className="wiki-heading">
        <span className="eyebrow">CLOCKTOWER ARCHIVE</span>
        <h1>{t('钟楼百科')}</h1>
        <p className="muted">{totals}</p>
      </div>}
    <MotionTabs activeKey={tab} className="wiki-tabs profile-tabs" label={t('钟楼百科栏目')}>
      <button type="button" role="tab" id="wiki-tab-roles" aria-controls="wiki-panel" aria-selected={tab === 'roles'} tabIndex={tab === 'roles' ? 0 : -1} onClick={() => openTab('roles')}>
        {t('角色索引')}<span>{ROLES.length}</span>
      </button>
      <button type="button" role="tab" id="wiki-tab-scripts" aria-controls="wiki-panel" aria-selected={tab === 'scripts'} tabIndex={tab === 'scripts' ? 0 : -1} onClick={() => openTab('scripts')}>
        {t('剧本图鉴')}<span>{WIKI_SCRIPTS.length}</span>
      </button>
      <button type="button" role="tab" id="wiki-tab-rules" aria-controls="wiki-panel" aria-selected={tab === 'rules'} tabIndex={tab === 'rules' ? 0 : -1} onClick={() => openTab('rules')}>
        {t('规则概要')}
      </button>
      <button type="button" role="tab" id="wiki-tab-details" aria-controls="wiki-panel" aria-selected={tab === 'details'} tabIndex={tab === 'details' ? 0 : -1} onClick={() => openTab('details')}>
        {t('重要细节')}
      </button>
      <button type="button" role="tab" id="wiki-tab-guide" aria-controls="wiki-panel" aria-selected={tab === 'guide'} tabIndex={tab === 'guide' ? 0 : -1} onClick={() => openTab('guide')}>
        {t('用户手册')}
      </button>
    </MotionTabs>
    <div id="wiki-panel" role="tabpanel" aria-labelledby={`wiki-tab-${tab}`}>
      {tab === 'scripts' ? <ScriptWikiIndex favorites={favorites} onOpenScript={openScript} />
      : article ? <RuleWikiArticle article={article} onOpenRole={openRole} /> : tab !== 'roles' ? failedArticle === tab ? <p className="muted" role="status">{t('文章暂时无法读取。')}</p> : <LoadingDots label={t('正在读取文章…')} /> : <>
        <div className="wiki-toolbar">
          <div className="wiki-search-box">
            <label className="sr-only" htmlFor={searchId}>{t('搜索角色')}</label>
            <Search size={16} className="wiki-search-icon" aria-hidden="true" />
            <input
              id={searchId}
              className="wiki-search"
              type="search"
              aria-describedby={searchHintId}
              value={query}
              placeholder={t('搜索角色名、英文名、来源或能力关键词')}
              onChange={event => setQuery(event.target.value)}
            />
            {query && <button type="button" className="wiki-search-clear" aria-label={t('清除搜索')} onClick={() => setQuery('')}><X size={15} /></button>}
            <span id={searchHintId} className="sr-only">{t('支持角色名、英文名、来源或能力关键词')}</span>
          </div>
          <div className="wiki-filters" role="group" aria-label={t('按类别筛选')}>
            <button type="button" data-category="all" aria-pressed={category === 'all'} onClick={() => setCategory('all')}>{t('全部')}<span>{ROLES.length}</span></button>
            {roleGroups.map(({ category: id, roles }) => <button key={id} type="button" data-category={id} aria-pressed={category === id} onClick={() => setCategory(id)}>{label(CATEGORY_NAMES[id])}<span>{roles.length}</span></button>)}
          </div>
        </div>
        <div className="wiki-count">
          <span role="status">{english ? `${count} character${count === 1 ? '' : 's'} found` : label(`找到 ${count} 个角色`)}</span>
          <a href={offline ? appRoot + roleFeedbackHash : roleFeedbackHash} onClick={event => {
            if (offline || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            navigateView({ accountPage: 'feedback' }, roleFeedbackHash);
          }}>{t('去反馈广场建议添加角色')}<ChevronRight size={14} aria-hidden="true" /></a>
        </div>
        {count === 0
          ? <div className="wiki-empty">
            <EmptyState icon={<Search size={30} />} title={t('没有找到匹配的角色')} description={t('换个关键词，或清除类别筛选。')} />
            <button type="button" className="button button--secondary" onClick={clearFilters}>{t('清除筛选')}</button>
          </div>
          : groups.map(group => <section className="wiki-group" data-category={group.category} data-alignment={isEvilCategory(group.category) ? 'evil' : 'good'} key={group.category}>
            <h2>{label(CATEGORY_NAMES[group.category])}<span>{group.roles.length}</span></h2>
            <div className="wiki-group__list">
              {group.roles.map(role => <button
                key={role.id}
                type="button"
                className="wiki-role"
                data-category={role.category}
                data-alignment={isEvilCategory(role.category) ? 'evil' : 'good'}
                aria-label={english ? `View ${label(role.name)}` : `查看${role.name}的百科详情`}
                onClick={() => openRole(role.id)}
              >
                <div className="wiki-role__header">
                  <ViewportRoleIcon role={role} size={46} />
                  <span className="wiki-role__identity">
                    <strong>{label(role.name)}</strong>
                    <span className="wiki-role__tags">
                      <small className="wiki-role__badge">{label(CATEGORY_NAMES[role.category])}</small>
                      <small className="wiki-role__script">{label(roleSourceLabel(role.id) ?? '')}</small>
                    </span>
                  </span>
                  <ChevronRight size={16} className="wiki-role__chevron" aria-hidden="true" />
                </div>
                <span className="wiki-role__text">{ability(role)}</span>
              </button>)}
            </div>
          </section>)}
        <footer className="wiki-footer">
          <p>{t('角色资料以中文官网原文为准，未收录正文保留空白。')}</p>
        </footer>
      </>}
    </div>
  </main>;
}
