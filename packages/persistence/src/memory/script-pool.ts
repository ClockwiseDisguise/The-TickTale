import {
  checkAction, checkPublish, collectCopy, type CustomScriptRecord, type PoolEntry,
  type PublishedScript, type ReportReason, type ScriptPoolRepository,
} from '@ticktale/accounts';
import type { AccountId } from '@ticktale/core';

export function createMemoryScriptPool(
  heldScripts: (id: AccountId) => CustomScriptRecord[],
  add: (script: CustomScriptRecord) => void,
) {
  const entries = new Map<string, PublishedScript>();
  const collectors = new Map<string, Set<AccountId>>();
  const reports = new Map<string, Map<AccountId, ReportReason>>();
  const bySource = (owner: AccountId, sourceId: string) =>
    [...entries.values()].find(item => item.publisherId === owner && item.sourceId === sourceId);
  const pool: ScriptPoolRepository = {
    async list(viewer, query) {
      const held = viewer ? heldScripts(viewer.id) : [];
      const needle = query.q?.toLowerCase() ?? '';
      const items: PoolEntry[] = [];
      for (const entry of entries.values()) {
        const { id, revision, publishedAt, description, snapshot } = entry;
        const mine = viewer?.id === entry.publisherId;
        const flags = reports.get(id);
        if (entry.status !== 'published' || (query.scope === 'mine' && !mine)
          || (query.scope === 'reported' && (!viewer?.admin || !flags?.size))
          || (query.role && !snapshot.roles.includes(query.role))
          || (query.players && !snapshot.playable.includes(query.players))
          || (needle && ![snapshot.name, snapshot.publisher, snapshot.author].some(s => s.toLowerCase().includes(needle)))) continue;
        const reasons: PoolEntry['reports'] = {};
        if (viewer?.admin && flags) for (const reason of flags.values()) reasons[reason] = (reasons[reason] ?? 0) + 1;
        items.push({
          id, revision, description, publishedAt, snapshot: structuredClone(snapshot), mine,
          collections: collectors.get(id)?.size ?? 0,
          collected: held.some(s => s.origin?.publicationId === id && s.origin.revision === revision),
          reported: !!viewer && !!flags?.has(viewer.id),
          ...(viewer?.admin && { reports: reasons }),
        });
      }
      items.sort((a, b) => (query.sort === 'popular' ? b.collections - a.collections : 0)
        || b.publishedAt - a.publishedAt || b.id.localeCompare(a.id));
      const end = query.offset + query.limit;
      return { items: items.slice(query.offset, end), more: items.length > end };
    },
    async publish(input) {
      const { publisherId, sourceId } = input.entry;
      const current = bySource(publisherId, sourceId);
      const source = heldScripts(publisherId).find(s => s.id === sourceId);
      const count = [...entries.values()].filter(e => e.publisherId === publisherId && e.status === 'published').length;
      const result = checkPublish(input, source, current, count);
      if (result !== 'ok') return result;
      const id = current?.id ?? input.entry.id;
      entries.set(id, structuredClone({ ...input.entry, id }));
      return 'ok';
    },
    async act(viewer, action) {
      const entry = entries.get(action.id);
      if (!entry) return 'missing';
      const result = checkAction(viewer, action, entry);
      if (result !== 'ok') return result;
      const { id, revision } = entry;
      if (action.action === 'collect') {
        const held = heldScripts(viewer.id);
        if (held.some(s => s.origin?.publicationId === id && s.origin.revision === revision)) return 'ok';
        if (held.length >= action.limit) return 'library-full';
        add(collectCopy(entry, viewer.id, action.copyId, action.now));
        const users = collectors.get(id) ?? new Set<AccountId>();
        users.add(viewer.id);
        collectors.set(id, users);
      } else if (action.action === 'report') {
        const flags = reports.get(id) ?? new Map<AccountId, ReportReason>();
        flags.set(viewer.id, action.reason);
        reports.set(id, flags);
      } else if (action.action === 'dismiss') {
        reports.delete(id);
      } else {
        entry.status = action.action === 'withdraw' ? 'withdrawn' : 'removed';
      }
      return 'ok';
    },
  };
  return { pool, bySource };
}
