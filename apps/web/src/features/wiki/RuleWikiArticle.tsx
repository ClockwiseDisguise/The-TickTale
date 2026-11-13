import { ExternalLink } from 'lucide-react';
import type { RuleArticle, RuleBlock } from './ruleWikiContent';
import { WIKI_ORIGIN } from './wikiLinks';

function InlineText({ text }: { text: string }) {
  return <>{text.split('**').map((part, index) => index % 2 === 1 ? <strong key={index}>{part}</strong> : part)}</>;
}

function RuleList({ block }: { block: Extract<RuleBlock, { kind: 'list' }> }) {
  const Tag = block.ordered ? 'ol' : 'ul';
  return <Tag className="wiki-article__list">
    {block.items.map((item, index) => <li key={index} style={item.depth > 0 ? { marginLeft: `${item.depth * 1.4}em` } : undefined}>
      <InlineText text={item.text} />
      {item.details?.map((detail, detailIndex) => <p key={detailIndex} className="wiki-article__detail"><InlineText text={detail} /></p>)}
    </li>)}
  </Tag>;
}

const headingId = (articleId: string, index: number) => `wiki-article-${articleId}-${index}`;

export function RuleWikiArticle({ article }: { article: RuleArticle }) {
  const headings = article.blocks.flatMap((block, index) => block.kind === 'heading'
    ? [{ id: headingId(article.id, index), level: block.level, text: block.text }]
    : []);
  const fromProject = article.origin === 'project';

  return <article className="wiki-article">
    <header className="wiki-article__header">
      <h2>{article.title}</h2>
      <p className="muted">{fromProject ? '本站线上对局流程' : '整理自社区钟楼百科'} · 更新于 {article.updated}</p>
    </header>
    <div className="wiki-article__layout">
      <div className="wiki-article__body">
        {article.blocks.map((block, index) => {
          if (block.kind === 'heading') {
            const Tag = block.level === 2 ? 'h3' : 'h4';
            return <Tag key={index} id={headingId(article.id, index)}>{block.text}</Tag>;
          }
          if (block.kind === 'list') return <RuleList key={index} block={block} />;
          return <p key={index} className={block.indent ? 'wiki-article__note' : undefined}><InlineText text={block.text} /></p>;
        })}
      </div>
      {headings.length > 0 && <nav className="wiki-toc" aria-label="本页目录">
        <span className="wiki-toc__title">本页目录</span>
        {headings.map(heading => <button key={heading.id} type="button" data-level={heading.level}
          onClick={() => document.getElementById(heading.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
          {heading.text}
        </button>)}
      </nav>}
    </div>
    <footer className="wiki-footer wiki-role-source">
      <p>{fromProject
        ? '本页按本站线上对局流程整理；角色能力与判例请继续阅读「重要细节」及各角色页。实际结算以服务端结果和说书人当场裁定为准。'
        : '规则内容整理自社区维护的钟楼百科，内容权利归原作者所有；本站与其无隶属关系。实际主持时请以说书人的现场裁定为准。'}</p>
      {!fromProject && <a className="button button--secondary" href={`${WIKI_ORIGIN}/index.php?title=${encodeURIComponent(article.title)}`} target="_blank" rel="noopener noreferrer">
        查看社区 Wiki 原文<ExternalLink size={16} aria-hidden="true" />
      </a>}
    </footer>
  </article>;
}
