import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFragment, type DefaultTreeAdapterTypes } from 'parse5';
import type { RoleSectionKey, RoleWikiBlock, RoleWikiDocument, RoleWikiListItem } from '../src/knowledge/types.js';
import type { RoleIndexEntry } from '../src/role-catalogue.js';
import { WIKI_ORIGIN, WIKI_TITLE_ALIASES } from '../src/wiki-reference.js';

type HtmlNode = DefaultTreeAdapterTypes.Node;
type Element = DefaultTreeAdapterTypes.Element;

const isElement = (node: HtmlNode): node is Element => 'tagName' in node;
const attr = (el: Element, name: string) => el.attrs.find(a => a.name === name)?.value;
const children = (node: HtmlNode): HtmlNode[] => ('childNodes' in node ? node.childNodes : []);
const skipTags = new Set(['script', 'style', 'template', 'iframe', 'object', 'embed', 'img', 'svg', 'form', 'input', 'button', 'nav', 'table']);
const isEdit = (el: Element) => attr(el, 'class')?.split(/\s+/).includes('mw-editsection');

function textOf(node: HtmlNode): string {
  if ('value' in node) return node.value;
  if (!isElement(node) || skipTags.has(node.tagName) || isEdit(node) || attr(node, 'id') === 'toc') return '';
  if (node.tagName === 'br') return '\n';
  return children(node).map(textOf).join('');
}

const clean = (value: string) => value.replace(/\u00a0/g, ' ').replace(/[ \t\r\n]+/g, ' ').trim();

function mergeAdjacentLists(blocks: RoleWikiBlock[]): RoleWikiBlock[] {
  const merged: RoleWikiBlock[] = [];
  for (const block of blocks) {
    const prev = merged[merged.length - 1];
    if (block.kind === 'list' && prev?.kind === 'list') prev.items.push(...block.items);
    else if (block.kind === 'list') merged.push({ kind: 'list', items: [...block.items] });
    else merged.push(block);
  }
  return merged;
}

function collectBlocks(nodes: HtmlNode[]): RoleWikiBlock[] {
  const blocks: RoleWikiBlock[] = [];
  let inlineBuf = '';
  const flushInline = () => {
    const t = clean(inlineBuf);
    if (t) blocks.push({ kind: 'p', text: t });
    inlineBuf = '';
  };

  for (const node of nodes) {
    if ('value' in node) {
      inlineBuf += node.value;
      continue;
    }
    if (!isElement(node) || skipTags.has(node.tagName) || isEdit(node) || attr(node, 'id') === 'toc') continue;
    if (node.tagName === 'br') {
      flushInline();
      continue;
    }
    if (['a', 'strong', 'b', 'em', 'i', 'span', 'small', 'code', 'sup', 'sub'].includes(node.tagName)) {
      inlineBuf += textOf(node);
      continue;
    }
    flushInline();
    if (node.tagName === 'p' || node.tagName === 'blockquote') {
      const text = clean(textOf(node));
      if (text) blocks.push({ kind: 'p', text });
    } else if (node.tagName === 'h3' || node.tagName === 'h4') {
      const text = clean(textOf(node));
      if (text) blocks.push({ kind: 'heading', text });
    } else if (node.tagName === 'ul' || node.tagName === 'ol') {
      const items: RoleWikiListItem[] = [];
      for (const li of children(node)) {
        if (!isElement(li) || li.tagName !== 'li') continue;
        const own = children(li).filter(c => !isElement(c) || !['ul', 'ol', 'dl'].includes(c.tagName));
        const nested = children(li).filter((c): c is Element => isElement(c) && ['ul', 'ol', 'dl'].includes(c.tagName));
        const text = clean(own.map(textOf).join(''));
        const subItems: string[] = [];
        for (const sub of nested) {
          for (const subLi of children(sub)) {
            if (!isElement(subLi)) continue;
            const st = clean(textOf(subLi));
            if (st) subItems.push(st);
          }
        }
        if (text && subItems.length) items.push({ text, children: subItems });
        else if (text) items.push(text);
        else if (subItems.length) items.push(...subItems);
      }
      if (items.length) blocks.push({ kind: 'list', items });
    } else if (node.tagName === 'dl') {
      const items: RoleWikiListItem[] = [];
      for (const child of children(node)) {
        if (!isElement(child) || (child.tagName !== 'dt' && child.tagName !== 'dd')) continue;
        const text = clean(textOf(child));
        if (text) items.push(text);
      }
      if (items.length) blocks.push({ kind: 'list', items });
    } else {
      blocks.push(...collectBlocks(children(node)));
    }
  }
  flushInline();
  return mergeAdjacentLists(blocks);
}

