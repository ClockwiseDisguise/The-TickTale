import { readFile, writeFile } from 'node:fs/promises';
import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const targetPath = fileURLToPath(new URL('../apps/web/src/shared/ui/icons.tsx', import.meta.url));
const targetLabel = relative(repoRoot, targetPath).replaceAll('\\', '/');

const shapeTags = new Set(['circle', 'ellipse', 'line', 'path', 'polygon', 'polyline', 'rect']);
const tagPattern = /<(\/?)([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
const attributePattern = /([^\s=/]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const identifierPattern = /^[A-Za-z_$][\w$]*$/;

function toReactAttributeName(name) {
  if (name.startsWith('data-') || name.startsWith('aria-')) return name;
  return name.replace(/[-:]([a-z])/g, (_, char) => char.toUpperCase());
}

function parseIconNodes(svg) {
  const cleaned = svg.replace(/<!--[\s\S]*?-->/g, '').replace(/<\?[\s\S]*?\?>/g, '');
  const root = cleaned.match(/<svg\b((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*)<\/svg>/i);
  if (!root) throw new Error('没有找到 <svg>…</svg>');

  const inner = root[2];
  const nodes = [];
  let cursor = 0;
  for (const match of inner.matchAll(tagPattern)) {
    const text = inner.slice(cursor, match.index);
    if (text.trim()) throw new Error(`不支持文本节点：${text.trim().slice(0, 24)}`);
    cursor = match.index + match[0].length;

    const [, closing, name, rawAttributes] = match;
    if (closing) throw new Error(`不支持成对元素 </${name}>，只接受自闭合图形元素`);
    const attributesText = rawAttributes.trim();
    if (!attributesText.endsWith('/')) throw new Error(`不支持带子节点的 <${name}>，只接受自闭合图形元素`);
    if (!shapeTags.has(name)) throw new Error(`不支持的元素 <${name}>，仅支持 ${[...shapeTags].join(' / ')}`);

    const attributes = {};
    for (const attribute of attributesText.slice(0, -1).matchAll(attributePattern)) {
      const [, attributeName, doubleQuoted, singleQuoted] = attribute;
      attributes[toReactAttributeName(attributeName)] = doubleQuoted ?? singleQuoted;
    }
    nodes.push([name, attributes]);
  }
  const tail = inner.slice(cursor);
  if (tail.trim()) throw new Error(`不支持文本节点：${tail.trim().slice(0, 24)}`);
  if (nodes.length === 0) throw new Error('<svg> 里没有可转换的图形节点');

  const viewBox = root[1].match(/\bviewBox\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
  const viewBoxValue = viewBox?.[1] ?? viewBox?.[2];
  if (viewBoxValue && viewBoxValue.trim() !== '0 0 24 24') {
    console.warn(`注意：viewBox 是 "${viewBoxValue.trim()}"，lucide 按 24×24 渲染，图标可能错位`);
  }

  return nodes.map(([name, attributes], index) => [name, { ...attributes, key: String(index + 1) }]);
}

function quote(value) {
  const escaped = value
    .replaceAll('\\', '\\\\')
    .replaceAll("'", "\\'")
    .replaceAll('\n', '\\n')
    .replaceAll('\r', '\\r');
  return `'${escaped}'`;
}

function renderEntry(name, nodes) {
  const rows = nodes.map(([tag, attributes]) => {
    const pairs = Object.entries(attributes)
      .map(([key, value]) => `${identifierPattern.test(key) ? key : quote(key)}: ${quote(value)}`)
      .join(', ');
    return `  ['${tag}', { ${pairs} }],`;
  });
  return `export const ${name} = createLucideIcon('${name}', [\n${rows.join('\n')}\n]);\n`;
}

async function main() {
  const { values } = parseArgs({ options: {
    name: { type: 'string' },
    svg: { type: 'string' },
    file: { type: 'string' },
  } });

  const name = values.name?.trim();
  if (!name || !/^[A-Z][A-Za-z0-9]*$/.test(name)) {
    throw new Error('--name 需要 PascalCase 组件名，例如 --name Sparkles');
  }
  if (Boolean(values.svg) === Boolean(values.file)) {
    throw new Error('--svg 与 --file 需要二选一');
  }

  const nodes = parseIconNodes(values.svg ?? await readFile(values.file, 'utf8'));
  const entry = renderEntry(name, nodes);

  let source;
  try {
    source = await readFile(targetPath, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  if (source === undefined) {
    await writeFile(targetPath, `import { createLucideIcon } from 'lucide-react';\n\n${entry}`, 'utf8');
    console.log(`已新增 ${name}（${nodes.length} 个节点）→ ${targetLabel}`);
    return;
  }

  if (!/import\s*\{[^}]*\bcreateLucideIcon\b[^}]*\}\s*from\s*'lucide-react';/.test(source)) {
    throw new Error(`${targetLabel} 里没有 createLucideIcon 的导入语句，请手动检查后再运行`);
  }

  const canonical = new RegExp(`export const ${name} = createLucideIcon\\([\\s\\S]*?\\n\\]\\);\\n?`);
  if (source.includes(`export const ${name} =`) && !canonical.test(source)) {
    throw new Error(`${targetLabel} 里已有 ${name} 但不是脚本生成的形式，请手动处理`);
  }

  const next = canonical.test(source)
    ? source.replace(canonical, () => entry)
    : `${source.replace(/\s*$/, '')}\n\n${entry}`;
  await writeFile(targetPath, next, 'utf8');
  console.log(`${canonical.test(source) ? '已替换' : '已新增'} ${name}（${nodes.length} 个节点）→ ${targetLabel}`);
}

try {
  await main();
} catch (error) {
  console.error(`失败：${error.message}`);
  process.exitCode = 1;
}
