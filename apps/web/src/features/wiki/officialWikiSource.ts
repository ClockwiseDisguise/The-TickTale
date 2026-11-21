import { ROLES, type Role } from '../../shared/roles/catalog';
import { ROLE_WIKI_DETAILS } from './roleWikiDetails';
import { WIKI_ORIGIN, wikiRoleHash, wikiSourceUrl, wikiTitle, type WikiRoleSection } from './wikiLinks';

const allowedTags = ['p', 'ul', 'ol', 'li', 'strong', 'b', 'em', 'i', 'a', 'br', 'h3', 'h4', 'span', 'small', 'code', 'blockquote', 'sup', 'sub', 'dl', 'dt', 'dd'] as const;
type SafeTag = typeof allowedTags[number];
export type OfficialWikiNode = { kind: 'text'; text: string } | { kind: 'element'; tag: SafeTag; children: OfficialWikiNode[]; href?: string };
export interface OfficialWikiSection { revisionId: number; nodes: OfficialWikiNode[] }
const cache = new Map<string, { html: string; revisionId: number; expires: number }>();
const rolesByTitle = new Map(ROLES.flatMap(role => [[role.name, role], [wikiTitle(role), role]] as const));

function sourceLink(url: URL): string {
  if (url.origin !== WIKI_ORIGIN) return url.href;
  let title: string | null = null;
  if (url.pathname === '/index.php') title = url.searchParams.get('title');
  else {
    const match = /^\/(?:wiki|index\.php)\/(.+)$/.exec(url.pathname);
    if (match) {
      try { title = decodeURIComponent(match[1]!); } catch { return url.href; }
    }
  }
  const role = title ? rolesByTitle.get(title.replaceAll('_', ' ')) : undefined;
  if (!role) return url.href;
  let fragment = url.hash.slice(1);
  try {
    // MediaWiki also emits older UTF-8 fragments such as .E4.BC.AA.
    fragment = decodeURIComponent(fragment.replace(/(?:\.[\da-f]{2})+/gi, part => part.replaceAll('.', '%'))).replaceAll('_', ' ');
  } catch { return wikiRoleHash(role.id); }
  const sourceFragment = fragment.replace(role.name, wikiTitle(role));
  const section = Object.entries(ROLE_WIKI_DETAILS[role.id]?.source.sections ?? {})
    .find(([, anchor]) => anchor === sourceFragment)?.[0] as WikiRoleSection | undefined;
  return wikiRoleHash(role.id, section);
}

function safeNodes(nodes: Iterable<Node>, sourceUrl: string): OfficialWikiNode[] {
  return Array.from(nodes).flatMap((node): OfficialWikiNode[] => {
    if (node.nodeType === 3) return node.textContent ? [{ kind: 'text', text: node.textContent }] : [];
    if (node.nodeType !== 1) return [];
    const element = node as Element, tag = element.tagName.toLowerCase();
    if (['script', 'style', 'iframe', 'object', 'embed', 'img', 'svg', 'form', 'input', 'button'].includes(tag) || element.classList.contains('mw-editsection')) return [];
    const children = safeNodes(element.childNodes, sourceUrl);
    if (!(allowedTags as readonly string[]).includes(tag)) return children;
    if (tag === 'a') {
      const href = element.getAttribute('href');
      if (!href?.trim()) return children;
      try {
        const url = new URL(href, sourceUrl);
        if (!['https:', 'http:'].includes(url.protocol)) return children;
        return [{ kind: 'element', tag: 'a', href: sourceLink(url), children }];
      } catch { return children; }
    }
    return [{ kind: 'element', tag: tag as SafeTag, children }];
  });
}

/** Preserve source wording/order/list nesting; never insert remote HTML into the document. */
export function parseOfficialWikiSection(html: string, anchor: string, role?: Pick<Role, 'id' | 'name'>): OfficialWikiNode[] {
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
  const result = safeNodes(nodes, role ? wikiSourceUrl(role) : WIKI_ORIGIN);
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
  const nodes = parseOfficialWikiSection(page.html, anchor, role);
  cache.set(title, page);
  return { revisionId: page.revisionId, nodes };
}
