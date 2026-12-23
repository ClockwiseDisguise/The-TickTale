#!/usr/bin/env node
/**
 * Render formal submission Markdown documents in docs/submission/ to print-ready PDFs
 * via locally installed Chrome/Edge, with native inline SVG diagram support.
 *
 * Usage:
 *   node scripts/submission-pdf.mjs
 *   node scripts/submission-pdf.mjs docs/submission/01-需求分析说明书.md
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const inBundle = !existsSync(join(repoRoot, 'docs/submission')) && existsSync(join(repoRoot, '../Docs/Markdown'));
const markdownDir = resolve(repoRoot, inBundle ? '../Docs/Markdown' : 'docs/submission');
const defaultDocs = [
  '01-需求分析说明书.md',
  '02-系统设计文档.md',
  '03-用户手册与部署指南.md',
  '04-测试与性能验证报告.md',
].map((name) => join(markdownDir, name));

const BROWSERS = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean);

function findBrowser() {
  const found = BROWSERS.find((candidate) => existsSync(candidate));
  if (!found) throw new Error('No Chrome/Edge found. Set CHROME_PATH to a Chromium executable.');
  return found;
}

const escapeHtml = (value) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const CJK = '\\u2e80-\\u9fff\\u3000-\\u303f\\uff00-\\uffef';
const startsCjk = new RegExp(`^[${CJK}]`);
const endsCjk = new RegExp(`[${CJK}]$`);

function joinText(previous, next) {
  if (!previous) return next;
  if (endsCjk.test(previous) || startsCjk.test(next)) return previous + next;
  return `${previous} ${next}`;
}

function renderInline(text, mdDir) {
  const token = /<br\s*\/?>|`([^`]*)`|\*\*([^*]+)\*\*|\*([^*]+)\*|<((?:https?:\/\/)[^>\s]+)>|\[([^\]]+)\]\(([^)\s]+)\)/gi;
  let html = '';
  let last = 0;
  let match;
  while ((match = token.exec(text)) !== null) {
    html += escapeHtml(text.slice(last, match.index));
    last = match.index + match[0].length;
    if (/^<br\s*\/?>$/i.test(match[0])) {
      html += '<br />';
    } else if (match[1] !== undefined) {
      html += `<code>${escapeHtml(match[1])}</code>`;
    } else if (match[2] !== undefined) {
      html += `<strong>${renderInline(match[2], mdDir)}</strong>`;
    } else if (match[3] !== undefined) {
      html += `<em>${renderInline(match[3], mdDir)}</em>`;
    } else if (match[4] !== undefined) {
      const url = match[4];
      html += `<a href="${escapeHtml(url)}">${escapeHtml(url)}</a>`;
    } else {
      const label = match[5];
      const href = match[6];
      const target = /^https?:\/\//i.test(href)
        ? href
        : 'https://github.com/ClockwiseDisguise/The-TickTale/blob/main/'
          + relative(repoRoot, resolve(mdDir, href)).split(/[\\/]/).map(encodeURIComponent).join('/');
      html += `<a href="${escapeHtml(target)}">${renderInline(label, mdDir)}</a>`;
    }
  }
  html += escapeHtml(text.slice(last));
  return html;
}

function renderFigure(alt, src, mdDir) {
  const abs = resolve(mdDir, decodeURIComponent(src));
  if (!existsSync(abs)) {
    throw new Error(`Missing asset: ${src}`);
  }
  const ext = extname(abs).toLowerCase();
  let mediaHtml = '';
  if (ext === '.svg') {
    const svg = readFileSync(abs, 'utf8').replace(/^<\?xml[^>]*\?>\s*/i, '');
    mediaHtml = `<div class="figure__svg">${svg}</div>`;
  } else {
    mediaHtml = `<img src="${escapeHtml(pathToFileURL(abs).href)}" alt="${escapeHtml(alt)}" />`;
  }
  const caption = alt ? `<figcaption>${escapeHtml(alt)}</figcaption>` : '';
  return `<figure class="figure">${mediaHtml}${caption}</figure>`;
}

function renderFigureRow(pairs, mdDir) {
  const cols = pairs.map(({ alt, src }) => renderFigure(alt, src, mdDir)).join('');
  return `<div class="figure-row figure-row--${pairs.length}">${cols}</div>`;
}

const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const TABLE_DIVIDER = /^\s*\|?[\s:|-]+\|[\s:|-]*$/;
const IMAGE_LINE = /^!\[([^\]]*)\]\(([^)\s]+)\)\s*$/;

