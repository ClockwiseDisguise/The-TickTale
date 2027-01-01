import { gameTextParts, type GameTextPart } from '../text/GameText';
import type { JournalGroup } from './journalGroups';

export const imageWidth = 1080;
export const footerHeight = 82;
export const textLeft = 90;
// Bound both the bitmap area and the long edge on mobile. The first page starts with the square table.
const maxHeight = 14000 - footerHeight;
const headingHeight = 128;
const bottom = 42;
const leading = 53;
const gap = 16;
const lineWidth = imageWidth - 2 * textLeft;
const words = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('zh', { granularity: 'word' }) : undefined;

interface Line { parts: GameTextPart[]; first: boolean; y: number }
interface Section { title: string; night: boolean; round: number; y: number; height: number; lines: Line[] }
export interface JournalPage { height: number; sections: Section[] }
type Measure = (text: string) => number;

function wrap({ text, factions, seatRoles }: JournalGroup['rows'][number], measure: Measure): GameTextPart[][] {
  const lines: GameTextPart[][] = [[]];
  let used = 0;
  const parts = gameTextParts(text.replace(/\s+/gu, ' '), undefined, factions, seatRoles);
  for (const [index, { text: value, tone }] of parts.entries()) {
    const next = parts[index + 1];
    const roleWidth = value.endsWith('号') && next?.text.startsWith('（') && next.tone ? measure(next.text) : 0;
    const tokens = tone ? [value] : words ? Array.from(words.segment(value), item => item.segment) : Array.from(value);
    for (const token of tokens.flatMap(word => measure(word) > lineWidth ? Array.from(word) : [word])) {
      const width = measure(token);
      // Keep a seat and its role on the same line. Allow up to two closing marks in the margin.
      const reserve = roleWidth || (/^[（「“《]$/u.test(token) ? 36 : 0);
      const limit = /^[，。！？：；、）」”》]$/u.test(token) ? lineWidth + 68 : lineWidth;
      if (used && used + width + reserve > limit) {
        lines.push([]);
        used = 0;
      }
      const line = lines.at(-1)!;
      const last = line.at(-1);
      if (last && last.tone === tone) last.text += token;
      else line.push({ text: token, tone });
      used += width;
    }
  }
  return lines;
}

export function layoutJournal(groups: readonly JournalGroup[], measure: Measure): JournalPage[] {
  let page: JournalPage = { height: imageWidth, sections: [] };
  const pages = [page];
  function nextPage() {
    page = { height: 0, sections: [] };
    pages.push(page);
  }
  for (const group of groups) {
    const rows = group.rows.map(row => wrap(row, measure));
    const fullHeight = headingHeight + bottom + rows.reduce((sum, row) => sum + row.length * leading + gap, -gap);
    if (page.sections.length && page.height + fullHeight > maxHeight) nextPage();
    function startSection(continued: boolean): Section {
      const night = group.phase === 'night';
      const section = { title: group.title + (continued ? '（续）' : ''), night, round: night ? group.day + 1 : Math.max(1, group.day),
        y: page.height, height: headingHeight + bottom, lines: [] };
      page.sections.push(section);
      page.height += section.height;
      return section;
    }
    let section = startSection(false);
    for (const row of rows) {
      for (const [index, parts] of row.entries()) {
        const space = index === 0 && section.lines.length ? gap : 0;
        // A single phase can span pages. Prefer a whole event, splitting only oversized events by line.
        const remaining = (row.length - index) * leading;
        const needed = !index && remaining <= maxHeight - headingHeight - bottom ? remaining : leading;
        if (page.height + space + needed > maxHeight && section.lines.length) {
          nextPage();
          section = startSection(true);
        }
        const step = leading + (section.lines.length ? space : 0);
        section.height += step;
        page.height += step;
        section.lines.push({ parts, first: index === 0, y: page.height - bottom - leading / 2 });
      }
    }
  }
  return pages;
}
