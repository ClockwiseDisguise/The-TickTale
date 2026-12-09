import { useEffect, useId, useMemo, useState } from 'react';
import { LoadingDots } from '../../shared/ui/LoadingDots';
import { ArrowLeft, Search } from 'lucide-react';
import { CATEGORY_NAMES, ROLES as GAME_ROLES } from '../../shared/roles/catalog';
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
const ROLES = GAME_ROLES.map(role => ({...role, name: wikiRoleTitle(role.id), text: wikiAbilityText(role.id)}));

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

  function openTab(next: WikiTab) {
    pushView({ accountPage: 'wiki', wikiTab: next }, wikiTabHash(next));
    setTab(next);
    setSelectedId(null);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  if (selectedRole) return <RoleWikiPage key={selectedRole.id} role={selectedRole} section={roleSection} onBack={backToIndex} onHome={onHome} />;

  return <main className="account-main wiki-page">
    {onBack && <button type="button" className="back-link" onClick={onBack}><ArrowLeft size={16} />返回上一页</button>}
    <div className="wiki-heading">
      <span className="eyebrow">CLOCKTOWER ARCHIVE</span>
      <h1>钟楼百科</h1>
      <p className="muted">{article ? article.summary : `${ROLES.length} 个角色 · 三套基础剧本及实验性角色`}</p>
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
          <label className="wiki-search-label field__label" htmlFor={searchId}>搜索角色</label>
          <input id={searchId} className="wiki-search" type="search" aria-describedby={searchHintId} value={query} placeholder="例如：占卜师、Washerwoman、中毒" onChange={event => setQuery(event.target.value)} />
          <p id={searchHintId} className="wiki-search-hint field__hint">支持角色名、英文名或能力关键词</p>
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
          <p>角色资料以中文官网原文为准，未收录正文保留空白。</p>
        </footer>
      </>}
    </div>
  </main>;
}
