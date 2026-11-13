/**
 * 宿主按座位持久化的角色私有状态。
 *
 * 一局里每个座位一份，换角色后沿用同一份、不重开（Architecture.md §11-2）：
 * 旧角色该在 `onAbilityLost` 里清掉自己的键，清理要求幂等。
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

/** Recursive immutable snapshot of JSON-compatible private memory. */
export type DeepReadonly<T> = T extends object ? { readonly [K in keyof T]: DeepReadonly<T[K]> } : T;
export function readonlySnapshot<T>(value: T): DeepReadonly<T> {
  const visited = new WeakSet<object>();
  function freeze(item: unknown): void {
    if (item !== null && typeof item === 'object' && !visited.has(item)) {
      visited.add(item);
      for (const child of Object.values(item)) freeze(child);
      Object.freeze(item);
    }
  }
  const result = structuredClone(value);
  freeze(result);
  return result as DeepReadonly<T>;
}
