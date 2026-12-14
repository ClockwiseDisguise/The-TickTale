import type { AccountId } from '@ticktale/core';
import { AccountError } from '../errors.js';
import type {
  AdmissionPlugin, AdmissionPluginDescriptor, AdmissionPluginState, AdmissionPluginStateRepository,
} from './ports.js';
import type { AdmissionRegistry } from './registry.js';

export interface AdmissionPluginStatus {
  readonly descriptor: AdmissionPluginDescriptor;
  readonly enabled: boolean;
  readonly updatedAt: number | null;
  readonly updatedBy: AccountId | null;
}

export interface AdmissionSettings {
  /** 白名单内全部插件与启停状态（后台列表用）。 */
  list(): Promise<readonly AdmissionPluginStatus[]>;
  /** 生效插件（白名单 ∩ 启用），供 /api/config 与注册判空。 */
  effective(): Promise<readonly AdmissionPlugin[]>;
  /** 白名单外或已禁用都返回 undefined。 */
  resolve(pluginId: string): Promise<AdmissionPlugin | undefined>;
  /** 白名单外抛 admission-plugin-not-found；重复设置幂等。 */
  setEnabled(pluginId: string, enabled: boolean, actorId: AccountId): Promise<AdmissionPluginStatus>;
}

/**
 * 启停状态叠在静态注册表之上：注册表是上界，状态仓库只回答「这个 id 现在是否被显式禁用」。
 * 状态行读不到时不能退化成「全部启用」，否则一次存储故障会把已被关闭的通道重新打开。
 */
export function createAdmissionSettings(deps: {
  readonly registry: AdmissionRegistry;
  readonly states: AdmissionPluginStateRepository;
  readonly now: () => number;
}): AdmissionSettings {
  async function readStates(): Promise<Map<string, AdmissionPluginState>> {
    const rows = await deps.states.list();
    return new Map(rows.map((row) => [row.pluginId, row]));
  }

  return {
    async list() {
      const states = await readStates();
      // 只遍历注册表：白名单外的状态行不参与任何判定，移出白名单再加回才会沿用旧禁用状态。
      return deps.registry.list().map((plugin) => statusOf(plugin, states.get(plugin.descriptor.id)));
    },

    async effective() {
      const states = await readStates();
      return deps.registry.list().filter((plugin) => isEnabled(states.get(plugin.descriptor.id)));
    },

    async resolve(pluginId) {
      const plugin = deps.registry.get(pluginId);
      // 白名单外视同不存在，结论与状态无关，不必为此读一次状态仓库。
      if (!plugin) return undefined;
      const states = await readStates();
      return isEnabled(states.get(pluginId)) ? plugin : undefined;
    },

    async setEnabled(pluginId, enabled, actorId) {
      const plugin = deps.registry.get(pluginId);
      if (!plugin) throw new AccountError('admission-plugin-not-found', 'admission plugin is not available');
      // 幂等落在仓库的 upsert 上：重复写入同一状态只刷新审计列，不会多出第二条状态行。
      const state = await deps.states.set(pluginId, enabled, actorId, deps.now());
      return statusOf(plugin, state);
    },
  };
}

/** 没有状态行即启用；只有显式禁用才写 disabled_at。 */
function isEnabled(state: AdmissionPluginState | undefined): boolean {
  return state === undefined || state.disabledAt === null;
}

function statusOf(plugin: AdmissionPlugin, state: AdmissionPluginState | undefined): AdmissionPluginStatus {
  return {
    descriptor: plugin.descriptor,
    enabled: isEnabled(state),
    updatedAt: state?.updatedAt ?? null,
    updatedBy: state?.updatedBy ?? null,
  };
}
