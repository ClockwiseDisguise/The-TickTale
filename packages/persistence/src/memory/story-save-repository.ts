import { MAX_UNFINISHED_STORY_SAVES, type StorySave, type StorySaveRepository } from '../story-save.js';

export function createInMemoryStorySaveRepository(): StorySaveRepository {
  const owners = new Map<string, Map<string, StorySave>>();
  return {
    async list(ownerId, limit) {
      const saves = Array.from(owners.get(ownerId)?.values() ?? []);
      return structuredClone(saves.sort((a, b) => b.updatedAt - a.updatedAt || b.id.localeCompare(a.id)).slice(0, limit));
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
