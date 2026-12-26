import type { AiPresetRecord, AiPresetRepository } from '@ticktale/accounts';

/** 预设本身不含凭据；嵌套的能力对象在读写时都与调用方隔离。 */
export function createInMemoryAiPresetRepository(): AiPresetRepository & {
  snapshot(id: string): AiPresetRecord | undefined;
} {
  const rows = new Map<string, AiPresetRecord>();
  const versions = new Map<string, number>();

  return {
    snapshot(id) {
      const record = rows.get(id);
      return record && structuredClone(record);
    },
    async list(includeDisabled) {
      return [...rows.values()]
        .filter((record) => includeDisabled || record.disabledAt === null)
        .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
        .map((record) => structuredClone(record));
    },
    async find(id) {
      const record = rows.get(id);
      return record && structuredClone(record);
    },
    async insert(record) {
      if (rows.has(record.id)) throw new Error('AI preset already exists');
      rows.set(record.id, structuredClone(record));
      versions.set(record.id, 1);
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
}
