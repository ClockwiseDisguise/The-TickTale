import { useEffect } from 'react';
import { OfficialWikiAdvice } from './OfficialWikiAdvice';
import { ArrowLeft, ExternalLink, Home } from 'lucide-react';
import { CATEGORY_NAMES, SCRIPTS } from '../../shared/roles/catalog';
import type { Role } from '../../shared/roles/catalog';
import { RoleIcon } from '../../shared/roles/RoleIcon';
import { ROLE_WIKI_DETAILS } from './roleWikiDetails';
import type { RoleWikiBlock } from './roleWikiDetails';
import { wikiRoleHash, wikiSectionUrl, wikiSourceUrl } from './wikiLinks';
import type { WikiRoleSection } from './wikiLinks';
import { WikiText } from './WikiText';

function WikiBlocks({ blocks, currentRoleId }: { blocks: RoleWikiBlock[]; currentRoleId: string }) {
  return <>
    {blocks.map((block, index) => {
      if (block.kind === 'heading') return <h3 key={index}><WikiText text={block.text} currentRoleId={currentRoleId} /></h3>;
      if (block.kind === 'list') return <ul key={index}>
        {block.items.map((item, itemIndex) => <li key={itemIndex}><WikiText text={item} currentRoleId={currentRoleId} /></li>)}
      </ul>;
      return <p key={index}><WikiText text={block.text} currentRoleId={currentRoleId} /></p>;
    })}
  </>;
}

function focusSection(section: WikiRoleSection) {
  const heading = document.getElementById(`wiki-${section}-title`);
  heading?.scrollIntoView?.({ block: 'start', behavior: 'instant' });
  heading?.focus({ preventScroll: true });
}

export function RoleWikiPage({ role, section, onBack, onHome }: {
  role: Role; section?: WikiRoleSection | null; onBack(): void; onHome(): void;
}) {
  const detail = ROLE_WIKI_DETAILS[role.id];
  const scripts = SCRIPTS.filter(script => script.roles.includes(role.id)).map(script => script.name).join(' / ');
  const sections: { id: WikiRoleSection; label: string; title: string; description: string; blocks: RoleWikiBlock[]; anchor?: string; official?: boolean }[] = [
    { id: 'rules', label: '规则细节', title: '规则细节', description: '能力边界与特殊互动', blocks: detail?.rules ?? [], anchor: detail?.source.sections.rules },
    { id: 'play', label: '游玩建议', title: '游玩建议', description: '作为该角色参与对局', blocks: detail?.playTips ?? [], anchor: detail?.source.sections.play },
    ...(detail?.source.sections.bluff ? [{ id: 'bluff' as const, label: '伪装建议', title: `伪装成${role.name}`, description: '假跳时的信息与说法', blocks: [], anchor: detail.source.sections.bluff, official: true }] : []),
    ...(detail?.source.sections.counter ? [{ id: 'counter' as const, label: '对抗建议', title: `对抗${role.name}`, description: '识别与应对该角色', blocks: [], anchor: detail.source.sections.counter, official: true }] : []),
  ];
  const target = sections.some(item => item.id === section) ? section : null;
  useEffect(() => {
    if (!target) return;
    const frame = requestAnimationFrame(() => focusSection(target));
    return () => cancelAnimationFrame(frame);
  }, [role.id, target]);

  return <main className="account-main wiki-page wiki-role-page">
    <div className="wiki-role-nav">
      <button type="button" className="back-link" onClick={onBack}><ArrowLeft size={16} />返回钟楼百科</button>
      <button type="button" className="back-link" onClick={onHome}><Home size={16} />返回大厅</button>
    </div>
    <header className="wiki-role-hero">
      <RoleIcon role={role} size={76} />
      <div className="wiki-role-hero__body">
        <p className="wiki-role-meta">{CATEGORY_NAMES[role.category]} · {scripts}</p>
        <h1>{role.name}</h1>
        <p className="wiki-role-ability"><WikiText text={role.text} currentRoleId={role.id} /></p>
      </div>
    </header>
    <div className="wiki-role-layout">
      <nav className="wiki-role-contents" aria-label="本页目录">
        <p>本页目录</p>
        {sections.map(item => <a key={item.id} href={wikiRoleHash(role.id, item.id)} onClick={event => {
          if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey && event.button === 0 && location.hash === wikiRoleHash(role.id, item.id)) { event.preventDefault(); focusSection(item.id); }
        }}><span>{item.label}</span><small>{item.description}</small></a>)}
      </nav>
      <div className="wiki-role-reading">
        {sections.map(item => <section className="wiki-section" aria-labelledby={`wiki-${item.id}-title`} key={item.id}>
          <div className="wiki-section-heading">
            <h2 id={`wiki-${item.id}-title`} tabIndex={-1}>{item.title}</h2>
            {item.anchor && <a className="wiki-section-source" href={wikiSectionUrl(role, item.anchor)} target="_blank" rel="noopener noreferrer" aria-label={`查看${item.label}原文`}>原文<ExternalLink size={13} aria-hidden="true" /></a>}
          </div>

          {item.official && item.anchor ? <OfficialWikiAdvice key={`${role.id}:${item.anchor}`} role={role} anchor={item.anchor} /> : item.blocks.length > 0 ? <WikiBlocks blocks={item.blocks} currentRoleId={role.id} /> : <p className="muted">暂无单独整理的规则细节，请结合页首能力说明阅读。</p>}
        </section>)}
      </div>
    </div>
    <footer className="wiki-footer wiki-role-source">
      <p>规则细节与游玩建议沿用钟楼百科资料；伪装与对抗建议直接读取来源章节原文。能力文本以游戏内与官方资料为准。内容权利归原作者所有，本站与来源站点无隶属关系。</p>
      <a className="button button--secondary" href={wikiSourceUrl(role)} target="_blank" rel="noopener noreferrer">
        查看社区 Wiki 原文<ExternalLink size={16} aria-hidden="true" />
      </a>
    </footer>
  </main>;
}
