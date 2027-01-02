import { useCopy } from '../../shared/i18n';
import { englishArticle } from './englishArticles';
import { ExternalLink } from 'lucide-react';
import type { RuleArticle, RuleBlock } from '@ticktale/content/knowledge/full';
import { WIKI_ORIGIN } from '@ticktale/content/wiki-reference';
import { WikiText } from './WikiText';

function RuleList({ block, onOpenRole }: { block: Extract<RuleBlock, { kind: 'list' }>; onOpenRole?: (roleId: string) => void }) {
  const Tag = block.ordered ? 'ol' : 'ul';
  return <Tag className="wiki-article__list">
    {block.items.map((item, index) => <li key={index} style={item.depth > 0 ? { marginLeft: `${item.depth * 1.4}em` } : undefined}>
      <WikiText text={item.text} onOpenRole={onOpenRole} />
      {item.details?.map((detail, detailIndex) => <p key={detailIndex} className="wiki-article__detail"><WikiText text={detail} onOpenRole={onOpenRole} /></p>)}
    </li>)}
  </Tag>;
}

const headingId = (articleId: string, index: number) => `wiki-article-${articleId}-${index}`;

export function RuleWikiArticle({ article: source, onOpenRole }: { article: RuleArticle; onOpenRole?: (roleId: string) => void }) {
  const { english, label, t } = useCopy();
  const article = english ? englishArticle(source) : source;
  const headings = article.blocks.flatMap((block, index) => block.kind === 'heading'
    ? [{ id: headingId(article.id, index), level: block.level, text: block.text }]
    : []);
  const tocHeadings = article.tocDepth === 2 ? headings.filter(heading => heading.level === 2) : headings;
  const fromGuide = article.origin === 'guide';
  const fromWiki = article.origin === 'wiki';

  return <article className="wiki-article">
    <header className="wiki-article__header">
      <h2>{label(article.title)}</h2>
      <p className="muted">{fromWiki ? t('整理自社区钟楼百科') : fromGuide ? t('本站玩家与说书人使用手册') : t('本站线上对局流程')}{!english && <> · {t('更新于')} {article.updated}</>}</p>
    </header>
    <div className="wiki-article__layout">
      <div className="wiki-article__body">
        {article.blocks.map((block, index) => {
          if (block.kind === 'heading') {
            const Tag = block.level === 2 ? 'h3' : 'h4';
            return <Tag key={index} id={headingId(article.id, index)}>{label(block.text)}</Tag>;
          }
          if (block.kind === 'list') return <RuleList key={index} block={block} onOpenRole={onOpenRole} />;
          return <p key={index} className={block.indent ? 'wiki-article__note' : undefined}><WikiText text={block.text} onOpenRole={onOpenRole} /></p>;
        })}
      </div>
      {tocHeadings.length > 0 && <nav className="wiki-toc" aria-label={t('本页目录')}>
        <span className="wiki-toc__title">{t('本页目录')}</span>
        {tocHeadings.map(heading => <button key={heading.id} type="button" data-level={heading.level}
          onClick={() => document.getElementById(heading.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
          {label(heading.text)}
        </button>)}
      </nav>}
    </div>
    <footer className="wiki-footer wiki-role-source">
      <p>{english ? fromGuide ? 'This guide describes The TickTale controls.' : 'See the official rules and the individual character pages for exceptions.' : label(fromWiki
        ? '规则内容整理自社区钟楼百科，版权归原作者所有，本站与其无隶属关系；实际对局以说书人现场裁定为准。'
        : fromGuide
          ? '本页介绍本站网页的使用方式，界面名称以当前网页为准；对局规则请参阅「规则概要」「重要细节」及各角色页。'
          : '本页依据本站线上对局流程整理，角色判例请参阅「重要细节」及各角色页；实际结算以对局规则与说书人当场裁定为准。')}</p>
      {english && !fromGuide && <a className="button button--secondary" href={'https://wiki.bloodontheclocktower.com/' + (fromWiki ? 'States' : 'Rules_Explanation')} target="_blank" rel="noopener noreferrer">Official rules<ExternalLink size={16} /></a>}
      {!english && fromWiki && <a className="button button--secondary" href={`${WIKI_ORIGIN}/index.php?title=${encodeURIComponent(article.title)}`} target="_blank" rel="noopener noreferrer">
        {t('查看社区 Wiki 原文')}<ExternalLink size={16} aria-hidden="true" />
      </a>}
    </footer>
  </article>;
}
