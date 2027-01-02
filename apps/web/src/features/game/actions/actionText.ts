import { currentLocale, getCopy } from '../../../shared/i18n';
import type { Seat } from '../model';

/** Translate the literal template before inserting any seat names. */
export function actionTemplate(parts: TemplateStringsArray, ...values: unknown[]): string {
  const key = parts.reduce((text, part, index) => text + '{' + (index - 1) + '}' + part);
  return getCopy().label(key).replace(/\{(\d+)\}/g, (_, i) => String(values[Number(i)]));
}

/** Render system prompts only. A seat label can already contain the player's original nickname. */
export function actionText(text: string, seats: readonly Seat[]): string {
  const { english, label, seat } = getCopy();
  // Earlier rooms sent the count change as a single effect, before structured plans.
  const change = /^(\d+)号(?:·(.*?))?登记为(善良|邪恶)，计数由(\d+)变为(\d+)。$/.exec(text);
  if (change) {
    const [, number, nickname, alignment, before, after] = change;
    const player = seat(number!) + (nickname ? ' ' + nickname : '');
    if (english) return player + ' registers as ' + (alignment === '善良' ? 'good' : 'evil') + '. Count: ' + before + ' → ' + after + '.';
  }
  if (currentLocale() !== 'zh-TW') return label(text);
  let output = '';
  let cursor = 0;
  for (const match of text.matchAll(/(\d+)[号號][ ·]/gu)) {
    const start = match.index + match[0].length;
    const name = seats.find(s => s.number === Number(match[1]))?.name?.trim();
    if (!name || start <= cursor || !text.startsWith(name, start)) continue;
    output += label(text.slice(cursor, start)) + name;
    cursor = start + name.length;
  }
  return output + label(text.slice(cursor));
}
