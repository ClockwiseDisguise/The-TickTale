import type { RecordsPage } from '@ticktale/accounts';

export function recordPageSize(limit: number, max: number): number {
  return Number.isFinite(limit) ? Math.max(1, Math.min(max, Math.trunc(limit))) : max;
}

export function recordsPage<T, Cursor>(
  rows: readonly T[], limit: number, cursorOf: (row: T) => Cursor,
): RecordsPage<T, Cursor> {
  const items = rows.slice(0, limit);
  return { items, nextCursor: rows.length > limit ? cursorOf(items[limit - 1]!) : null };
}

/** 与 PostgreSQL 的 "C" 字符顺序一致。 */
export function compareRecordIds(left: string, right: string): number {
  return Buffer.compare(Buffer.from(left), Buffer.from(right));
}
