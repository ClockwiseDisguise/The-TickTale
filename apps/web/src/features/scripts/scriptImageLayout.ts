import type { InteractionDescription } from '@ticktale/content/interaction-rules';
import { CATEGORY_NAMES, roleById, type Category } from '../../shared/roles/catalog';
import { scriptInteractions } from '../../shared/roles/scriptInteractions';
import { scriptNightOrder, type NightOrderNode } from '../../shared/roles/scriptNightOrder';
import type { ScriptRoster } from './scriptJson';

export type ScriptImageSource = ScriptRoster & {
  id?: string;
  minPlayers: number;
  maxPlayers: number | null;
  rules?: readonly InteractionDescription[];
};

export const sheetWidth = 2048;
export const nightWidth = 120;
export const margin = 32;
export const columnWidth = (sheetWidth - 2 * nightWidth - 3 * margin) / 2;
export const iconSpace = 130;
export const headingHeight = 84;
export const leading = 46;
const footerHeight = 234;
// 限制手机上单张画布的面积。长剧本按完整条目分张，保持字号不变。
export const maxHeight = 5376;
export const bodyFont = '500 34px "TickTale Text", sans-serif';
export const displayFont = (size: number) => `900 ${size}px "TickTale Display", "TickTale Text", sans-serif`;
type Measure = (text: string, font: string) => number;

interface Entry { name: string; icons: string[]; lines: string[] }
interface Section {
  title: string;
  count: number;
  category?: Category;
  rows: { entries: Entry[]; height: number }[];
}
export interface ScriptImagePage {
  sections: Section[];
  nights: { title: string; items: NightOrderNode[]; first: boolean; last: boolean }[];
  height: number;
}

export function scriptImageContent({ name, minPlayers, maxPlayers, roles: ids, rules }: ScriptImageSource) {
  const roles = ids.map(id => {
    const role = roleById(id);
    if (!role) throw new Error(`未收录角色「${id}」，请调整剧本后再生成。`);
    return role;
  });
  const range = maxPlayers === null ? '' : (minPlayers === maxPlayers ? minPlayers : `${minPlayers}–${maxPlayers}`) + ' 人   ·   ';
  const jinxes = scriptInteractions(roles.map(role => role.id), rules).map(rule => ({
    name: rule.roles.map((role, index) => role?.name ?? rule.participantIds[index]).join(' × '),
    text: rule.text,
    icons: rule.roles.flatMap(role => role ? [role.icon] : []),
  }));
  return {
    name: name.trim() || '未命名剧本', summary: `${range}${roles.length} 个角色`,
    roles, jinxes, order: scriptNightOrder(roles),
  };
}

export type ScriptImageContent = ReturnType<typeof scriptImageContent>;

const segments = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('zh') : undefined;
const characters = (text: string) => segments ? Array.from(segments.segment(text), part => part.segment) : Array.from(text);
export const lineLength = 21;

// 每栏采用同一字格，不因技能长短均分行宽。行末标点随上一字排，避免下一行只有标点。
function skillLines(text: string) {
  const chars = characters(text);
  const lines: string[] = [];
  for (let start = 0; start < chars.length;) {
    let end = Math.min(start + lineLength, chars.length);
    if (end < chars.length && /[（「“《\[]/u.test(chars[end - 1]!)) end--;
    while (end < chars.length && /^[，。！？：；、）」”》*\]]/u.test(chars[end]!)) end++;
    lines.push(chars.slice(start, end).join(''));
    start = end;
  }
  return lines;
}

function titleLayout(name: string, measure: Measure) {
  const width = 746;
  const units = measure(name, displayFont(100)) / 100;
  const rows = Math.max(1, Math.ceil(units / 16));
  const size = Math.min(148, Math.floor(width / Math.ceil(units / rows)));
  const font = displayFont(size);
  const lines: string[] = [];
  const target = Math.min(width, measure(name, font) / rows + size * .99);
  let line = '';
  for (const char of characters(name)) {
    if (line && measure(line + char, font) > target) {
      lines.push(line);
      line = '';
    }
    line += char;
  }
  if (line) lines.push(line);
  return { font, lines, width, step: size * 1.25, height: Math.max(440, Math.ceil(188 + size * 1.25 * lines.length)) };
}

