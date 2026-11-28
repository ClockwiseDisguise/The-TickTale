import { useEffect, useId, useMemo, useState } from 'react';
import { LoadingDots } from '../../shared/ui/LoadingDots';
import { ArrowLeft, Search } from 'lucide-react';
import { CATEGORY_NAMES, ROLES, roleById } from '../../shared/roles/catalog';
import type { Category } from '../../shared/roles/catalog';
import { RoleIcon } from '../../shared/roles/RoleIcon';
import { EmptyState } from '../../shared/ui/EmptyState';
import { MotionTabs } from '../../shared/motion';
import { RoleWikiPage } from './RoleWikiPage';
import { RuleWikiArticle } from './RuleWikiArticle';
import { KNOWLEDGE_VERSION, readFull, type RuleArticle } from '@ticktale/content/knowledge/full';
import { wikiRoleHash, wikiRoleIdFromHash, wikiRoleSectionFromHash, wikiTabFromHash, wikiTabHash } from './wikiLinks';
import type { WikiTab } from './wikiLinks';
import './wiki.css';

const normalize = (value: string) => value.normalize('NFC').toLowerCase().replace(/[\s·・-]/g, '');
const categories = Object.keys(CATEGORY_NAMES) as Category[];

export function WikiPage({ onHome }: { onHome?(): void }) {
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
  const selectedRole = roleById(selectedId ?? undefined);
  const [loadedArticle, setLoadedArticle] = useState<RuleArticle | null>(null);
  const [failedArticle, setFailedArticle] = useState<string | null>(null);
  const article = loadedArticle?.id === tab ? loadedArticle : null;
  useEffect(() => {
    if (tab === 'roles') return;
    let active = true;
    setFailedArticle(null);
    void readFull(KNOWLEDGE_VERSION, tab, 'article').then(result => {
      if (active && result?.article) setLoadedArticle(result.article);
      else if (active) setFailedArticle(tab);
    }, () => { if (active) setFailedArticle(tab); });
    return () => { active = false; };
  }, [tab]);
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
    history.pushState({ accountPage: 'wiki', roleId }, '', wikiRoleHash(roleId));
    setTab('roles');
    setSelectedId(roleId);
    setRoleSection(null);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function backToIndex() {
    history.pushState({ accountPage: 'wiki' }, '', wikiTabHash('roles'));
    setTab('roles');
    setSelectedId(null);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function openTab(next: WikiTab) {
    history.pushState({ accountPage: 'wiki', wikiTab: next }, '', wikiTabHash(next));
    setTab(next);
    setSelectedId(null);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  if (selectedRole) return <RoleWikiPage key={selectedRole.id} role={selectedRole} section={roleSection} onBack={backToIndex} onHome={onHome} />;

  return <main className="account-main wiki-page">
    {onHome && <button type="button" className="back-link" onClick={onHome}><ArrowLeft size={16} />返回大厅</button>}
    <div className="wiki-heading">
      <span className="eyebrow">CLOCKTOWER ARCHIVE</span>
      <h1>钟楼百科</h1>
      <p className="muted">{article ? article.summary : `${ROLES.length} 个角色 · 暗流涌动 / 黯月初升 / 梦殒春宵`}</p>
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
      {article ? <RuleWikiArticle article={article} /> : tab !== 'roles' ? failedArticle === tab ? <p className="muted" role="status">本地文章暂时无法读取。</p> : <LoadingDots label="正在读取本地文章…" /> : <>
        <div className="wiki-toolbar">
          <label className="wiki-search-label field__label" htmlFor={searchId}>搜索角色</label>
          <input id={searchId} className="wiki-search" type="search" aria-describedby={searchHintId} value={query} placeholder="例如：占卜师、Washerwoman、中毒" onChange={event => setQuery(event.target.value)} />
          <p id={searchHintId} className="wiki-search-hint field__hint">支持角色名、英文 id 或能力关键词</p>
          <div className="wiki-filters" role="group" aria-label="按类别筛选">
            <button type="button" aria-pressed={category === 'all'} onClick={() => setCategory('all')}>全部<span>{ROLES.length}</span></button>
            {categories.map(id => <button key={id} type="button" aria-pressed={category === id} onClick={() => setCategory(id)}>{CATEGORY_NAMES[id]}<span>{ROLES.filter(role => role.category === id).length}</span></button>)}
          </div>
        </div>
        <p className="wiki-count" role="status">找到 {filtered.length} 个角色</p>
        {filtered.length === 0
          ? <div className="wiki-empty">
            <EmptyState icon={<Search size={30} />} title="没有找到匹配的角色" description="换个关键词，或清除类别筛选。" />
            <button type="button" className="button button--secondary" onClick={clearFilters}>清除筛选</button>
          </div>
          : groups.map(group => <section className="wiki-group" key={group.category}>
            <h2>{CATEGORY_NAMES[group.category]}<span>{group.roles.length}</span></h2>
            <div className="wiki-group__list">
              {group.roles.map(role => <button key={role.id} type="button" className="wiki-role" aria-label={`查看${role.name}的百科详情`} onClick={() => openRole(role.id)}>
                <RoleIcon role={role} />
                <span className="wiki-role__identity"><strong>{role.name}</strong><small>{CATEGORY_NAMES[role.category]}</small></span>
                <span className="wiki-role__text">{role.text}</span>
              </button>)}
            </div>
          </section>)}
        <footer className="wiki-footer">
          <p>角色资料整理自公开资料，共 {ROLES.length} 个角色。规则细节、提示与规则文档整理自社区维护的钟楼百科，本站与其无隶属关系；能力文本以游戏内为准。</p>
        </footer>
      </>}
    </div>
  </main>;
}
