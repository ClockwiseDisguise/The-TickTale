import { useEffect, useId, useMemo, useState } from 'react';
import { LoadingDots } from '../../shared/ui/LoadingDots';
import { ArrowLeft, ChevronRight, Search, X } from 'lucide-react';
import { CATEGORY_NAMES, ROLES as GAME_ROLES, SCRIPTS } from '../../shared/roles/catalog';
import type { Category } from '../../shared/roles/catalog';
import { RoleIcon } from '../../shared/roles/RoleIcon';
import { EmptyState } from '../../shared/ui/EmptyState';
import { MotionTabs } from '../../shared/motion';
import { pushView, replaceView } from '../../shared/viewHistory';
import { RoleWikiPage } from './RoleWikiPage';
import { RuleWikiArticle } from './RuleWikiArticle';
import { KNOWLEDGE_VERSION, readFull, wikiAbilityText, wikiRoleTitle, type RuleArticle } from '@ticktale/content/knowledge/full';
import { wikiRoleHash, wikiRoleIdFromHash, wikiRoleSectionFromHash, wikiTabFromHash, wikiTabHash } from './wikiLinks';
import type { WikiTab } from './wikiLinks';
import './wiki.css';

const normalize = (value: string) => value.normalize('NFC').toLowerCase().replace(/[\s·・-]/g, '');
const categories = Object.keys(CATEGORY_NAMES) as Category[];
const scriptLabelByRoleId = new Map<string, string>(
  GAME_ROLES.map(role => {
    const label = SCRIPTS.filter(script => script.roles.includes(role.id)).map(script => script.name).join(' / ');
    return [role.id, label || '实验性角色'];
  }),
);
const ROLES = GAME_ROLES.map(role => ({ ...role, name: wikiRoleTitle(role.id), text: wikiAbilityText(role.id) }));
const isEvilCategory = (category: Category) => category === 'minion' || category === 'demon';

