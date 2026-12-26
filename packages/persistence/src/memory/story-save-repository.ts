import { MAX_UNFINISHED_STORY_SAVES, type AdminStorySave, type StorySave, type StorySaveRepository } from '../story-save.js';

export function createInMemoryStorySaveRepository(): StorySaveRepository {
  const owners = new Map<string, Map<string, StorySave>>();
  const demoHints = new Set<string>();
  return {
    async claimDemoHint(ownerId) {
      if (demoHints.has(ownerId)) return false;
      demoHints.add(ownerId);
      return true;
    },
    async list(ownerId, limit) {
      const saves = Array.from(owners.get(ownerId)?.values() ?? []);
      return structuredClone(saves.sort((a, b) => b.updatedAt - a.updatedAt || b.id.localeCompare(a.id)).slice(0, limit));
    },
    async listForAdmin({ query, status, limit, offset }, findOwner) {
      const needle = query?.toLowerCase();
      const rows: AdminStorySave[] = [];
      for (const [ownerId, saves] of owners) {
        const owner = await findOwner(ownerId);
        if (!owner) continue;
        const { username, displayName } = owner;
        if (needle?.startsWith('@') && username !== needle.slice(1)) continue;
        for (const { id, name, createdAt, updatedAt, finished, data } of saves.values()) {
          if (status && finished !== (status === 'finished')) continue;
          const { scriptName, phase, seatCount, gameId } = data as AdminStorySave;
          if (needle && !needle.startsWith('@') && ![username, displayName, ownerId, name, scriptName].some(value => value?.toLowerCase().includes(needle))) continue;
          rows.push({ ownerId, username, displayName, id, name, createdAt, updatedAt, finished, phase, seatCount,
            scriptName, gameId: phase === '准备中' ? null : gameId });
        }
      }
      rows.sort((a, b) => b.updatedAt - a.updatedAt || b.id.localeCompare(a.id) || b.ownerId.localeCompare(a.ownerId));
      return { total: rows.length, owners: new Set(rows.map(row => row.ownerId)).size, items: rows.slice(offset, offset + limit) };
    },
    async put(ownerId, save, expectedVersion) {
      const saves = owners.get(ownerId) ?? new Map<string, StorySave>();
      const current = saves.get(save.id);
      if ((current?.version ?? 0) !== expectedVersion || save.version !== expectedVersion + 1) return 'conflict';
      if (!save.finished && (!current || current.finished)) {
        const unfinished = Array.from(saves.values()).filter(item => !item.finished);
        if (unfinished.length >= MAX_UNFINISHED_STORY_SAVES) return 'limit';
      }
      saves.set(save.id, structuredClone(save));
      owners.set(ownerId, saves);
      return 'saved';
    },
    async remove(ownerId, id, expectedVersion) {
      const saves = owners.get(ownerId);
      if (!saves || saves.get(id)?.version !== expectedVersion) return false;
      saves.delete(id);
      if (saves.size === 0) owners.delete(ownerId);
      return true;
    },
  };
}
