import { publicRoleDescription } from '@ticktale/characters/reference';
import { ROLE_WIKI_DETAILS, WIKI_ORIGIN, wikiSectionUrl, wikiTitle } from '@ticktale/characters/wiki-reference';
import type { AbortSignalLike } from '@ticktale/llm/client';
import { parseFragment, type DefaultTreeAdapterTypes } from 'parse5';

export type RoleAdviceKind = 'play' | 'bluff';

export interface WikiAdviceQuery {
  readonly roleId: string;
  readonly kind: RoleAdviceKind;
}

export interface WikiRoleAdvice {
  readonly roleId: string;
  readonly kind: RoleAdviceKind;
  readonly paragraphs: readonly string[];
  readonly source?: { readonly url: string; readonly revisionId: number };
}

interface Options {
  fetch?: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
  ttlMs?: number;
}

interface Call {
  signal: AbortSignalLike;
  deadlineAt: number;
}

interface AdviceContent {
  paragraphs: readonly string[];
  source: NonNullable<WikiRoleAdvice['source']>;
}

interface RolePage {
  id: string;
  title: string;
  anchor: string;
  url: string;
}

interface SourceRequest extends RolePage {
  listeners: Set<(result: AdviceContent | null) => void>;
  controller?: AbortController;
}

const MAX_WAIT_MS = 1_200;
const SUCCESS_TTL_MS = 30 * 60_000;
const FAILURE_TTL_MS = 30_000;
const MAX_SOURCE_BYTES = 128 * 1024;
const MAX_QUERIES = 4;
const MAX_ACTIVE_REQUESTS = 2;

type HtmlNode = DefaultTreeAdapterTypes.Node;
type HtmlElement = DefaultTreeAdapterTypes.Element;

const element = (node: HtmlNode): node is HtmlElement => 'tagName' in node;
const attribute = (node: HtmlElement, name: string) => node.attrs.find(attr => attr.name === name)?.value;
const hasClass = (node: HtmlElement, name: string) => attribute(node, 'class')?.split(/\s+/).includes(name);
const ignoreTags = new Set(['script', 'style', 'template', 'noscript', 'iframe', 'object', 'embed', 'svg', 'math', 'nav', 'form', 'input', 'button']);

function* descendants(root: HtmlNode, skipChildren?: (node: HtmlElement) => boolean): Generator<HtmlNode> {
  const nodes = 'childNodes' in root ? [...root.childNodes].reverse() : [];
  while (nodes.length) {
    const node = nodes.pop()!;
    if (element(node) && (ignoreTags.has(node.tagName) || hasClass(node, 'mw-editsection') || attribute(node, 'id') === 'toc')) continue;
    yield node;
    if ('childNodes' in node && (!element(node) || !skipChildren?.(node))) {
      for (let i = node.childNodes.length - 1; i >= 0; i--) nodes.push(node.childNodes[i]!);
    }
  }
}

function plainText(node: HtmlElement, sectionNodes?: ReadonlySet<HtmlNode>): string {
  const parts: string[] = [];
  for (const child of descendants(node, el => node.tagName === 'li' && ['ul', 'ol'].includes(el.tagName))) {
    if (sectionNodes && !sectionNodes.has(child)) break;
    if ('value' in child) parts.push(child.value);
    if (element(child) && (child.tagName === 'br' || child.tagName === 'p')) parts.push(' ');
  }
  return parts.join('').replace(/\s+/g, ' ').trim();
}

function matchesHeading(node: HtmlElement, anchor: string): boolean {
  if (attribute(node, 'id') === anchor) return true;
  const headline = [...descendants(node)].find(child => element(child) && hasClass(child, 'mw-headline'));
  return (headline && element(headline) && attribute(headline, 'id') === anchor) || plainText(node) === anchor;
}

function insideListItem(node: HtmlElement): boolean {
  for (let parent = node.parentNode; parent && element(parent); parent = parent.parentNode) {
    if (parent.tagName === 'li') return true;
  }
  return false;
}

