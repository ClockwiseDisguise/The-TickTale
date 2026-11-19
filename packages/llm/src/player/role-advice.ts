import type { AbortSignalLike } from '../client/chat-completion.js';
import type { PlayerRoleAdvice, PlayerRoleAdviceLoader, PlayerRoleAdviceQuery } from './types.js';

const runtime = globalThis as unknown as {
  AbortController: new () => { signal: AbortSignalLike; abort(): void };
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(timer: unknown): void;
};

/** A source may ignore cancellation. Bound the seat's wait and detach it from any shared load. */
export async function loadSpeechAdvice(loader: PlayerRoleAdviceLoader, queries: readonly PlayerRoleAdviceQuery[],
  signal: AbortSignalLike, deadline: number, now: () => number): Promise<PlayerRoleAdvice[]> {
  if (!queries.length || signal.aborted || now() >= deadline) return [];
  const deadlineAt = Math.min(deadline, now() + 1200);
  const controller = new runtime.AbortController();
  const cancel = () => controller.abort();
  let timer: unknown;
  try {
    const stopped = new Promise<readonly PlayerRoleAdvice[]>(resolve => {
      controller.signal.addEventListener!('abort', () => resolve([]), { once: true });
      signal.addEventListener?.('abort', cancel, { once: true });
      timer = runtime.setTimeout(cancel, Math.max(1, deadlineAt - now()));
    });
    const request = queries.map(q => ({ roleId: q.roleId, kind: q.kind }));
    const loaded = await Promise.race([stopped, loader(request, { signal: controller.signal, deadlineAt })]);
    if (signal.aborted || now() >= deadlineAt || !Array.isArray(loaded)) return [];
    return queries.flatMap(q => {
      const row = loaded.find(r => r?.roleId === q.roleId && r.kind === q.kind);
      return Array.isArray(row?.paragraphs) ? [{ ...q, paragraphs: row.paragraphs.filter((p: unknown): p is string => typeof p === 'string') }] : [];
    });
  } catch { return []; }
  finally { runtime.clearTimeout(timer); signal.removeEventListener?.('abort', cancel); }
}

function sentences(paragraphs: readonly string[]) {
  const output = new Set<string>();
  for (const paragraph of paragraphs) {
    const content = paragraph.replace(/^(?:如果|当|要|作为|以下)[^。！？!?\n]{0,100}?(?:以下|如下)(?:几点|建议|技巧|提示)?[：:]\s*/u, '');
    for (const match of content.matchAll(/[^。！？!?\n]+(?:[。！？!?]+[”」』’]?|(?=\n|$))/gu)) {
      const sentence = match[0].trim();
      if (sentence.length <= 600 && /[。！？!?][”」』’]?$/u.test(sentence) && !/https?:\/\/|以下几点[：:]/iu.test(sentence)) output.add(sentence);
    }
  }
  return [...output];
}

/** Budget the serialized field, including its label. Give each target a sentence before adding depth. */
export function fitRoleAdvice(rows: readonly PlayerRoleAdvice[], available: number) {
  const limit = Math.min(600, available);
  const groups = rows.map(({ roleId, kind, paragraphs }) => ({ entry: { roleId, kind, paragraphs: [] as string[] }, pending: sentences(paragraphs) }));
  const entries = () => groups.map(g => g.entry).filter(entry => entry.paragraphs.length);
  const depth = groups.reduce((n, group) => Math.max(n, group.pending.length), 0);
  for (let i = 0; i < depth; i++) {
    for (const { entry, pending } of groups) {
      const sentence = pending[i];
      if (!sentence) continue;
      entry.paragraphs.push(sentence);
      if (JSON.stringify({ roleAdvice: entries() }).length > limit) entry.paragraphs.pop();
    }
  }
  return entries();
}
