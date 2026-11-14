import type { AiPresetRecord, AiPresetRepository } from '@ticktale/accounts';

/** 预设本身不含凭据；仓库只保存管理员输入的展示名与地址。 */
export function createInMemoryAiPresetRepository(): AiPresetRepository {
  const rows = new Map<string, AiPresetRecord>();

  return {
    async list(includeDisabled) {
      return [...rows.values()]
        .filter((record) => includeDisabled || record.disabledAt === null)
        .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
        .map((record) => ({ ...record }));
    },
    async find(id) {
      const record = rows.get(id);
      return record && { ...record };
    },
    async insert(record) {
      if (rows.has(record.id)) throw new Error('AI preset already exists');
      rows.set(record.id, { ...record });
    },
    async update(record) {
      if (!rows.has(record.id)) throw new Error('AI preset does not exist');
      rows.set(record.id, { ...record });
    },
    async delete(id) {
      rows.delete(id);
    },
  };
}
