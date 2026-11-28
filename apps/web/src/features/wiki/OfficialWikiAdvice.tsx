import { useEffect, useState } from 'react';
import { LoadingDots } from '../../shared/ui/LoadingDots';
import { KNOWLEDGE_VERSION, readFull, readRoleArticle, sourceMetadata, type FullSection, type Purpose, type ReadingSection, type SourceNode } from '@ticktale/content/knowledge/full';
import { ROLES, type Role } from '../../shared/roles/catalog';
import { wikiTitle, WIKI_ORIGIN } from '@ticktale/content/wiki-reference';
import { wikiRoleHash } from './wikiLinks';
import { WikiText } from './WikiText';

function readingLink(href: string): string {
  const url = new URL(href);
  if (url.origin !== WIKI_ORIGIN) return url.href;
  const path = /^\/(?:wiki|index\.php)\/(.+)$/.exec(url.pathname);
  let title = url.searchParams.get('title');
  try { title ??= path?.[1] ? decodeURIComponent(path[1]) : null; } catch { return url.href; }
  const role = ROLES.find(r => r.name === title || wikiTitle(r) === title);
  if (!role) return url.href;
  let fragment: string;
  try { fragment = decodeURIComponent(url.hash.slice(1).replace(/(?:\.[\da-f]{2})+/gi, x => x.replaceAll('.', '%'))).replaceAll('_',' ').replace(role.name,wikiTitle(role)); }
  catch { return wikiRoleHash(role.id); }
  const section = Object.entries(sourceMetadata[role.id]?.sections ?? {}).find(([,name]) => name === fragment)?.[0] as Purpose | undefined;
  return wikiRoleHash(role.id, section);
}

function SourceNodes({ nodes }: { nodes: SourceNode[] }) {
  return <>{nodes.map((node, index) => {
    if (node.kind === 'text') return node.text;
    if (node.tag === 'a' && node.href) {
      const href = readingLink(node.href);
      return <a key={index} href={href} target={href.startsWith('#wiki/') ? undefined : '_blank'} rel={href.startsWith('#wiki/') ? undefined : 'noopener noreferrer'}><SourceNodes nodes={node.children} /></a>;
    }
    if (node.tag === 'br') return <br key={index} />;
    const Tag = node.tag;
    return <Tag key={index}><SourceNodes nodes={node.children} /></Tag>;
  })}</>;
}

export function OfficialWikiAdvice({ role, section }: { role: Role; section: Purpose }) {
  const [data, setData] = useState<FullSection | null | undefined>();
  useEffect(() => {
    let active = true;
    void readFull(KNOWLEDGE_VERSION, role.id, section).then(value => {
      if (active) setData(value ?? null);
    }, () => { if (active) setData(null); });
    return () => { active = false; };
  }, [role.id, section]);
  if (data === undefined) return <LoadingDots label="正在读取本地章节…" className="loading-state--compact" />;
  if (!data || data.status === 'source-link') return <p className="muted">此版本未收录本节全文，可通过本节的“原文”链接阅读。</p>;
  if (data.status === 'absent') return <p className="muted">暂无单独整理的规则细节，请结合页首能力说明阅读。</p>;
  return <div className="wiki-official-advice" data-source-revision={data.source.revisionId}>
    {data.nodes ? <SourceNodes nodes={data.nodes} /> : data.blocks.map((block,index) => {
      if (block.kind === 'list') return <ul key={index}>{block.items.map((text,i) => <li key={i}><WikiText text={text} currentRoleId={role.id} /></li>)}</ul>;
      const Tag = block.kind === 'heading' ? 'h3' : 'p';
      return <Tag key={index}><WikiText text={block.text} currentRoleId={role.id} /></Tag>;
    })}
  </div>;
}

export function FullRoleArticle({ role }: { role: Role }) {
  const [sections, setSections] = useState<ReadingSection[]>();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let active = true;
    void readRoleArticle(KNOWLEDGE_VERSION, role.id).then(result => {
      if (active) setSections(result);
    }, () => { if (active) setSections(undefined); });
    return () => { active = false; };
  }, [role.id]);
  if (!sections?.length) return null;
  return <details className="wiki-section" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>完整角色原文</summary>
    {open && sections.map((section, i) => <section className="wiki-official-advice" key={i}>
      <h3>{section.heading}</h3><SourceNodes nodes={section.nodes} />
    </section>)}
  </details>;
}
