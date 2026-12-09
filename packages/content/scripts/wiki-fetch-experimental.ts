import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFragment, type DefaultTreeAdapterTypes } from 'parse5';
import type { Purpose, RoleWikiBlock } from '../src/knowledge/types.js';
import { WIKI_ORIGIN } from '../src/wiki-reference.js';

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
  for (const node of nodes) {
    if (!isElement(node) || skipTags.has(node.tagName) || isEdit(node) || attr(node, 'id') === 'toc') continue;
    if (node.tagName === 'p' || node.tagName === 'blockquote') {
      const text = clean(textOf(node));
      if (text) blocks.push({ kind: 'p', text });
    } else if (node.tagName === 'h3' || node.tagName === 'h4') {
      const text = clean(textOf(node));
      if (text) blocks.push({ kind: 'heading', text });
    } else if (node.tagName === 'ul' || node.tagName === 'ol') {
      const items: string[] = [];
      for (const li of children(node)) {
        if (!isElement(li) || li.tagName !== 'li') continue;
        const text = clean(textOf(li));
        if (text) items.push(text);
      }
      if (items.length) blocks.push({ kind: 'list', items });
    } else if (node.tagName === 'dl') {
      const items: string[] = [];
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
  return mergeAdjacentLists(blocks);
}

function* walk(node: HtmlNode): Generator<HtmlNode> {
  yield node;
  for (const child of children(node)) yield* walk(child);
}

type SectionKey = Purpose | 'overview';

function matchSectionKey(heading: string, isEvil: boolean): SectionKey | undefined {
  if (heading === '角色简介' || heading === '简介') return 'overview';
  if (heading === '运作方式' || heading === '规则细节') return 'rules';
  if (heading === '提示与技巧' || heading === '游玩建议') return 'play';
  if (!isEvil && heading.startsWith('伪装成')) return 'bluff';
  if (isEvil && heading.startsWith('对抗')) return 'counter';
  return undefined;
}

function parseOfficialSections(html: string, isEvil: boolean): Partial<Record<SectionKey, RoleWikiBlock[]>> {
  const fragment = parseFragment(html);
  const result: Partial<Record<SectionKey, RoleWikiBlock[]>> = {};
  for (const node of walk(fragment)) {
    if (!isElement(node) || node.tagName !== 'h2') continue;
    const heading = clean(textOf(node));
    const key = matchSectionKey(heading, isEvil);
    if (!key) continue;
    const parent = node.parentNode;
    const start = parent && isElement(parent) && attr(parent, 'class')?.split(/\s+/).includes('mw-heading') ? parent : node;
    const siblings = start.parentNode ? children(start.parentNode) : [];
    const following: HtmlNode[] = [];
    for (const row of siblings.slice(siblings.indexOf(start) + 1)) {
      if (isElement(row) && (/^h[12]$/.test(row.tagName) || attr(row, 'class')?.split(/\s+/).some(c => /^mw-heading[12]$/.test(c)))) break;
      following.push(row);
    }
    const blocks = collectBlocks(following);
    if (blocks.length) result[key] = blocks;
  }
  return result;
}

interface ParseResponse {
  parse?: { title: string; revid: number; text: string };
  error?: { code: string; info: string };
}

async function fetchRolePage(title: string): Promise<{ title: string; revid: number; text: string } | null> {
  const url = `${WIKI_ORIGIN}/api.php?action=parse&page=${encodeURIComponent(title)}&prop=text|revid&format=json&formatversion=2&redirects=1`;
  const response = await fetch(url, {
    headers: { 'User-Agent': 'The-TickTale-WikiSync/1.0' },
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${title}`);
  const data = (await response.json()) as ParseResponse;
  if (data.error || !data.parse?.text) return null;
  return data.parse;
}

const TITLE_OVERRIDES: Record<string, string> = {
  Cultleader: '异教领袖',
};

const root = fileURLToPath(new URL('../', import.meta.url));
const descriptionsPath = resolve(root, 'repository/descriptions.json');
const sourcesPath = resolve(root, 'repository/sources.json');
const rolesDir = resolve(root, 'repository/roles');
const descriptions = JSON.parse(await readFile(descriptionsPath, 'utf8')) as { id: string; name: string; category: string; text: string }[];
const sources = JSON.parse(await readFile(sourcesPath, 'utf8')) as Record<string, { url: string; revisionId?: number; checkedAt?: string }>;

const onlyMissing = process.argv.includes('--only-missing');
const today = new Date().toISOString().slice(0, 10);
let updatedRoles = 0;
let updatedSections = 0;
const missingPages: string[] = [];

for (const role of descriptions) {
  const isEvil = role.category === 'minion' || role.category === 'demon';
  const expectedKeys: SectionKey[] = ['overview', 'rules', 'play', isEvil ? 'counter' : 'bluff'];
  const roleFile = resolve(rolesDir, `${role.id}.json`);
  const current = JSON.parse(await readFile(roleFile, 'utf8').catch(() => '{"source":{"url":""},"sections":{}}')) as {
    source: { url: string; revisionId?: number; checkedAt?: string };
    sections: Partial<Record<SectionKey, RoleWikiBlock[]>>;
  };
  const hasEmpty = expectedKeys.some(key => !(current.sections[key]?.length));
  if (onlyMissing && !hasEmpty) continue;

  const queryTitle = TITLE_OVERRIDES[role.id] ?? role.name;
  const page = await fetchRolePage(queryTitle);
  if (!page) {
    missingPages.push(`${role.id}(${queryTitle})`);
    continue;
  }
  const parsed = parseOfficialSections(page.text, isEvil);
  const nextSections: Partial<Record<SectionKey, RoleWikiBlock[]>> = {};
  let changed = false;
  for (const key of expectedKeys) {
    const existing = current.sections[key] ?? [];
    const fetched = parsed[key] ?? [];
    if (!onlyMissing) {
      nextSections[key] = fetched;
      if (fetched.length) updatedSections++;
      changed = true;
    } else if (!existing.length && fetched.length) {
      nextSections[key] = fetched;
      updatedSections++;
      changed = true;
    } else {
      nextSections[key] = existing;
    }
  }
  const nextSource = {
    url: `${WIKI_ORIGIN}/index.php?title=${encodeURIComponent(page.title)}&oldid=${page.revid}`,
    revisionId: page.revid,
    checkedAt: today,
  };
  sources[role.id] = nextSource;
  await writeFile(roleFile, JSON.stringify({ source: nextSource, sections: nextSections }, null, 2) + '\n', 'utf8');
  if (changed) updatedRoles++;
  process.stdout.write(`Fetched ${role.id} (${page.title}, rev ${page.revid}): ${expectedKeys.map(k => `${k}=${nextSections[k]?.length ?? 0}`).join(', ')}\n`);
}

await writeFile(sourcesPath, JSON.stringify(sources, null, 2) + '\n', 'utf8');
console.log(JSON.stringify({ updatedRoles, updatedSections, missingPages }, null, 2));
