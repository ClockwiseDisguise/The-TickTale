import { englishGuide } from './englishRoles';
import { useCopy } from '../../shared/i18n';
import { useEffect } from 'react';
import { OfficialWikiAdvice, RoleFlavor } from './OfficialWikiAdvice';
import { ArrowLeft, ExternalLink, Home } from 'lucide-react';
import { CATEGORY_NAMES, roleSourceLabel } from '../../shared/roles/catalog';
import type { Role } from '../../shared/roles/catalog';
import { RoleIcon } from '../../shared/roles/RoleIcon';
import { roleSourceUrl, sourceMetadata as ROLE_WIKI_SOURCES, wikiAbilityText, wikiRoleTitle } from '@ticktale/content/knowledge/full';
import { isCustomRole } from '@ticktale/content/roles';
import { wikiSectionUrl, wikiUrl as wikiSourceUrl } from '@ticktale/content/wiki-reference';
import { wikiRoleHash } from './wikiLinks';
import type { WikiRoleSection } from './wikiLinks';
import { backView, navigateView } from '../../shared/viewHistory';
import { WikiText } from './WikiText';

function alignmentForCategory(category: Role['category']) {
  return category === 'minion' || category === 'demon' ? 'evil' : 'good';
}

function focusSection(section: WikiRoleSection) {
  const heading = document.getElementById(`wiki-${section}-title`);
  heading?.scrollIntoView?.({ block: 'start', behavior: 'instant' });
  heading?.focus({ preventScroll: true });
}

