import type { AiPresetRecord, AiPresetRepository } from '@ticktale/accounts';

/** 预设本身不含凭据；嵌套的能力对象在读写时都与调用方隔离。 */
export function createInMemoryAiPresetRepository(): AiPresetRepository {
  const rows = new Map<string, AiPresetRecord>();

  return {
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
    },
    async update(record) {
      if (!rows.has(record.id)) throw new Error('AI preset does not exist');
      rows.set(record.id, structuredClone(record));
    },
    async delete(id) {
      rows.delete(id);
    },
  };
}