function bluffParagraphs(html: string, anchor: string): string[] {
  const fragment = parseFragment(html);
  const content = [...descendants(fragment)].find(node => element(node) && hasClass(node, 'mw-parser-output')) ?? fragment;
  const sectionNodes = new Set<HtmlNode>();
  const blocks: HtmlElement[] = [];
  let inSection = false;
  for (const node of descendants(content, el => el.tagName === 'h1' || el.tagName === 'h2')) {
    if (element(node) && (node.tagName === 'h1' || node.tagName === 'h2')) {
      if (inSection) break;
      inSection = node.tagName === 'h2' && matchesHeading(node, anchor);
      continue;
    }
    if (!inSection) continue;
    sectionNodes.add(node);
    if (element(node) && (node.tagName === 'li' || (node.tagName === 'p' && !insideListItem(node)))) {
      blocks.push(node);
    }
  }
  // A list item can contain the next H2, including inside a nested list.
  return blocks.map(node => plainText(node, sectionNodes)).filter(Boolean);
}

async function readWikiJson(response: Response, signal: AbortSignal): Promise<unknown> {
  if (!response.ok || Number(response.headers.get('content-length')) > MAX_SOURCE_BYTES || signal.aborted) {
    void response.body?.cancel().catch(() => {});
    return null;
  }
  const reader = response.body?.getReader();
  if (!reader) return null;

  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let json = '';
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (signal.aborted) return null;
      if (done) return JSON.parse(json + decoder.decode());
      bytes += value.byteLength;
      if (bytes > MAX_SOURCE_BYTES) return null;
      json += decoder.decode(value, { stream: true });
    }
    return null;
  } finally {
    signal.removeEventListener('abort', cancel);
    cancel();
    reader.releaseLock();
  }
}