export function WikiPage({ onBack, onHome }: { onBack?(): void; onHome?(): void }) {
  const searchId = useId();
  const searchHintId = useId();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<Category | 'all'>('all');
  const [tab, setTab] = useState<WikiTab>(() => wikiTabFromHash() ?? 'roles');
  const [selectedId, setSelectedId] = useState<string | null>(() => wikiRoleIdFromHash());
  const [roleSection, setRoleSection] = useState(() => wikiRoleSectionFromHash());
  const filtered = useMemo(() => {
    const needle = normalize(query);
    return ROLES.filter(role => (category === 'all' || role.category === category)
      && (!needle || normalize(`${role.name}${role.id}${role.text}`).includes(needle)));
  }, [query, category]);
  const groups = categories
    .map(id => ({ category: id, roles: filtered.filter(role => role.category === id) }))
    .filter(group => group.roles.length > 0);
  const selectedRole = ROLES.find(role => role.id === selectedId);
  const [articlesByTab, setArticlesByTab] = useState<Partial<Record<WikiTab, RuleArticle>>>({});
  const [failedArticle, setFailedArticle] = useState<string | null>(null);
  const article = tab === 'roles' ? null : (articlesByTab[tab] ?? null);
  useEffect(() => {
    if (tab === 'roles' || articlesByTab[tab]) return;
    let active = true;
    setFailedArticle(null);
    void readFull(KNOWLEDGE_VERSION, tab, 'article').then(result => {
      if (active && result?.article) setArticlesByTab(prev => ({ ...prev, [tab]: result.article! }));
      else if (active) setFailedArticle(tab);
    }, () => { if (active) setFailedArticle(tab); });
    return () => { active = false; };
  }, [tab, articlesByTab]);
  const clearFilters = () => { setQuery(''); setCategory('all'); };

  useEffect(() => {
    const sync = () => {
      setSelectedId(wikiRoleIdFromHash());
      setRoleSection(wikiRoleSectionFromHash());
      setTab(wikiTabFromHash() ?? 'roles');
      window.scrollTo({ top: 0, behavior: 'instant' });
    };
    window.addEventListener('hashchange', sync);
    window.addEventListener('popstate', sync);
    return () => {
      window.removeEventListener('hashchange', sync);
      window.removeEventListener('popstate', sync);
    };
  }, []);

  function openRole(roleId: string) {
    pushView({ accountPage: 'wiki', roleId }, wikiRoleHash(roleId));
    setTab('roles');
    setSelectedId(roleId);
    setRoleSection(null);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  // 无应用内上一页（深链/刷新）时的兜底：替换当前条目回到索引，避免与索引的“返回上一页”互相弹跳。
  function backToIndex() {
    replaceView({ accountPage: 'wiki' }, wikiTabHash('roles'));
    setTab('roles');
    setSelectedId(null);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  // 切换百科顶部栏目只替换当前历史条目，避免“返回上一页”在几个 Tab 之间来回打转。
  function openTab(next: WikiTab) {
    replaceView({ accountPage: 'wiki', wikiTab: next }, wikiTabHash(next));
    setTab(next);
    setSelectedId(null);
    if (window.scrollY > 140) window.scrollTo({ top: 0, behavior: 'instant' });
  }

  if (selectedRole) return <RoleWikiPage key={selectedRole.id} role={selectedRole} section={roleSection} onBack={backToIndex} onHome={onHome} />;

  return <main className="account-main wiki-page">
    {onBack && <button type="button" className="back-link" onClick={onBack}><ArrowLeft size={16} />返回上一页</button>}
    <div className="wiki-heading">
      <span className="eyebrow">CLOCKTOWER ARCHIVE</span>
      <h1>钟楼百科</h1>
      <p className="muted">{`${ROLES.length} 个角色 · 三套基础剧本及实验性角色`}</p>
    </div>
    <MotionTabs activeKey={tab} className="wiki-tabs profile-tabs" label="钟楼百科栏目">
      <button type="button" role="tab" id="wiki-tab-roles" aria-controls="wiki-panel" aria-selected={tab === 'roles'} tabIndex={tab === 'roles' ? 0 : -1} onClick={() => openTab('roles')}>
        角色索引<span>{ROLES.length}</span>
      </button>
      <button type="button" role="tab" id="wiki-tab-rules" aria-controls="wiki-panel" aria-selected={tab === 'rules'} tabIndex={tab === 'rules' ? 0 : -1} onClick={() => openTab('rules')}>
        规则概要
      </button>
      <button type="button" role="tab" id="wiki-tab-details" aria-controls="wiki-panel" aria-selected={tab === 'details'} tabIndex={tab === 'details' ? 0 : -1} onClick={() => openTab('details')}>
        重要细节
      </button>
    </MotionTabs>
    <div id="wiki-panel" role="tabpanel" aria-labelledby={`wiki-tab-${tab}`}>
      {article ? <RuleWikiArticle article={article} /> : tab !== 'roles' ? failedArticle === tab ? <p className="muted" role="status">文章暂时无法读取。</p> : <LoadingDots label="正在读取文章…" /> : <>
        <div className="wiki-toolbar">
          <div className="wiki-search-box">
            <label className="sr-only" htmlFor={searchId}>搜索角色</label>
            <Search size={16} className="wiki-search-icon" aria-hidden="true" />
            <input
              id={searchId}
              className="wiki-search"
              type="search"
              aria-describedby={searchHintId}
              value={query}
              placeholder="搜索角色名、英文名或能力关键词（如：占卜师、中毒）"
              onChange={event => setQuery(event.target.value)}
            />
            {query && <button type="button" className="wiki-search-clear" aria-label="清除搜索" onClick={() => setQuery('')}><X size={15} /></button>}
            <span id={searchHintId} className="sr-only">支持角色名、英文名或能力关键词</span>
          </div>
          <div className="wiki-filters" role="group" aria-label="按类别筛选">
            <button type="button" data-category="all" aria-pressed={category === 'all'} onClick={() => setCategory('all')}>全部<span>{ROLES.length}</span></button>
            {categories.map(id => <button key={id} type="button" data-category={id} aria-pressed={category === id} onClick={() => setCategory(id)}>{CATEGORY_NAMES[id]}<span>{ROLES.filter(role => role.category === id).length}</span></button>)}
          </div>
        </div>
        <p className="wiki-count" role="status">找到 {filtered.length} 个角色</p>
        {filtered.length === 0
          ? <div className="wiki-empty">
            <EmptyState icon={<Search size={30} />} title="没有找到匹配的角色" description="换个关键词，或清除类别筛选。" />
            <button type="button" className="button button--secondary" onClick={clearFilters}>清除筛选</button>
          </div>
          : groups.map(group => <section className="wiki-group" data-category={group.category} data-alignment={isEvilCategory(group.category) ? 'evil' : 'good'} key={group.category}>
            <h2>{CATEGORY_NAMES[group.category]}<span>{group.roles.length}</span></h2>
            <div className="wiki-group__list">
              {group.roles.map(role => <button
                key={role.id}
                type="button"
                className="wiki-role"
                data-category={role.category}
                data-alignment={isEvilCategory(role.category) ? 'evil' : 'good'}
                aria-label={`查看${role.name}的百科详情`}
                onClick={() => openRole(role.id)}
              >
                <div className="wiki-role__header">
                  <RoleIcon role={role} size={46} />
                  <span className="wiki-role__identity">
                    <strong>{role.name}</strong>
                    <span className="wiki-role__tags">
                      <small className="wiki-role__badge">{CATEGORY_NAMES[role.category]}</small>
                      <small className="wiki-role__script">{scriptLabelByRoleId.get(role.id)}</small>
                    </span>
                  </span>
                  <ChevronRight size={16} className="wiki-role__chevron" aria-hidden="true" />
                </div>
                <span className="wiki-role__text">{role.text}</span>
              </button>)}
            </div>
          </section>)}
        <footer className="wiki-footer">
          <p>角色资料以中文官网原文为准，未收录正文保留空白。</p>
        </footer>
      </>}
    </div>
  </main>;
}
