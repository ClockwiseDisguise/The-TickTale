import { allRoleDescriptions, publicRoleNameAliases } from '@ticktale/content/roles';

export interface SpeechWakeCandidate {
  readonly playerId: string;
  readonly seat: number;
  readonly roleId: string | null;
  readonly bluffRoleId: string | null;
  readonly pushTarget: number | null;
  readonly lastSpokeAt?: number;
}
export interface SpeechWakeInput {
  readonly senderId: string;
  readonly senderSeat?: number;
  readonly text: string;
  readonly ai: boolean;
  readonly mentions?: readonly number[];
}
export interface SpeechWake {
  readonly playerId: string;
  readonly priority: 0 | 1 | 2;
  readonly reason: 'seat' | 'role' | 'relation' | 'cold';
}
export interface SpeechWakeEvent extends SpeechWakeInput {
  readonly seq: number;
  readonly phase: string;
  readonly listeners: readonly string[];
  readonly at: number;
}

const roleKey = (id: string) => id.replaceAll('-', '').toLowerCase();
const roleTerms = [
  ...allRoleDescriptions.flatMap(role => [role.name, ...publicRoleNameAliases(role.id)]
    .map(name => [name, roleKey(role.id)] as const)),
  ...Object.entries({
    共情: 'empath', 占卜: 'fortuneteller', 红唇: 'scarletwoman', 钟表: 'clockmaker', 守鸦: 'ravenkeeper',
    送葬: 'undertaker', 魔代: 'devilsadvocate', 茶艺: 'tealady', 哲学: 'philosopher', 博学: 'savant',
    杂耍: 'juggler', 舞蛇: 'snakecharmer', 卖花: 'flowergirl', 亡骨: 'vigormortis', 诺达鲺: 'nodashii',
  }),
];
const chineseDigits: Readonly<Record<string, number>> = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
function chineseSeat(value: string) {
  if (value === '十') return 10;
  if (value.length === 1) return chineseDigits[value];
  if (value.length === 2 && value[0] === '十' && chineseDigits[value[1]!]) return 10 + chineseDigits[value[1]!]!;
  return undefined;
}

export function speechAnchors(input: SpeechWakeInput, roster: readonly { readonly seat: number; readonly name: string }[]) {
  const { text } = input;
  const allowed = new Set(roster.map(row => row.seat));
  const hits: { seat: number; at: number }[] = [];
  const add = (seat: number | undefined, at: number) => {
    if (seat !== undefined && allowed.has(seat)) hits.push({ seat, at });
  };
  for (const match of text.matchAll(/(?<!\d)(?<!\d[.．])([1-9]\d?)\s*号/gu)) add(Number(match[1]), match.index);
  for (const match of text.matchAll(/([一二两三四五六七八九十]+)\s*号/gu)) add(chineseSeat(match[1]!), match.index);
  for (const match of text.matchAll(/@([1-9]\d?)(?!\d|[A-Za-z_]|[.．]\d)/gu)) add(Number(match[1]), match.index);
  for (const match of text.matchAll(/(?<!\d)(?<!\d[.．])([1-9]\d?(?:\s*[、，,]\s*[1-9]\d?)+)(?!\d)/gu)) {
    const after = text.slice(match.index + match[0].length);
    if (/^\s*(?:个|名|人|次|票|天|夜|轮|条|点|位|岁|张|种|组(?:线索|信息|数据|结果|读数)|分钟|秒|小时|局|块|杯|份|%|％|[A-Za-z]|[.．]\d)/u.test(after)) continue;
    for (const number of match[1]!.matchAll(/\d+/gu)) add(Number(number[0]), match.index + number.index);
  }
  const nameHits: { seat: number; at: number; end: number }[] = [];
  for (const { seat, name } of roster) {
    if (!name.trim()) continue;
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const word = '[\\p{Script=Latin}\\p{N}\\p{M}_]';
    const pattern = /^\d+$/u.test(name) ? `@${escaped}(?!\\d|[A-Za-z_]|[.．]\\d)`
      : /^[\p{Script=Latin}\p{N}\p{M}_]+$/u.test(name) ? `(?<!${word})${escaped}(?!${word})` : escaped;
    for (const match of text.matchAll(new RegExp(pattern, 'gu'))) nameHits.push({ seat, at: match.index, end: match.index + match[0].length });
  }
  for (const hit of nameHits) {
    if (!nameHits.some(other => other.at <= hit.at && other.end >= hit.end && other.end - other.at > hit.end - hit.at)) add(hit.seat, hit.at);
  }
  const mentions = input.ai ? (input.mentions ?? []).filter(seat => allowed.has(seat)) : [];
  const seats = [...new Set([...mentions, ...hits.sort((a, b) => a.at - b.at).map(hit => hit.seat)])];
  const roles = new Set(roleTerms.filter(([term]) => text.includes(term)).map(([, role]) => role));
  return { seats, roles };
}

