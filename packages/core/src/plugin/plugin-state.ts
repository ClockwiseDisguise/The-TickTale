/**
 * 宿主持久化下来的"按角色"状态。
 * 插件想加字段，就扩展这个接口，把自己的字段塞进来。
 */
export interface PluginState {
  /** 有限次数角色的剩余次数，键是能力名。 */
  usesRemaining?: Record<string, number>;
  [key: string]: unknown;
}
