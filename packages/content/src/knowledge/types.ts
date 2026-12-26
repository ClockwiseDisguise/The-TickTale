export type Purpose = 'overview' | 'examples' | 'rules' | 'play' | 'bluff' | 'counter';
export type RoleSectionKey = Purpose;
export type RoleWikiListItem = string | { text: string; children: string[] };
export type RoleWikiBlock = { kind: 'p' | 'heading'; text: string } | { kind: 'list'; items: RoleWikiListItem[] };
export type RuleBlock =
  | { kind: 'heading'; level: 2 | 3; text: string }
  | { kind: 'p'; text: string; indent?: boolean }
  | { kind: 'list'; ordered: boolean; items: { text: string; depth: number; details?: string[] }[] };
export interface RuleArticle {
  id: 'rules' | 'details' | 'guide'; title: string; origin: 'project' | 'wiki' | 'guide'; summary: string; updated: string; tocDepth?: 2 | 3; blocks: RuleBlock[];
}
export interface Paragraph { id: string; text: string }
export interface RoleWikiSource {
  url?: string;
  revisionId?: number;
  checkedAt?: string;
  sections: Partial<Record<RoleSectionKey, string>>;
}
export interface RoleWikiDocument {
  source: RoleWikiSource;
  flavor?: string;
  sections: Partial<Record<RoleSectionKey, RoleWikiBlock[]>>;
}
export interface FullSection {
  version: string;
  section: RoleSectionKey | 'ability' | 'article';
  title: string;
  status: 'available' | 'source-link' | 'absent';
  source: { revisionId?: number; url?: string; origin: 'wiki-original' | 'wiki-reference' | 'repository' };
  paragraphs: Paragraph[];
  paragraphRefs: string[];
  blocks: RoleWikiBlock[];
  article?: RuleArticle;
}

/** Text-based IDs survive unrelated inserts and reordering. */
export function paragraphId(subject: string, section: string, text: string): string {
  let hash = 2166136261;
  for (const char of text.normalize('NFC')) hash = Math.imul(hash ^ char.codePointAt(0)!, 16777619);
  return [subject, section, (hash >>> 0).toString(16).padStart(8, '0')].join('.');
}

export function roleParagraphs(subject: string, section: string, blocks: RoleWikiBlock[]): Paragraph[] {
  const texts: string[] = [];
  for (const block of blocks) {
    if (block.kind === 'list') {
      for (const item of block.items) {
        if (typeof item === 'string') texts.push(item);
        else {
          texts.push(item.text);
          texts.push(...item.children);
        }
      }
    } else {
      texts.push(block.text);
    }
  }
  return texts.map(text => ({ id: paragraphId(subject, section, text), text }));
}
