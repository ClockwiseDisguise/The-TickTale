import type { CardBackRecord, CardBackRepository } from '@ticktale/accounts';

/** 素材本体不入账号；启停由 disabledAt 表达，删除为物理删除。 */
export function createInMemoryCardBackRepository(): CardBackRepository {
  const rows = new Map<string, CardBackRecord>();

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
      if (rows.has(record.id)) throw new Error('card back already exists');
      rows.set(record.id, { ...record });
    },
    async update(record) {
      if (!rows.has(record.id)) throw new Error('card back does not exist');
      rows.set(record.id, { ...record });
    },
    async delete(id) {
      rows.delete(id);
    },
  };
}
