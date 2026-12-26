import { roleDocument, articleDocument } from './loaders.js';
import { allRoleIndexEntries, isCustomRole, publicRoleDescription } from '../role-catalogue.js';
import { wikiSectionUrl, wikiUrl } from '../wiki-reference.js';
import manifest from '../../knowledge/manifest.json' with { type: 'json' };
import { paragraphId, roleParagraphs, type FullSection, type RoleSectionKey, type RoleWikiDocument, type RoleWikiSource, type RuleArticle } from './types.js';

export { type FullSection, type Purpose, type RoleSectionKey, type RoleWikiBlock, type RoleWikiDocument, type RoleWikiListItem, type RoleWikiSource, type RuleArticle, type RuleBlock } from './types.js';
export const KNOWLEDGE_VERSION = manifest.version;
export const wikiAbilityText = (id: string) => publicRoleDescription(id)?.text ?? '';
export const wikiRoleTitle = (id: string) => publicRoleDescription(id)?.name ?? id;

export const sourceMetadata: Readonly<Record<string, RoleWikiSource>> = Object.fromEntries(
  allRoleIndexEntries.map(entry => [entry.id, entry.source]),
);

export const roleSourceUrl = (id: string) => {
  const canonical = publicRoleDescription(id)?.id ?? id;
  return isCustomRole(canonical) ? undefined : sourceMetadata[canonical]?.url;
};

const sectionLabels: Readonly<Record<RoleSectionKey | 'ability', string>> = {
  ability: '角色能力',
  overview: '角色简介',
  examples: '范例',
  rules: '规则细节',
  play: '游玩建议',
  bluff: '伪装建议',
  counter: '对抗建议',
};

export async function readRoleDocument(version: string, subject: string): Promise<RoleWikiDocument | undefined> {
  const role = publicRoleDescription(subject);
  if (version !== KNOWLEDGE_VERSION || !role) return;
  return roleDocument(role.id);
}

export async function readFull(version: string, subject: string, section: RoleSectionKey | 'ability' | 'article'): Promise<FullSection | undefined> {
  if (version !== KNOWLEDGE_VERSION) return;
  if (section === 'article') {
    if (subject !== 'rules' && subject !== 'details' && subject !== 'guide') return;
    const article: RuleArticle = await articleDocument(subject);
    const paragraphs = article.blocks
      .flatMap(block => block.kind === 'list' ? block.items.flatMap(item => [item.text, ...(item.details ?? [])]) : [block.text])
      .map(text => ({ text, id: paragraphId(subject, 'article', text) }));
    return {
      version, section, status: 'available', source: { origin: 'repository' }, title: article.title,
      paragraphs, paragraphRefs: paragraphs.map(p => p.id), blocks: [], article,
    };
  }
  const role = publicRoleDescription(subject);
  if (!role) return;
  const doc = await roleDocument(role.id);
  const custom = isCustomRole(role.id);
  const original = Object.keys(doc.source.sections).length > 0;
  if (section === 'ability') {
    const blocks = [{ kind: 'p' as const, text: role.text }];
    const paragraphs = roleParagraphs(role.id, 'ability', blocks);
    return {
      version, section, title: sectionLabels.ability, status: 'available',
      source: custom
        ? { origin: 'repository' as const }
        : { origin: original ? 'wiki-original' : 'wiki-reference', revisionId: doc.source.revisionId, url: doc.source.url ?? wikiUrl(role) },
      paragraphs, paragraphRefs: paragraphs.map(p => p.id), blocks,
    };
  }
  const blocks = doc.sections[section] ?? [];
  const anchor = doc.source.sections[section];
  const paragraphs = roleParagraphs(role.id, section, blocks);
  return {
    version,
    section,
    title: anchor ?? sectionLabels[section],
    status: blocks.length ? 'available' : 'absent',
    source: custom
      ? { origin: 'repository' as const }
      : {
        origin: original && blocks.length ? 'wiki-original' : 'wiki-reference',
        revisionId: doc.source.revisionId,
        url: anchor ? wikiSectionUrl(role, anchor, doc.source.revisionId) : (doc.source.url ?? wikiUrl(role)),
      },
    paragraphs,
    paragraphRefs: paragraphs.map(p => p.id),
    blocks,
  };
}