function* walk(node: HtmlNode): Generator<HtmlNode> {
  yield node;
  for (const child of children(node)) yield* walk(child);
}

function parsePage(html: string, isEvil: boolean) {
  const fragment = parseFragment(html);
  const byHeading = new Map<string, RoleWikiBlock[]>();
  for (const node of walk(fragment)) {
    if (!isElement(node) || node.tagName !== 'h2') continue;
    const heading = clean(textOf(node));
    if (!heading || heading === '目录') continue;
    const parent = node.parentNode;
    const start = parent && isElement(parent) && attr(parent, 'class')?.split(/\s+/).includes('mw-heading') ? parent : node;
    const siblings = start.parentNode ? children(start.parentNode) : [];
    const following: HtmlNode[] = [];
    for (const row of siblings.slice(siblings.indexOf(start) + 1)) {
      if (isElement(row) && (/^h[12]$/.test(row.tagName) || attr(row, 'class')?.split(/\s+/).some(c => /^mw-heading[12]$/.test(c)))) break;
      following.push(row);
    }
    const blocks = collectBlocks(following);
    if (blocks.length) byHeading.set(heading, blocks);
  }

  const flavorBlocks = byHeading.get('背景故事') ?? [];
  const flavor = flavorBlocks
    .map(b => (b.kind === 'list' ? b.items.map(i => (typeof i === 'string' ? i : i.text)).join('\n') : b.text))
    .join('\n')
    .trim() || undefined;

  const findHeading = (match: (h: string) => boolean) => [...byHeading.keys()].find(match);
  const overviewAnchor = findHeading(h => h === '角色简介' || h === '简介') ?? '角色简介';
  const examplesAnchor = findHeading(h => h === '范例' || h === '举例') ?? '范例';
  const rulesAnchor = findHeading(h => h === '规则细节') ?? findHeading(h => h === '运作方式') ?? '运作方式';
  const playAnchor = findHeading(h => h === '提示与技巧' || h === '游玩建议') ?? '提示与技巧';
  const bluffAnchor = !isEvil ? findHeading(h => h.startsWith('伪装成')) : undefined;
  const counterAnchor = isEvil ? findHeading(h => h.startsWith('对抗')) : undefined;

  const sectionsMeta: Partial<Record<RoleSectionKey, string>> = {
    overview: overviewAnchor,
    examples: examplesAnchor,
    rules: rulesAnchor,
    play: playAnchor,
    ...(bluffAnchor ? { bluff: bluffAnchor } : {}),
    ...(counterAnchor ? { counter: counterAnchor } : {}),
  };

  const sections: Partial<Record<RoleSectionKey, RoleWikiBlock[]>> = {
    overview: byHeading.get(overviewAnchor) ?? [],
    examples: byHeading.get(examplesAnchor) ?? [],
    rules: byHeading.get(rulesAnchor) ?? [],
    play: byHeading.get(playAnchor) ?? [],
    ...(bluffAnchor ? { bluff: byHeading.get(bluffAnchor) ?? [] } : {}),
    ...(counterAnchor ? { counter: byHeading.get(counterAnchor) ?? [] } : {}),
  };

  return { flavor, sectionsMeta, sections };
}