function isBlockStart(line) {
  return /^```/.test(line)
    || /^#{1,6}\s/.test(line)
    || /^>\s?/.test(line)
    || /^\s*(-{3,}|\*{3,})\s*$/.test(line)
    || IMAGE_LINE.test(line.trim())
    || LIST_ITEM.test(line)
    || (line.includes('|') && line.trim().startsWith('|'));
}

function parseAlignments(dividerRow) {
  return dividerRow
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => {
      const t = cell.trim();
      if (t.startsWith(':') && t.endsWith(':')) return 'center';
      if (t.endsWith(':')) return 'right';
      return 'left';
    });
}

function renderMarkdown(md, mdDir) {
  const lines = md.replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i += 1; continue; }

    const imgMatch = IMAGE_LINE.exec(line.trim());
    if (imgMatch) {
      const group = [{ alt: imgMatch[1], src: imgMatch[2] }];
      i += 1;
      while (i < lines.length && IMAGE_LINE.test(lines[i].trim())) {
        const nextImg = IMAGE_LINE.exec(lines[i].trim());
        group.push({ alt: nextImg[1], src: nextImg[2] });
        i += 1;
      }
      if (group.length >= 2) {
        out.push(renderFigureRow(group, mdDir));
      } else {
        out.push(renderFigure(group[0].alt, group[0].src, mdDir));
      }
      continue;
    }

    const fence = /^```(\w*)/.exec(line);
    if (fence) {
      const body = [];
      i += 1;
      while (i < lines.length && !/^```/.test(lines[i])) { body.push(lines[i]); i += 1; }
      i += 1;
      out.push(`<pre class="code"><code>${escapeHtml(body.join('\n'))}</code></pre>`);
      continue;
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      out.push(`<h${level}>${renderInline(heading[2].trim(), mdDir)}</h${level}>`);
      i += 1;
      continue;
    }

    if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) { out.push('<hr />'); i += 1; continue; }

    if (/^>\s?/.test(line)) {
      const quoted = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        quoted.push(lines[i].replace(/^>\s?/, '').replace(/\s{2,}$/, ''));
        i += 1;
      }

      out.push(`<blockquote>${quoted.map((entry) => renderInline(entry, mdDir)).join('<br />')}</blockquote>`);
      continue;
    }

    if (line.includes('|') && lines[i + 1] && TABLE_DIVIDER.test(lines[i + 1]) && lines[i + 1].includes('-')) {
      const splitRow = (row) => row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim());
      const header = splitRow(line);
      const aligns = parseAlignments(lines[i + 1]);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) { rows.push(splitRow(lines[i])); i += 1; }
      const thead = `<thead><tr>${header.map((cell, idx) => `<th style="text-align:${aligns[idx] || 'left'}">${renderInline(cell, mdDir)}</th>`).join('')}</tr></thead>`;
      const tbody = rows.length
        ? `<tbody>${rows.map((row) => `<tr>${header.map((_cell, idx) => `<td style="text-align:${aligns[idx] || 'left'}">${renderInline(row[idx] ?? '', mdDir)}</td>`).join('')}</tr>`).join('')}</tbody>`
        : '';
      const tableClass = /^FR-\d+$/.test(rows[0]?.[0]) ? ' class="frs"' : '';
      out.push(`<table${tableClass}>${thead}${tbody}</table>`);
      continue;
    }

    if (LIST_ITEM.test(line)) {
      const items = [];
      while (i < lines.length) {
        const match = LIST_ITEM.exec(lines[i]);
        if (!match) {
          if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && items.length) {
            items[items.length - 1].text = joinText(items[items.length - 1].text, lines[i].trim());
            i += 1;
            continue;
          }
          break;
        }
        items.push({ indent: match[1].length, ordered: /\d/.test(match[2]), text: match[3].trim() });
        i += 1;
      }
      const stack = [];
      let html = '';
      for (const item of items) {
        const level = item.indent >= 2 ? 1 : 0;
        const tag = item.ordered ? 'ol' : 'ul';
        while (stack.length > level + 1) {
          html += `</${stack.pop()}>`;
        }
        if (stack.length === level + 1 && stack[stack.length - 1] !== tag) {
          html += `</${stack.pop()}>`;
        }
        while (stack.length < level + 1) {
          html += `<${tag}>`;
          stack.push(tag);
        }
        html += `<li>${renderInline(item.text, mdDir)}</li>`;
      }
      while (stack.length > 0) {
        html += `</${stack.pop()}>`;
      }
      out.push(html);
      continue;
    }

    let paragraph = line.trim();
    i += 1;
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) {
      paragraph = joinText(paragraph, lines[i].trim());
      i += 1;
    }
    out.push(`<p>${renderInline(paragraph, mdDir)}</p>`);
  }

  return out.join('\n');
}

// One explicitly marked group per printed page. The page numbers and destinations
// come from the same groups, so the two stay in sync after a chapter moves.
function clockFace() {
  const ticks = Array.from({ length: 60 }, (_, i) => {
    const major = i % 5 === 0;
    return `<path d="M0 -136 V-${major ? 118 : 129}" stroke-width="${major ? 3 : 1.3}" transform="rotate(${i*6})"/>`;
  });
  return `<svg class="clock" viewBox="-162 -162 324 324" fill="none" stroke="#e5c489" aria-hidden="true">
    <circle r="157" opacity=".36"/><circle r="145" stroke-width="2"/>${ticks.join('')}
    <circle r="108" stroke-dasharray="1.5 6"/><circle r="75" opacity=".25"/>
    <path d="M0 -93 A93 93 0 1 1 -93 0" stroke-width="1.6" opacity=".45"/>
    <path d="M-61 -43 L0 0 L74 -78" stroke-width="5" stroke-linecap="round"/>
    <path d="M-6 -22 L27 113" stroke="#fff" opacity=".8" stroke-width="1.8"/>
    <circle r="8" fill="#102f43" stroke-width="3"/>
    <path d="M0 -114 l6 8 -6 8 -6 -8Z" fill="#e5c489"/>
  </svg>`;
}

const pad = n => String(n).padStart(2, '0');
function buildHtml({ title, markdown, mdDir, number }) {
  const groups = markdown.trim().split(/^<!-- page -->\s*$/m);
  const front = groups.shift().trim();
  if (!groups.length) throw new Error('Expected <!-- page --> after title and introduction');
  const book = title.replace(/^The TickTale\s*/i, '');
  const contents = [];
  let chapter = '';
  const sections = groups.map((src, index) => {
    const page = index + 2;
    for (const match of src.matchAll(/^#{2,3}\s+(第[一二三四五六七八九十]+(章|部分)\s+.*)$/gm)) {
      const heading = match[1];
      const [ordinal, label] = heading.split('　');
      const part = match[2] === '部分';
      if (!part) chapter = heading;
      contents.push(`<a class="${part ? 'part' : 'entry'}" href="#page-${page}">
        <span class="ordinal">${escapeHtml(ordinal)}</span><span>${escapeHtml(label)}</span><i></i><b>${pad(page)}</b></a>`);
    }
    const html = renderMarkdown(src.trim(), mdDir)
      .replace(/<h([23])>(第[^<]*?章)　/g, '<h$1 class="chapter"><span class="ordinal">$2</span>')
      .replace(/<h2>(第[^<]*?部分)　/g, '<h2 class="division"><span class="ordinal">$1</span>')
      .replace(/<h([34])>(\d+\.\d+) /g, '<h$1 class="topic"><span class="ordinal">$2</span>')
      .replace(/<p><strong>([^<]+)<\/strong><\/p>/g, '<p class="subtitle">$1</p>');
    return `<section class="sheet" id="page-${page}">
      <header><span><b>THE TICKTALE</b> <em>/</em> ${escapeHtml(book)}</span><span>${escapeHtml(chapter.replace('　', ' '))}</span></header>
      <main>${html}</main>
      <footer><a href="#contents">返回目录</a><span>${pad(page)} <em>/</em> ${pad(groups.length+1)}</span></footer>
    </section>`;
  });
  const introduction = front.split('\n').filter(s => !s.startsWith('>') && !s.startsWith('#')).join(' ').trim();
  const metadata = front.split('\n').filter(s => s.startsWith('>')).map(s => renderInline(s.slice(1).trim(), mdDir));
  const style = readFileSync(join(repoRoot, 'scripts/submission-print.css'), 'utf8');
  return `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>${style}</style></head>
<body class="${contents.length > 10 ? 'manual' : ''}">
<section class="sheet cover" id="contents">
  <div class="masthead">${clockFace()}
    <div class="nameplate">THE TICKTALE　 /　 ${escapeHtml(number)}</div>
    <h1>${escapeHtml(book)}</h1>
    <div class="series">《血染钟楼》线上对局与多智能体平台</div>
  </div>
  <div class="summary">${renderInline(introduction, mdDir)}</div>
  <nav><div class="nav-title">目录<span>点击章节跳转</span></div>${contents.join('')}</nav>
  <div class="metadata">${metadata.join('<br>')}</div>
</section>
${sections.join('\n')}
<script>
  // Adjust spacing first. Keep all text live, including the vector labels.
  const title = document.title;
  function typeset() {
    const errors = [];
    if (document.querySelector('nav').getBoundingClientRect().bottom >=
        document.querySelector('.metadata').getBoundingClientRect().top) errors.push('contents');
    for (const main of document.querySelectorAll('main')) {
      const fits = () => {
        const box = main.getBoundingClientRect();
        return Array.from(main.children).every(child => child.getBoundingClientRect().bottom <= box.bottom)
          && main.scrollWidth <= main.clientWidth + 1;
      };
      for (const style of ['open', 'normal', 'close', 'compact', 'dense']) {
        main.className = style;
        if (fits()) break;
      }
      if (!fits()) errors.push(main.parentElement.id);
    }
    document.title = errors.length ? 'LayoutOverflow ' + errors.join(' ') : title;
  }
  typeset();
  document.fonts.ready.then(typeset);
  window.addEventListener('beforeprint', typeset);
</script>
</body></html>`;
}

function main() {
  const args = process.argv.slice(2);
  const files = (args.length ? args : defaultDocs).map((file) => resolve(repoRoot, file));
  const outDir = resolve(markdownDir, inBundle ? '..' : 'pdf');
  mkdirSync(outDir, { recursive: true });

  const browser = findBrowser();
  const workDir = mkdtempSync(join(tmpdir(), 'ticktale-submission-pdf-'));
  const profileDir = join(workDir, 'profile');
  mkdirSync(profileDir, { recursive: true });

  let failures = 0;
  try {
    for (const mdPath of files) {
      if (!existsSync(mdPath)) {
        console.error(`skip (missing): ${mdPath}`);
        failures += 1;
        continue;
      }
      const markdown = readFileSync(mdPath, 'utf8');
      const mdDir = dirname(mdPath);
      const titleMatch = /^#\s+(.+)$/m.exec(markdown);
      const title = titleMatch ? titleMatch[1].trim() : basename(mdPath, '.md');
      const html = buildHtml({ title, markdown, mdDir, number: basename(mdPath).slice(0, 2) });
      const htmlPath = join(workDir, `${randomUUID()}.html`);
      writeFileSync(htmlPath, html, 'utf8');

      const finalPath = join(outDir, `${basename(mdPath, extname(mdPath))}.pdf`);
      const pdfPath = join(workDir, `${randomUUID()}.pdf`);
      const baseArgs = [
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-extensions',
        '--hide-scrollbars',
        `--user-data-dir=${profileDir}`,
        '--no-pdf-header-footer',
        '--virtual-time-budget=3000',
        `--print-to-pdf=${pdfPath}`,
        pathToFileURL(htmlPath).href,
      ];

      let ok = false;
      let lastErr = '';
      for (const headless of ['--headless=new', '--headless']) {
        try {
          execFileSync(browser, [headless, ...baseArgs], { stdio: 'pipe', timeout: 120_000 });
          ok = existsSync(pdfPath);
          if (ok) break;
        } catch (err) {
          lastErr = err?.stderr ? String(err.stderr).trim() : String(err?.message || err);
        }
      }
      if (ok) {
        const pdf = readFileSync(pdfPath);
        // Chromium uses an ASCII PDF title for the layout error above.
        const overflow = /\/Title\s*\(LayoutOverflow ([^)]*)\)/.exec(pdf.toString('latin1'));
        if (overflow) {
          console.error(`fail ${relative(repoRoot, mdPath)}: overflow on ${overflow[1]}`);
          failures += 1;
          continue;
        }
        writeFileSync(finalPath, pdf);
        console.log(`ok   ${relative(repoRoot, mdPath)} -> ${relative(repoRoot, finalPath)}`);
      } else {
        console.error(`fail ${relative(repoRoot, mdPath)}: ${lastErr.slice(-300)}`);
        failures += 1;
      }
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }

  if (failures > 0) process.exit(1);
}

main();