/** Routes objective references using each candidate's own authorized projections only. */
export function planSpeechWake(input: SpeechWakeInput, candidates: readonly SpeechWakeCandidate[],
  roster: readonly { readonly seat: number; readonly name: string }[], recentSpeakers: readonly string[] = []) {
  const available = candidates.filter(row => row.playerId !== input.senderId && (!input.ai || row.seat !== input.senderSeat));
  const found = speechAnchors(input, roster);
  const anchored = found.seats.length > 0 || found.roles.size > 0;
  const wakes: SpeechWake[] = [];
  const selected = new Set<string>();
  const add = (row: SpeechWakeCandidate | undefined, priority: SpeechWake['priority'], reason: SpeechWake['reason']) => {
    if (!row || selected.has(row.playerId)) return;
    selected.add(row.playerId);
    wakes.push({ playerId: row.playerId, priority, reason });
  };
  if (anchored) {
    for (const seat of found.seats) add(available.find(row => row.seat === seat), 0, 'seat');
    for (const row of available) {
      if ([row.roleId, row.bluffRoleId].some(id => id !== null && found.roles.has(roleKey(id)))) add(row, 1, 'role');
    }
    // Do not wake a third party to press a human who addressed somebody else.
    if (input.ai) for (const row of available) {
      if (row.pushTarget === input.senderSeat) add(row, 2, 'relation');
    }
    return { anchored, parallel: false, wakes };
  }
  const other = available.filter(row => row.playerId !== recentSpeakers.at(-1));
  const coldCandidates = other.length || input.ai ? other : available;
  const fresh = coldCandidates.filter(row => !recentSpeakers.includes(row.playerId));
  const oldest = [...(fresh.length ? fresh : coldCandidates)].sort((a, b) => (a.lastSpokeAt ?? -Infinity) - (b.lastSpokeAt ?? -Infinity) || a.seat - b.seat);
  add(oldest[0], 2, 'cold');
  return { anchored, parallel: false, wakes };
}

/** A bounded per-speaker burst buffer. It never edits the actual chat history. */
export function createSpeechWakeRouter(options: { now?: () => number; debounceMs?: number; maxTypingDelayMs?: number } = {}) {
  const { now = Date.now, debounceMs = 1200, maxTypingDelayMs = 3000 } = options;
  const pending = new Map<string, SpeechWakeEvent & { observedAt: number; readyAt: number }>();
  const seen = new Set<number>();
  let newestSeq = 0;
  let phase: string | undefined;
  return {
    observe(event: SpeechWakeEvent) {
      if (seen.has(event.seq)) return false;
      if (phase !== event.phase) {
        if (event.seq <= newestSeq) return false;
        pending.clear();
        seen.clear();
      }
      newestSeq = Math.max(newestSeq, event.seq);
      seen.add(event.seq);
      phase = event.phase;
      const key = JSON.stringify(event.ai ? ['ai', event.seq] : ['human', event.senderId]);
      const previous = pending.get(key);
      const observedAt = previous?.observedAt ?? event.at;
      pending.set(key, {
        ...event, listeners: previous ? event.listeners.filter(id => previous.listeners.includes(id)) : [...event.listeners],
        ...(event.mentions ? { mentions: [...event.mentions] } : {}), observedAt,
        text: previous ? `${previous.text}\n${event.text}` : event.text,
        readyAt: event.ai ? event.at : Math.min(event.at + debounceMs, observedAt + maxTypingDelayMs),
      });
      return true;
    },
    flush(_typing?: boolean) {
      const ready: (SpeechWakeEvent & { observedAt: number })[] = [];
      for (const [id, event] of pending) {
        if (now() < event.readyAt) continue;
        pending.delete(id);
        const { readyAt: _readyAt, ...batch } = event;
        ready.push(batch);
      }
      return ready.sort((a, b) => a.seq - b.seq);
    },
    hasPending: () => pending.size > 0,
    clear() { pending.clear(); },
  };
}
