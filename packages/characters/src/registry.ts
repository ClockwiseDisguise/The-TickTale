import {
  assertCharacterContracts,
  type CharacterPlugin,
  type CharacterRegistry,
  type RegisteredCharacterPlugin,
  type RoleId,
  type Team,
} from '@ticktale/core';

/**
 * 通用注册表实现：宿主夜间运行时只按接口消费（plugin-registry.ts），
 * 这里给出正式实现；角色声明处的私有状态在进入 Map 时抹除为
 * `RegisteredCharacterPlugin`（plugin-state.ts 的异构约定）。
 */
export function createCharacterRegistry(
  plugins: readonly CharacterPlugin[] = [],
): CharacterRegistry {
  const byId = new Map<RoleId, RegisteredCharacterPlugin>(
    plugins.map((plugin) => [plugin.id, plugin as RegisteredCharacterPlugin]),
  );

  const actionValue = (
    plugin: RegisteredCharacterPlugin,
    firstNight: boolean,
  ): number | undefined => (firstNight ? plugin.firstNightOrder : plugin.order);

  return {
    register: (plugin) => {
      byId.set(plugin.id, plugin);
    },
    get: (id) => byId.get(id),
    has: (id) => byId.has(id),
    all: () => [...byId.values()],
    byTeam: (team: Team) => [...byId.values()].filter((plugin) => plugin.team === team),
    byActionValue: (firstNight) =>
      [...byId.values()]
        .filter((plugin) => actionValue(plugin, firstNight) !== undefined)
        .sort(
          (a, b) =>
            actionValue(a, firstNight)! - actionValue(b, firstNight)!,
        ),
  };
}

/**
 * 官方角色静态清单。随角色逐批落地：每个角色一个文件，按阵营归入
 * townsfolk / outsiders / minions / demons / travelers / fabled 目录后，
 * 在此聚合。空的清单是合法起点——注册表与契约测试先于首个角色就位。
 */
export const officialCharacters: readonly CharacterPlugin[] = Object.freeze([]);

/**
 * 官方角色注册表。官方集合是封闭清单，构造时整表过契约校验：
 * id 重复、夜槽位冲突（order / firstNightOrder）这类跨角色问题在
 * 组合根拿到注册表之前就暴露，而不是等到第一次夜晚调度。
 */
export function createOfficialRegistry(): CharacterRegistry {
  assertCharacterContracts(officialCharacters);
  return createCharacterRegistry(officialCharacters);
}