// 先按画布上限得到最少张数，再缩小分页高度，避免末张只剩一两行。
function paginate(groups: Section[], fixed: number) {
  function split(limit: number) {
    const pages: ScriptImagePage[] = [];
    function newPage(): ScriptImagePage {
      const page = { height: fixed, sections: [], nights: [] };
      pages.push(page);
      return page;
    }
    let page = newPage();
    for (const group of groups) {
      let section: Section | undefined;
      for (const [index, row] of group.rows.entries()) {
        if (page.height + row.height + (section ? 0 : headingHeight) > limit) {
          page = newPage();
          section = undefined;
        }
        if (!section) {
          section = { ...group, title: group.title + (index ? '（续）' : ''), rows: [] };
          page.sections.push(section);
          page.height += headingHeight;
        }
        section.rows.push(row);
        page.height += row.height;
      }
    }
    return pages;
  }

  const rows = groups.flatMap(group => group.rows);
  let low = fixed + headingHeight + Math.max(0, ...rows.map(row => row.height));
  let high = maxHeight;
  if (low > high) throw new Error('单项技能说明过长，无法排版。');
  let pages = split(high);
  if (pages.length === 1) return pages;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    const attempt = split(mid);
    if (attempt.length > pages.length) low = mid + 1;
    else {
      pages = attempt;
      high = mid;
    }
  }
  return pages;
}

export function layoutScriptImage(content: ScriptImageContent, measure: Measure) {
  const title = titleLayout(content.name, measure);
  const groups: Section[] = [];
  function group(label: string, items: { name: string; text: string; icons: string[] }[], category?: Category) {
    if (!items.length) return;
    const rows: Section['rows'] = [];
    // 同一行的两个角色共用标题、正文的基线和行高，落单的角色也保持相同的栏宽。
    for (let index = 0; index < items.length; index += 2) {
      const pair = items.slice(index, index + 2);
      const entries = pair.map(({ name, text, icons }) => ({ name, icons, lines: skillLines(text) }));
      const height = Math.max(140, 82 + Math.max(...entries.map(entry => entry.lines.length)) * leading);
      rows.push({ entries, height });
    }
    groups.push({ title: label, count: items.length, category, rows });
  }
  for (const category of Object.keys(CATEGORY_NAMES) as Category[]) {
    const team = category === 'townsfolk' || category === 'outsider' ? '善良阵营' : '邪恶阵营';
    group(`${team} · ${CATEGORY_NAMES[category]}`, content.roles.filter(role => role.category === category)
      .map(role => ({ ...role, icons: [role.icon] })), category);
  }
  group('相克规则', content.jinxes);
  const pages = paginate(groups, title.height + footerHeight);
  // 夜序集中在前几张，避免需要翻过整本相克规则才能查完一夜。
  const size = Math.max(content.order.firstNight.length, content.order.otherNights.length);
  const capacities = pages.map(part => Math.floor((part.height - 360) / 94));
  let total = 0;
  let sheets = 0;
  while (total < size && sheets < pages.length) total += capacities[sheets++]!;
  let start = 0;
  for (let index = 0; index < sheets; index++) {
    const end = start + capacities[index]!;
    for (const [label, order] of [['首夜', content.order.firstNight], ['其他夜晚', content.order.otherNights]] as const) {
      const offset = Math.round(order.length * start / total);
      const items = order.slice(offset, Math.round(order.length * end / total));
      pages[index]!.nights.push({ title: label, items, first: offset === 0, last: offset + items.length === order.length });
    }
    start = end;
  }
  return { title, pages };
}
