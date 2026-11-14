import { ArrowLeft, ExternalLink, Home } from 'lucide-react';
import { CATEGORY_NAMES, SCRIPTS } from '../../shared/roles/catalog';
import type { Role } from '../../shared/roles/catalog';
import { RoleIcon } from '../../shared/roles/RoleIcon';
import { ROLE_WIKI_DETAILS } from './roleWikiDetails';
import type { RoleWikiBlock } from './roleWikiDetails';
import { wikiUrl } from './wikiLinks';

function WikiBlocks({ blocks }: { blocks: RoleWikiBlock[] }) {
  return <>
    {blocks.map((block, index) => {
      if (block.kind === 'heading') return <h3 key={index}>{block.text}</h3>;
      if (block.kind === 'list') return <ul key={index}>
        {block.items.map((item, itemIndex) => <li key={itemIndex}>{item}</li>)}
      </ul>;
      return <p key={index}>{block.text}</p>;
    })}
  </>;
}

export function RoleWikiPage({ role, onBack, onHome }: { role: Role; onBack(): void; onHome(): void }) {
  const detail = ROLE_WIKI_DETAILS[role.id];
  const scripts = SCRIPTS.filter(script => script.roles.includes(role.id)).map(script => script.name).join(' / ');

  return <main className="account-main wiki-page wiki-role-page">
    <div className="wiki-role-nav">
      <button type="button" className="back-link" onClick={onBack}><ArrowLeft size={16} />返回钟楼百科</button>
      <button type="button" className="back-link" onClick={onHome}><Home size={16} />返回大厅</button>
    </div>
    <header className="wiki-role-hero">
      <RoleIcon role={role} size={76} />
      <div className="wiki-role-hero__body">
        <span className="eyebrow">{CATEGORY_NAMES[role.category]} · {scripts}</span>
        <h1>{role.name}</h1>
        <p className="wiki-role-ability">{role.text}</p>
      </div>
    </header>
    <section className="wiki-section" aria-labelledby="wiki-rules-title">
      <h2 id="wiki-rules-title">规则细节</h2>
      {detail && detail.rules.length > 0
        ? <WikiBlocks blocks={detail.rules} />
        : <p className="muted">社区百科暂未单独整理该角色的规则细节，可参考下方的提示与技巧。</p>}
    </section>
    <section className="wiki-section" aria-labelledby="wiki-tips-title">
      <h2 id="wiki-tips-title">提示与技巧</h2>
      {detail && detail.tips.length > 0
        ? <WikiBlocks blocks={detail.tips} />
        : <p className="muted">社区百科暂未单独整理该角色的游玩建议。</p>}
    </section>
    <footer className="wiki-footer wiki-role-source">
      <p>以上规则细节与提示整理自社区维护的钟楼百科，内容权利归原作者所有；本站与其无隶属关系。能力文本以游戏内与官方资料为准。</p>
      <a className="button button--secondary" href={wikiUrl(role)} target="_blank" rel="noopener noreferrer">
        在社区 Wiki 查看<ExternalLink size={16} aria-hidden="true" />
      </a>
    </footer>
  </main>;
}
