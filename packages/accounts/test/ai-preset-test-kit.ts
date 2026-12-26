import type { AiPresetRecord, AiPresetRepository } from '../src/index.js';

export function createAiPresetTestRepository(initial: readonly AiPresetRecord[] = []) {
  const rows = new Map(initial.map((entry) => [entry.id, entry]));
  const versions = new Map(initial.map(entry => [entry.id, 1]));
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
      versions.set(entry.id, 1);
    },
    async findVersioned(id) {
      const record = rows.get(id);
      return record && { record: structuredClone(record), rowVersion: versions.get(id)! };
    },
    async patch(id, expected, patch, at) {
      const current = rows.get(id);
      if (!current || versions.get(id) !== expected) return undefined;
      const bump = patch.cleanup || patch.baseUrl !== undefined && patch.baseUrl !== current.baseUrl;
      const revision = current.revision + (bump ? 1 : 0);
      if (!Number.isSafeInteger(revision) || !Number.isSafeInteger(expected + 1)) throw new Error('preset version exhausted');
      const { docsUrl, capabilities, ...base } = current;
      const docs = patch.docsUrl === undefined ? docsUrl : patch.docsUrl;
      const caps = patch.capabilities === undefined ? capabilities : patch.capabilities;
      const record: AiPresetRecord = {
        ...base, name: patch.name ?? current.name, baseUrl: patch.baseUrl ?? current.baseUrl,
        ...(docs == null ? {} : { docsUrl: docs }), ...(caps == null ? {} : { capabilities: caps }),
        disabledAt: patch.disabledAt === undefined ? current.disabledAt : patch.disabledAt,
        revision, updatedAt: Math.max(current.updatedAt, at),
      };
      rows.set(id, structuredClone(record));
      versions.set(id, expected + 1);
      return structuredClone(record);
    },
    async delete(id, expected) {
      if (versions.get(id) !== expected) return undefined;
      const record = rows.get(id);
      versions.delete(id);
      rows.delete(id);
      return record;
    },
  };
  return { repository, rows };
}