interface ParseResponse {
  parse?: { title: string; revid: number; text: string };
  error?: { code: string; info: string };
}

async function fetchRolePage(title: string): Promise<{ title: string; revid: number; text: string } | null> {
  const url = `${WIKI_ORIGIN}/api.php?action=parse&page=${encodeURIComponent(title)}&prop=text|revid&format=json&formatversion=2&redirects=1`;
  const response = await fetch(url, { headers: { 'User-Agent': 'The-TickTale-WikiSync/2.0' } });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${title}`);
  const data = (await response.json()) as ParseResponse;
  if (data.error || !data.parse?.text) return null;
  return data.parse;
}

const root = fileURLToPath(new URL('../', import.meta.url));
const indexPath = resolve(root, 'knowledge/roles-index.json');
const rolesDir = resolve(root, 'knowledge/roles');
const rolesIndex = JSON.parse(await readFile(indexPath, 'utf8')) as RoleIndexEntry[];

const onlyExperimental = process.argv.includes('--experimental');
const filterIds = new Set(process.argv.slice(2).filter(arg => !arg.startsWith('--')).map(s => s.toLowerCase()));
const today = new Date().toISOString().slice(0, 10);

let updated = 0;
const missingPages: string[] = [];

for (const [index, entry] of rolesIndex.entries()) {
  // 华灯与自创角色只随仓库发布摘要与固定修订链接，不从官网同步原文。
  if (entry.edition === 'huadeng-1' || entry.edition === 'huadeng-2' || entry.edition === 'custom') continue;
  if (onlyExperimental && entry.edition !== 'experimental') continue;
  if (filterIds.size && !filterIds.has(entry.id.toLowerCase())) continue;

  const isEvil = entry.category === 'minion' || entry.category === 'demon';
  const queryTitle = WIKI_TITLE_ALIASES[entry.id] ?? entry.name;
  const page = await fetchRolePage(queryTitle);
  if (!page) {
    missingPages.push(`${entry.id}(${queryTitle})`);
    continue;
  }

  const parsed = parsePage(page.text, isEvil);
  const sectionsMeta: Partial<Record<RoleSectionKey, string>> = {
    ...parsed.sectionsMeta,
    ...(!isEvil && !parsed.sectionsMeta.bluff ? { bluff: `伪装成${page.title}` } : {}),
    ...(isEvil && !parsed.sectionsMeta.counter ? { counter: `对抗${page.title}` } : {}),
  };
  const nextSource: RoleWikiDocument['source'] = {
    url: `${WIKI_ORIGIN}/index.php?title=${encodeURIComponent(page.title)}&oldid=${page.revid}`,
    revisionId: page.revid,
    checkedAt: today,
    sections: sectionsMeta,
  };
  const doc: RoleWikiDocument = {
    source: nextSource,
    ...(parsed.flavor ? { flavor: parsed.flavor } : {}),
    sections: {
      overview: parsed.sections.overview ?? [],
      examples: parsed.sections.examples ?? [],
      rules: parsed.sections.rules ?? [],
      play: parsed.sections.play ?? [],
      ...(!isEvil ? { bluff: parsed.sections.bluff ?? [] } : {}),
      ...(isEvil ? { counter: parsed.sections.counter ?? [] } : {}),
    },
  };
  rolesIndex[index] = { ...entry, source: nextSource };
  await writeFile(resolve(rolesDir, `${entry.id}.json`), JSON.stringify(doc, null, 2) + '\n', 'utf8');
  updated++;
  process.stdout.write(`Synced ${entry.id} (${page.title}, rev ${page.revid}): flavor=${Boolean(doc.flavor)}, examples=${doc.sections.examples?.length ?? 0}, rules=${doc.sections.rules?.length ?? 0}, play=${doc.sections.play?.length ?? 0}\n`);
}

await writeFile(indexPath, JSON.stringify(rolesIndex, null, 2) + '\n', 'utf8');
console.log(JSON.stringify({ updated, missingPages }, null, 2));
