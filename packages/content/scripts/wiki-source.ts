import { createHash } from 'node:crypto';
import { parseFragment, type DefaultTreeAdapterTypes } from 'parse5';
import { wikiUrl } from '../src/wiki-reference.js';
import { paragraphId, type Paragraph, type Purpose, type ReadingSection, type SafeTag, type SourceNode } from '../src/knowledge/types.js';

type HtmlNode = DefaultTreeAdapterTypes.Node;
type Element = DefaultTreeAdapterTypes.Element;
const isElement = (node: HtmlNode): node is Element => 'tagName' in node;
const attr = (el: Element, name: string) => el.attrs.find(a => a.name === name)?.value;
const children = (node: HtmlNode): HtmlNode[] => 'childNodes' in node ? node.childNodes : [];
const skip = new Set(['script', 'style', 'template', 'iframe', 'object', 'embed', 'img', 'svg', 'form', 'input', 'button', 'nav']);
const safeTags = new Set<SafeTag>(['p','ul','ol','li','strong','b','em','i','a','br','h3','h4','span','small','code','blockquote','sup','sub','dl','dt','dd']);
const isEdit = (el: Element) => attr(el, 'class')?.split(/\s+/).includes('mw-editsection');
export const hash = (value: string) => createHash('sha256').update(value).digest('hex');

function safeNodes(nodes: HtmlNode[], base: string): SourceNode[] {
  return nodes.flatMap((node): SourceNode[] => {
    if ('value' in node) return [{ kind: 'text', text: node.value }];
    if (!isElement(node) || skip.has(node.tagName) || isEdit(node) || attr(node,'id') === 'toc') return [];
    const inner = safeNodes(children(node), base), tag = node.tagName as SafeTag;
    if (!safeTags.has(tag)) return inner;
    if (tag !== 'a') return [{ kind: 'element', tag, children: inner }];
    const href = attr(node, 'href');
    if (!href) return inner;
    try {
      const url = new URL(href, base);
      return ['http:', 'https:'].includes(url.protocol) ? [{ kind: 'element', tag, href: url.href, children: inner }] : inner;
    } catch { return inner; }
  });
}

function* walk(node: HtmlNode): Generator<HtmlNode> {
  yield node;
  for (const child of children(node)) yield* walk(child);
}
export const sourceText = (nodes: SourceNode[]): string => nodes.map(n => n.kind === 'text' ? n.text : sourceText(n.children)).join('');

export function extractSection(html: string, role: {id: string; name: string}, purpose: Purpose | 'ability' | 'overview', anchor: string) {
  const parsed = parseFragment(html);
  const heading = [...walk(parsed)].find(n => isElement(n) && n.tagName === 'h2' && (
    [...walk(n)].some(h => isElement(h) && attr(h, 'id') === anchor) ||
    sourceText(safeNodes(children(n), wikiUrl(role))).trim() === anchor));
  if (!heading || !isElement(heading)) throw new Error('Missing source heading: ' + role.id + '/' + anchor);
  const section = readHeading(heading, role, purpose, anchor);
  if (!section.paragraphs.length) throw new Error('Empty source section: ' + role.id + '/' + anchor);
  return { nodes: section.nodes, paragraphs: section.paragraphs };
}

/** Keep the article's source order, including headings outside the role advice tabs. */
export function extractArticle(html: string, role: {id: string; name: string}, anchors: Partial<Record<Purpose, string>>): (ReadingSection & { paragraphs: Paragraph[] })[] {
  const names = new Map<string, string>(Object.entries(anchors).map(([purpose, label]) => [label, purpose]));
  names.set('角色能力', 'ability');
  names.set('角色简介', 'overview');
  const sections: (ReadingSection & { paragraphs: Paragraph[] })[] = [];
  for (const node of walk(parseFragment(html))) {
    if (!isElement(node) || node.tagName !== 'h2') continue;
    const heading = sourceText(safeNodes(children(node), wikiUrl(role))).trim();
    if (!heading || heading === '目录') continue;
    sections.push(readHeading(node, role, names.get(heading) ?? heading, heading));
  }
  return sections;
}

function readHeading(heading: Element, role: {id: string; name: string}, purpose: string, anchor: string): ReadingSection & { paragraphs: Paragraph[] } {
  const parent = heading.parentNode;
  const start = parent && isElement(parent) && attr(parent, 'class')?.split(/\s+/).includes('mw-heading') ? parent : heading;
  const siblings = start.parentNode ? children(start.parentNode) : [];
  const following: HtmlNode[] = [];
  for (const row of siblings.slice(siblings.indexOf(start) + 1)) {
    if (isElement(row) && (/^h[12]$/.test(row.tagName) || attr(row, 'class')?.split(/\s+/).some(c => /^mw-heading[12]$/.test(c)))) break;
    following.push(row);
  }
  const nodes = safeNodes(following, wikiUrl(role));
  function normalizedText(node: HtmlNode): string {
    if ('value' in node) return node.value;
    if (isElement(node) && (skip.has(node.tagName) || isEdit(node) || attr(node, 'id') === 'toc')) return '';
    return children(node).map(normalizedText).join('');
  }
  if (sourceText(nodes) !== following.map(normalizedText).join('')) throw Error('Normalized section text differs: ' + role.id + '/' + anchor);
  const paragraphs: {id: string; text: string}[] = [];
  function record(list: SourceNode[]): void {
    for (const n of list) {
      if (n.kind === 'text') continue;
      if (['li','p','h3','h4','dt','dd','blockquote'].includes(n.tag)) {
        const own = n.children.filter(c => c.kind === 'text' || !['ul','ol','dl'].includes(c.tag));
        const text = sourceText(own).replace(/\s+/g, ' ').trim();
        if (text) paragraphs.push({ id: paragraphId(role.id, purpose, text), text });
        record(n.children.filter(c => !own.includes(c)));
      } else record(n.children);
    }
  }
  record(nodes);
  return { heading: anchor, nodes, paragraphs };
}
