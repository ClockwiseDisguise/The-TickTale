import type { Role } from '../../shared/roles/catalog';
import { WIKI_ORIGIN, wikiTitle } from './wikiLinks';

const allowedTags = ['p', 'ul', 'ol', 'li', 'strong', 'b', 'em', 'i', 'a', 'br', 'h3', 'h4', 'span', 'small', 'code', 'blockquote', 'sup', 'sub', 'dl', 'dt', 'dd'] as const;
type SafeTag = typeof allowedTags[number];
export type OfficialWikiNode = { kind: 'text'; text: string } | { kind: 'element'; tag: SafeTag; children: OfficialWikiNode[]; href?: string };
export interface OfficialWikiSection { revisionId: number; nodes: OfficialWikiNode[] }
const cache = new Map<string, { html: string; revisionId: number; expires: number }>();

function safeNodes(nodes: Iterable<Node>): OfficialWikiNode[] {
  return Array.from(nodes).flatMap((node): OfficialWikiNode[] => {
    if (node.nodeType === 3) return node.textContent ? [{ kind: 'text', text: node.textContent }] : [];
    if (node.nodeType !== 1) return [];
    const element = node as Element, tag = element.tagName.toLowerCase();
    if (['script', 'style', 'iframe', 'object', 'embed', 'img', 'svg', 'form', 'input', 'button'].includes(tag) || element.classList.contains('mw-editsection')) return [];
    const children = safeNodes(element.childNodes);
    if (!(allowedTags as readonly string[]).includes(tag)) return children;
    if (tag === 'a') {
      const href = element.getAttribute('href');
      if (!href?.trim()) return children;
      try {
        const url = new URL(href, WIKI_ORIGIN);
        if (!['https:', 'http:'].includes(url.protocol)) return children;
        return [{ kind: 'element', tag: 'a', href: url.href, children }];
      } catch { return children; }
    }
    return [{ kind: 'element', tag: tag as SafeTag, children }];
  });
}

/** Preserve source wording/order/list nesting; never insert remote HTML into the document. */
export function parseOfficialWikiSection(html: string, anchor: string): OfficialWikiNode[] {
  const document = new DOMParser().parseFromString(html, 'text/html');
  const heading = Array.from(document.querySelectorAll('h2')).find(row => row.id === anchor || row.querySelector('.mw-headline')?.id === anchor || row.textContent?.trim() === anchor);
  if (!heading) throw new Error('Source section missing');
  const start = heading.closest('.mw-heading') ?? heading;
  const nodes: Node[] = [];
  for (let row = start.nextSibling; row; row = row.nextSibling) {
    if (row.nodeType === 1) {
      const element = row as Element;
      if (/^H[12]$/.test(element.tagName) || element.classList.contains('mw-heading2')) break;
    }
    nodes.push(row);
  }
  const result = safeNodes(nodes);
  const text = (rows: OfficialWikiNode[]): string => rows.map(row => row.kind === 'text' ? row.text : text(row.children)).join('');
  if (!text(result).trim()) throw new Error('Source section empty');
  return result;
}

/** Public anonymous source only. The short cache contains no account/game data. */
export async function loadOfficialWikiSection(role: Pick<Role, 'id' | 'name'>, anchor: string, signal: AbortSignal, refresh = false): Promise<OfficialWikiSection> {
  const title = wikiTitle(role), cached = cache.get(title);
  let page = cached && !refresh && cached.expires > Date.now() ? cached : undefined;
  if (!page) {
    const url = new URL('/api.php', WIKI_ORIGIN);
    url.search = new URLSearchParams({ action: 'parse', page: title, prop: 'text|revid', format: 'json', formatversion: '2', redirects: '1', origin: '*' }).toString();
    const response = await fetch(url.href, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!response.ok) throw new Error('Source unavailable');
    const data = await response.json() as { parse?: { text?: unknown; revid?: unknown } } | null;
    const parsed = data?.parse;
    if (typeof parsed?.text !== 'string' || parsed.text.length > 1_000_000 || !Number.isSafeInteger(parsed.revid) || (parsed.revid as number) < 1) throw new Error('Invalid source response');
    page = { html: parsed.text, revisionId: parsed.revid as number, expires: Date.now() + 300_000 };
  }
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
  const nodes = parseOfficialWikiSection(page.html, anchor);
  cache.set(title, page);
  return { revisionId: page.revisionId, nodes };
}