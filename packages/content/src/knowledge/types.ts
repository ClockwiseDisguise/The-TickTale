export type Purpose = 'rules' | 'play' | 'bluff' | 'counter';
export type SafeTag = 'p' | 'ul' | 'ol' | 'li' | 'strong' | 'b' | 'em' | 'i' | 'a' | 'br' | 'h3' | 'h4' | 'span' | 'small' | 'code' | 'blockquote' | 'sup' | 'sub' | 'dl' | 'dt' | 'dd';
export type SourceNode = { kind: 'text'; text: string } | { kind: 'element'; tag: SafeTag; children: SourceNode[]; href?: string };
export type RoleWikiBlock = { kind: 'p' | 'heading'; text: string } | { kind: 'list'; items: string[] };
export type RuleBlock =
  | { kind: 'heading'; level: 2 | 3; text: string }
  | { kind: 'p'; text: string; indent?: boolean }
  | { kind: 'list'; ordered: boolean; items: { text: string; depth: number; details?: string[] }[] };
export interface RuleArticle {
  id: 'rules' | 'details'; title: string; origin: 'project' | 'wiki'; summary: string; updated: string; blocks: RuleBlock[];
}
export interface Paragraph { id: string; text: string }
export interface ReadingSection { heading: string; nodes: SourceNode[]; paragraphs?: Paragraph[] }
export interface RoleWikiDetail {
  readingSections?: ReadingSection[];
  rules?: RoleWikiBlock[];
  playTips?: RoleWikiBlock[];
  source: { revisionId: number; sections: Partial<Record<Purpose, string>> };
  citedSection?: { section: Purpose; sha256: string; paragraphs: { id: string; sha256: string }[] };
  overviewReferences?: { id: string; sha256: string }[];
  abilityReferences: { id: string; sha256: string }[];
  originals?: Partial<Record<Purpose, { nodes: SourceNode[]; paragraphs: Paragraph[] }>>;
}
export interface FullSection {
  version: string;
  section: Purpose | 'ability' | 'overview' | 'article';
  title: string;
  status: 'available' | 'source-link' | 'absent';
  source: { revisionId?: number; url?: string; origin: 'wiki-original' | 'wiki-reference' | 'repository' };
  paragraphs: Paragraph[];
  paragraphRefs: string[];
  blocks: RoleWikiBlock[];
  nodes?: SourceNode[];
  article?: RuleArticle;
}
/** Text-based IDs survive unrelated inserts and reordering. The importer checks collisions. */
export function paragraphId(subject: string, section: string, text: string): string {
  let hash = 2166136261;
  for (const char of text.normalize('NFC')) hash = Math.imul(hash ^ char.codePointAt(0)!, 16777619);
  return [subject, section, (hash >>> 0).toString(16).padStart(8, '0')].join('.');
}

export function roleParagraphs(subject: string, section: string, blocks: RoleWikiBlock[]): Paragraph[] {
  return blocks.flatMap(block => block.kind === 'list' ? block.items : [block.text])
    .map(text => ({ id: paragraphId(subject, section, text), text }));
}

function sourceNodeText(nodes: SourceNode[]): string {
  return nodes.map(n => n.kind === 'text' ? n.text : sourceNodeText(n.children)).join('');
}

export function extractSourceParagraphs(subject: string, section: string, nodes: SourceNode[]): Paragraph[] {
  const paragraphs: Paragraph[] = [];
  function record(list: SourceNode[]): void {
    for (const n of list) {
      if (n.kind === 'text') continue;
      if (['li', 'p', 'h3', 'h4', 'dt', 'dd', 'blockquote'].includes(n.tag)) {
        const own = n.children.filter(c => c.kind === 'text' || !['ul', 'ol', 'dl'].includes(c.tag));
        const text = sourceNodeText(own).replace(/\s+/g, ' ').trim();
        if (text) paragraphs.push({ id: paragraphId(subject, section, text), text });
        record(n.children.filter(c => !own.includes(c)));
      } else record(n.children);
    }
  }
  record(nodes);
  return paragraphs;
}
