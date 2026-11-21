import { roleDocument, articleDocument } from './full/loaders.js';
import { publicRoleDescription } from '../public-role-descriptions.js';
import { wikiSectionUrl, wikiUrl } from '../wiki-reference.js';
import manifest from './manifest.json' with { type: 'json' };
import { paragraphId, roleParagraphs, type FullSection, type Purpose, type RoleWikiDetail, type RuleArticle } from './types.js';

export { type FullSection, type Purpose, type ReadingSection, type RoleWikiDetail, type RoleWikiBlock, type RuleArticle, type RuleBlock, type SourceNode } from './types.js';
export const KNOWLEDGE_VERSION = manifest.version;
export const sourceMetadata: Readonly<Record<string, RoleWikiDetail['source']>> = manifest.roles;

export async function readRoleArticle(version: string, subject: string) {
  const role = publicRoleDescription(subject);
  if (version !== KNOWLEDGE_VERSION || !role) return;
  return (await roleDocument(role.id)).readingSections;
}

export async function readFull(version: string, subject: string, section: Purpose | 'ability' | 'overview' | 'article'): Promise<FullSection | undefined> {
  if (version !== KNOWLEDGE_VERSION) return;
  if (section === 'article') {
    if (subject !== 'rules' && subject !== 'details') return;
    const article: RuleArticle = await articleDocument(subject);
    const paragraphs = article.blocks.flatMap(block => block.kind === 'list' ? block.items.flatMap(item => [item.text, ...(item.details ?? [])]) : [block.text])
      .map(text => ({ text, id: paragraphId(subject, 'article', text) }));
    return { version, section, status: 'available', source: { origin: 'repository' }, title: article.title, paragraphs,
      paragraphRefs: paragraphs.map(p => p.id), blocks: [], article };
  }
  const role = publicRoleDescription(subject);
  if (!role) return;
  const detail: RoleWikiDetail = await roleDocument(role.id);
  const title = section === 'overview' ? '角色简介' : section === 'ability' ? '角色能力' : detail.source.sections[section];
  const saved = detail.readingSections?.find(row => row.heading === title);
  const blocks = section === 'ability' ? [{ kind: 'p' as const, text: role.text }]
    : section === 'rules' ? detail.rules : section === 'play' ? detail.playTips : [];
  const local = roleParagraphs(role.id, section, blocks);
  if (saved) return {
    version, section, title: saved.heading, status: 'available', nodes: saved.nodes, blocks: [],
    paragraphs: saved.paragraphs, paragraphRefs: [...new Set([...local, ...saved.paragraphs].map(p => p.id))],
    source: { origin: 'wiki-original', revisionId: detail.source.revisionId, url: wikiSectionUrl(role, saved.heading, detail.source.revisionId) },
  };
  if (section === 'overview') {
    const refs = detail.overviewReferences ?? [];
    return { version, section, title: '角色简介', status: 'source-link', blocks: [], paragraphs: [],
      source: { origin: 'wiki-reference', revisionId: detail.source.revisionId, url: wikiSectionUrl(role, '角色简介', detail.source.revisionId) },
      paragraphRefs: refs.map(p => p.id) };
  }
  const anchor = section === 'ability' ? '角色能力' : detail.source.sections[section];
  const original = section === 'ability' ? undefined : detail.originals?.[section];
  const paragraphs = original?.paragraphs ?? local;
  return {
    version, section, title: anchor ?? role.name,
    status: original || blocks.length ? 'available' : anchor ? 'source-link' : 'absent',
    source: { revisionId: detail.source.revisionId, url: anchor ? wikiSectionUrl(role, anchor, detail.source.revisionId) : wikiUrl(role),
      origin: original ? 'wiki-original' : anchor && !blocks.length ? 'wiki-reference' : 'repository' },
    paragraphs, paragraphRefs: [...new Set([...local, ...paragraphs, ...(section === 'ability' ? detail.abilityReferences : []),
      ...(detail.citedSection?.section === section ? detail.citedSection.paragraphs : [])].map(p => p.id))],
    blocks, ...(original ? { nodes: original.nodes } : {}),
  };
}
