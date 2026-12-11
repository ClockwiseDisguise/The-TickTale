import type { AdmissionPluginState, AdmissionPluginStateRepository } from '@ticktale/accounts';

/** 与迁移 0031 的 plugin_id CHECK 同一条正则：PostgreSQL 靠约束拒绝，内存实现没有约束兜底，必须自己拒绝。 */
const PLUGIN_ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,63}$/;

/** 单进程内存实现：状态只在进程内，重启即回到「没有状态行 = 全部启用」，这是 memory 模式的既定语义。 */
export function createInMemoryAdmissionPluginStateRepository(): AdmissionPluginStateRepository {
  const rows = new Map<string, AdmissionPluginState>();

  return {
    async list() {
      // 顺序与 PostgreSQL 适配器对齐，两种存储对同一份状态给出同样的列表。
      return [...rows.values()].sort((a, b) => a.pluginId.localeCompare(b.pluginId)).map(row => ({ ...row }));
    },
    async set(pluginId, enabled, updatedBy, now) {
      // 与 PostgreSQL 的 CHECK 约束同一边界：非法入参在两种存储下都抛错，disabled_at 与 updated_at 共用 now 的取值范围。
      if (!PLUGIN_ID_PATTERN.test(pluginId)) throw new Error(`invalid admission plugin id: ${pluginId}`);
      if (!Number.isInteger(now) || now < 0 || now > Number.MAX_SAFE_INTEGER) {
        throw new Error(`unsafe admission plugin state timestamp: ${now}`);
      }
      // 幂等落在按 pluginId 覆盖上：重复设置同一状态只刷新审计列，不会多出第二行。
      const state: AdmissionPluginState = { pluginId, disabledAt: enabled ? null : now, updatedAt: now, updatedBy };
      rows.set(pluginId, state);
      return { ...state };
    },
  };
}
