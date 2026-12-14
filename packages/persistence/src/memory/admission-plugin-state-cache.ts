import type { AdmissionPluginState, AdmissionPluginStateRepository } from '@ticktale/accounts';

/**
 * 读内存、写穿透的装饰器：请求期只读进程内快照，底层仓库只负责重启后恢复状态。
 * 状态表只有白名单内几个插件，公开的 /api/config 与注册链路每次请求都读它没有意义。
 * 代价是多实例部署时各实例快照互不可见，切换需要网关或共享缓存层再协调。
 */
export function createCachedAdmissionPluginStateRepository(
  inner: AdmissionPluginStateRepository,
): AdmissionPluginStateRepository {
  let rows: Map<string, AdmissionPluginState> | null = null;
  let loading: Promise<Map<string, AdmissionPluginState>> | null = null;
  let stale = false;

  async function read(): Promise<Map<string, AdmissionPluginState>> {
    while (!rows) {
      if (!loading) {
        stale = false;
        loading = inner.list()
          .then((list) => new Map(list.map((row) => [row.pluginId, { ...row }])))
          .finally(() => { loading = null; });
      }
      const snapshot = await loading;
      // 加载期间本进程写过状态，这份快照可能早于那次写入，丢弃它重新加载。
      if (!stale) rows = snapshot;
    }
    return rows;
  }

  return {
    async list() {
      const snapshot = await read();
      return [...snapshot.values()].sort((a, b) => a.pluginId.localeCompare(b.pluginId)).map((row) => ({ ...row }));
    },
    async set(pluginId, enabled, updatedBy, now) {
      // 先落库再改内存：写失败时内存不能领先于数据库，否则重启后状态会回退。
      const state = await inner.set(pluginId, enabled, updatedBy, now);
      if (rows) rows.set(state.pluginId, { ...state });
      else stale = true;
      return { ...state };
    },
  };
}