export function RoleWikiPage({ role: gameRole, section, onBack, onHome, onOpenRole }: {
  role: Role; section?: WikiRoleSection | null; onBack(): void; onHome?(): void; onOpenRole?: (roleId: string) => void;
}) {
  const { t, label, ability, english } = useCopy();
  const role = english ? gameRole : { ...gameRole, name: wikiRoleTitle(gameRole.id), text: wikiAbilityText(gameRole.id) };
  const source = ROLE_WIKI_SOURCES[role.id];
  const guide = english ? englishGuide(role.id) : undefined;
  const regional = roleSourceLabel(role.id) === '华灯初上' || roleSourceLabel(role.id) === '山雨欲来';
  const official = english && !regional && !isCustomRole(role.id);
  const sourceUrl = official
    ? 'https://wiki.bloodontheclocktower.com/' + encodeURIComponent(label(role.name).replaceAll(' ', '_').replaceAll('’', "'"))
    : roleSourceUrl(role.id);
  const sections: { id: WikiRoleSection; label: string; title: string; description: string; anchor?: string }[] = [
    { id: 'overview', label: t('角色简介'), title: t('角色简介'), description: t('定位与能力概述'), anchor: source?.sections.overview },
    { id: 'examples', label: t('范例'), title: t('范例'), description: t('典型对局结算举例'), anchor: source?.sections.examples },
    { id: 'rules', label: t('规则细节'), title: t('规则细节'), description: t('判定与运作方式'), anchor: source?.sections.rules },
    { id: 'play', label: t('游玩建议'), title: t('游玩建议'), description: t('思路与配合要点'), anchor: source?.sections.play },
    ...((english ? alignmentForCategory(role.category) === 'good' : source?.sections.bluff) ? [{ id: 'bluff' as const, label: t('伪装建议'), title: english ? `Bluffing as the ${label(role.name)}` : label('伪装成' + role.name), description: t('假跳话术与应对'), anchor: source?.sections.bluff }] : []),
    ...((english ? alignmentForCategory(role.category) === 'evil' : source?.sections.counter) ? [{ id: 'counter' as const, label: t('对抗建议'), title: english ? `Playing against the ${label(role.name)}` : label('对抗' + role.name), description: t('识别与反制思路'), anchor: source?.sections.counter }] : []),
  ];
  const target = sections.some(item => item.id === section) ? section : null;
  function goBack() {
    backView(onBack);
  }
  useEffect(() => {
    if (!target) return;
    const frame = requestAnimationFrame(() => focusSection(target));
    return () => cancelAnimationFrame(frame);
  }, [role.id, target]);

  const alignment = alignmentForCategory(role.category);
  const custom = isCustomRole(role.id);

  return <main className="account-main wiki-page wiki-role-page" data-category={role.category} data-alignment={alignment}>
    <div className="wiki-role-nav">
      <button type="button" className="back-link" onClick={goBack}><ArrowLeft size={16} />{t('返回上一页')}</button>
      {onHome && <button type="button" className="back-link" onClick={onHome}><Home size={16} />{t('返回大厅')}</button>}
    </div>
    <header className="wiki-role-hero">
      <RoleIcon role={role} size={76} />
      <div className="wiki-role-hero__body">
        <p className="wiki-role-meta">{label(CATEGORY_NAMES[role.category])} · {label(roleSourceLabel(role.id) ?? '')}</p>
        <h1>{label(role.name)}</h1>
        <p className="wiki-role-ability"><WikiText text={ability(role)} currentRoleId={role.id} onOpenRole={onOpenRole} /></p>
        {!english && <RoleFlavor key={role.id} role={role} />}
      </div>
    </header>
    <div className="wiki-role-layout">
      <nav className="wiki-role-contents" aria-label={t('本页目录')}>
        <p>{t('本页目录')}</p>
        {sections.map(item => <a key={item.id} href={wikiRoleHash(role.id, item.id)} onClick={event => {
          if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey && event.button === 0) {
            event.preventDefault();
            const hash = wikiRoleHash(role.id, item.id);
            if (location.hash === hash) focusSection(item.id);
            else navigateView({ accountPage: 'wiki', roleId: role.id }, hash, true);
          }
        }}><span>{item.label}</span><small>{item.description}</small></a>)}
      </nav>
      <div className="wiki-role-reading">
        {sections.map(item => <section className="wiki-section" aria-labelledby={`wiki-${item.id}-title`} key={item.id}>
          <div className="wiki-section-heading">
            <h2 id={`wiki-${item.id}-title`} tabIndex={-1}>{item.title}</h2>
            {!english && item.anchor && <a className="wiki-section-source" href={wikiSectionUrl(role, item.anchor, source?.revisionId)} target="_blank" rel="noopener noreferrer" aria-label={`查看${item.label}原文`}>{t('原文')}<ExternalLink size={13} aria-hidden="true" /></a>}
          </div>

          {guide ? <div className="wiki-official-advice">
            {item.id === 'overview' ? <p>The {label(role.name)} is {role.category === 'outsider' ? 'an Outsider' : 'a ' + ({ townsfolk: 'Townsfolk', minion: 'Minion', demon: 'Demon' } as Record<string, string>)[role.category]}. Its default alignment is {alignment}.</p>
              : <p><WikiText text={guide[item.id]} currentRoleId={role.id} onOpenRole={onOpenRole} /></p>}
          </div> : <OfficialWikiAdvice key={role.id + item.id} role={role} section={item.id} onOpenRole={onOpenRole} />}
          {role.id === 'Moonchild' && item.id === 'overview' && (
            <p className="wiki-article__note">{t('本站对局中，若月之子在白天结束前未完成公开选择，由说书人代选一名存活玩家。')}</p>
          )}
        </section>)}
      </div>
    </div>
    <footer className="wiki-footer wiki-role-source">
      <p>{english && !custom ? regional ? 'Regional character. The English notes describe the local edition used here.' : 'Rules checked against the official character page. Examples and strategy by The TickTale.' : custom
        ? t('本站自创角色，能力文本与规则由作者维护。')
        : source && !Object.keys(source.sections).length
          ? t('本站根据官网固定版本整理规则摘要，未收录的建议章节保留空白。')
          : t('本页内容整理自中文钟楼百科原文，未收录正文保留空白。')}</p>
      {!custom && <a className="button button--secondary" href={sourceUrl ?? wikiSourceUrl(role)} target="_blank" rel="noopener noreferrer">
        {sourceUrl?.startsWith('https://wiki.bloodontheclocktower.com/') ? t('查看英文官网原文') : t('查看中文官网原文')}<ExternalLink size={16} aria-hidden="true" />
      </a>}
    </footer>
  </main>;
}
