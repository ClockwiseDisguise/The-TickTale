import type { AssetRecordBase, AssetRepository } from '@ticktale/accounts';

/**
 * 装扮素材内存仓库：素材本体不入账号；启停由 disabledAt 表达，删除为物理删除。
 * label 用于拼接与数据库实现一致的重复/不存在错误文案。
 */
export function createInMemoryAssetRepository<T extends AssetRecordBase>(label: string): AssetRepository<T> {
  const rows = new Map<string, T>();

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
      if (rows.has(record.id)) throw new Error(`${label} already exists`);
      rows.set(record.id, { ...record });
    },
    async update(record) {
      if (!rows.has(record.id)) throw new Error(`${label} does not exist`);
      rows.set(record.id, { ...record });
    },
    async delete(id) {
      rows.delete(id);
    },
  };
}
