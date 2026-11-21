import {
  JOURNAL_HISTORY_PAGE_BYTES, JOURNAL_HISTORY_PAGE_SIZE, journalEntryBytes, journalEntrySchema, type JournalEntry,
} from '@ticktale/core';

/** 仓库按查询上限多取一条判断 hasMore，页大小在此统一钳制。 */
export function journalPageSize(limit: number): number {
  return Math.min(Math.max(1, Math.trunc(limit)), JOURNAL_HISTORY_PAGE_SIZE);
}

/** 候选须已按 seq 升序；只校验进入本页的条目，按条数与字节预算截断。 */
export function journalPage(candidates: readonly unknown[], limit: number): {
  entries: JournalEntry[];
  hasMore: boolean;
} {
  const bounded = journalPageSize(limit);
  const entries: JournalEntry[] = [];
  let bytes = 0;
  for (const candidate of candidates) {
    if (entries.length >= bounded) return { entries, hasMore: true };
    const entry = journalEntrySchema.parse(candidate);
    const size = journalEntryBytes(entry);
    if (entries.length > 0 && bytes + size > JOURNAL_HISTORY_PAGE_BYTES) return { entries, hasMore: true };
    entries.push(entry);
    bytes += size;
  }
  return { entries, hasMore: false };
}