async function fetchBluff(fetchPage: typeof fetch, page: RolePage, signal: AbortSignal): Promise<AdviceContent | null> {
  const url = new URL('/api.php', WIKI_ORIGIN);
  url.search = new URLSearchParams({
    action: 'parse', page: page.title, prop: 'text|revid', format: 'json', formatversion: '2', redirects: '1',
  }).toString();
  const response = await fetchPage(url.href, { signal, credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error' });
  const data = await readWikiJson(response, signal) as { parse?: { text?: unknown; revid?: unknown } } | null;
  const text = data?.parse?.text;
  const revisionId = data?.parse?.revid;
  if (signal.aborted || typeof text !== 'string' || typeof revisionId !== 'number' || !Number.isSafeInteger(revisionId) || revisionId < 1) return null;

  const paragraphs = bluffParagraphs(text, page.anchor);
  return paragraphs.length ? { paragraphs, source: { url: page.url, revisionId } } : null;
}

export function createPlayerWikiKnowledge(options: Options = {}): {
  load(queries: readonly WikiAdviceQuery[], call: Call): Promise<readonly WikiRoleAdvice[]>;
  dispose(): void;
} {
  const fetchPage = options.fetch ?? globalThis.fetch;
  const now = options.now ?? Date.now;
  const timeoutMs = Math.min(options.timeoutMs ?? MAX_WAIT_MS, MAX_WAIT_MS);
  const ttlMs = options.ttlMs ?? SUCCESS_TTL_MS;
  // Both maps are keyed exclusively by canonical public catalogue IDs.
  const cache = new Map<string, { content: AdviceContent | null; expiresAt: number }>();
  const pending = new Map<string, SourceRequest>();
  let active = 0;
  let disposed = false;

  function drain(): void {
    if (disposed) return;
    for (const request of pending.values()) {
      if (active >= MAX_ACTIVE_REQUESTS) break;
      if (request.controller) continue;
      const controller = new AbortController();
      request.controller = controller;
      active++;
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const abort = () => {
        clearTimeout(timer);
        answer(null);
      };
      controller.signal.addEventListener('abort', abort, { once: true });
      void fetchBluff(fetchPage, request, controller.signal).then(finish, () => finish(null));

      function finish(content: AdviceContent | null): void {
        if (pending.get(request.id) !== request) return;
        clearTimeout(timer);
        controller.signal.removeEventListener('abort', abort);
        pending.delete(request.id);
        // A fetch can take additional time to settle after receiving its abort signal.
        active--;
        if (!controller.signal.aborted) answer(content);
        drain();
      }

      function answer(content: AdviceContent | null): void {
        if (!disposed) cache.set(request.id, { content, expiresAt: now() + (content ? ttlMs : FAILURE_TTL_MS) });
        for (const listener of request.listeners) listener(content);
        request.listeners.clear();
      }
    }
  }

  async function load(queries: readonly WikiAdviceQuery[], { signal, deadlineAt }: Call): Promise<readonly WikiRoleAdvice[]> {
    if (disposed || signal.aborted) return [];
    const startedAt = now();
    const results: (WikiRoleAdvice | undefined)[] = [];
    const remote: { query: WikiAdviceQuery; index: number; page: RolePage }[] = [];
    const seen = new Set<string>();

    for (const query of queries) {
      if (seen.size === MAX_QUERIES) break;
      if (typeof query?.roleId !== 'string' || (query.kind !== 'play' && query.kind !== 'bluff')) continue;
      const role = publicRoleDescription(query.roleId);
      if (!role) continue;
      const detail = ROLE_WIKI_DETAILS[role.id];
      const anchor = detail?.source.sections[query.kind];
      if (!detail || !anchor) continue;
      const key = `${role.id}:${query.kind}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const index = results.length;
      results.push(undefined);
      const url = wikiSectionUrl(role, anchor);
      const row = { roleId: query.roleId, kind: query.kind };

      if (query.kind === 'play') {
        const paragraphs = detail.playTips.flatMap(block => block.kind === 'p' ? [block.text] : block.kind === 'list' ? block.items : []);
        if (paragraphs.length) results[index] = { ...row, paragraphs, source: { url, revisionId: detail.source.revisionId } };
        continue;
      }

      const cached = cache.get(role.id);
      if (cached && cached.expiresAt > startedAt) {
        if (cached.content) results[index] = { ...row, ...cached.content };
        continue;
      }
      if (pending.get(role.id)?.controller?.signal.aborted) continue;
      remote.push({ query: row, index, page: { id: role.id, title: wikiTitle(role), anchor, url } });
    }

    const waitMs = Math.min(startedAt + timeoutMs, deadlineAt) - now();
    if (remote.length && waitMs > 0) await new Promise<void>(resolve => {
      let remaining = remote.length;
      const unsubscribe: (() => void)[] = [];
      const timer = setTimeout(finish, waitMs);
      signal.addEventListener?.('abort', finish, { once: true });

      function finish(): void {
        clearTimeout(timer);
        signal.removeEventListener?.('abort', finish);
        for (const remove of unsubscribe) remove();
        resolve();
      }

      for (const { query, index, page } of remote) {
        const request: SourceRequest = pending.get(page.id) ?? { ...page, listeners: new Set() };
        pending.set(page.id, request);
        const receive = (content: AdviceContent | null) => {
          if (content) results[index] = { ...query, ...content };
          if (--remaining === 0) finish();
        };
        request.listeners.add(receive);
        unsubscribe.push(() => {
          request.listeners.delete(receive);
          if (!request.controller && request.listeners.size === 0) pending.delete(page.id);
        });
      }
      if (signal.aborted) finish();
      else drain();
    });

    return disposed || signal.aborted ? [] : results.filter(row => row !== undefined);
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    for (const request of pending.values()) {
      if (request.controller) request.controller.abort();
      else for (const listener of request.listeners) listener(null);
    }
    pending.clear();
    cache.clear();
  }

  return { load, dispose };
}
