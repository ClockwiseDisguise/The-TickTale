import type { AccountId } from '@ticktale/core';
import type { AiSettingsRecord, AiSettingsRepository } from '@ticktale/accounts';

/** 单进程内存实现；只保存密文，加解密仍由 accounts 服务负责。 */
export function createInMemoryAiSettingsRepository(): AiSettingsRepository {
  const rows = new Map<AccountId, AiSettingsRecord>();

  return {
    async find(accountId) {
      const record = rows.get(accountId);
      return record && { ...record };
    },
    async upsert(record) {
      rows.set(record.accountId, { ...record });
    },
    async delete(accountId) {
      rows.delete(accountId);
    },
  };
}
