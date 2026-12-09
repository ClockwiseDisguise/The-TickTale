import type { AiPresetRecord, AiPresetRepository } from '../src/index.js';

export function createAiPresetTestRepository(initial: readonly AiPresetRecord[] = []) {
  const rows = new Map(initial.map((entry) => [entry.id, entry]));
  const repository: AiPresetRepository = {
    async list(includeDisabled) {
      return [...rows.values()]
        .filter((entry) => includeDisabled || entry.disabledAt === null)
        .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
        .map((entry) => ({ ...entry }));
    },
    async find(id) {
      const entry = rows.get(id);
      return entry && { ...entry };
    },
    async insert(entry) {
      rows.set(entry.id, { ...entry });
    },
    async update(entry) {
      rows.set(entry.id, { ...entry });
    },
    async delete(id) {
      rows.delete(id);
    },
  };
  return { repository, rows };
}
