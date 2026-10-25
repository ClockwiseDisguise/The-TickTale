/**
 * 宿主持久化下来的"按角色"状态。
 *
 * 所有角色共用这一个形状，不按角色扩展子类型：`usesRemaining` 是唯一有
 * 约束的字段（`contract.ts` 只校验它），其余字段随插件自己加，读出来是
 * `unknown`，用之前要自行收窄。
 */
export interface PluginState {
  /** 有限次数角色的剩余次数，键是能力名。 */
  usesRemaining?: Record<string, number>;
  [key: string]: unknown;
}
