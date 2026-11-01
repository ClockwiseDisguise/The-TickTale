import type {
  CharacterPlugin, CharacterRegistry, GameId, RandomSource, RoleId, Team,
} from '@ticktale/core';
import type { RoomKeyHasher, RoomScript } from '../src/index.js';

/**
 * 单元测试只验证凭证语义；Argon2id 参数由宿主注入的真实实现负责。
 * 摘要格式故意可逆，测试借此确认落库的是摘要而非明文。
 */
export function createTestRoomKeyHasher(): RoomKeyHasher {
  return {
    async hash(key) {
      return `test-hash:${key}`;
    },
    async verify(key, encoded) {
      return encoded === `test-hash:${key}`;
    },
  };
}

function stub(id: string, team: Team): CharacterPlugin {
  return { id: id as RoleId, team, hooks: {} };
}

/** 覆盖四类开局座位的最小注册表；官方角色清单仍归 characters 包。 */
export function createTestRegistry(): CharacterRegistry {
  const plugins = [
    stub('washerwoman', 'townsfolk'),
    stub('librarian', 'townsfolk'),
    stub('investigator', 'townsfolk'),
    stub('monk', 'townsfolk'),
    stub('butler', 'outsider'),
    stub('poisoner', 'minion'),
    stub('imp', 'demon'),
  ];
  const byId = new Map(plugins.map((plugin) => [plugin.id, plugin]));
  const actionValue = (plugin: CharacterPlugin, firstNight: boolean): number | undefined =>
    (firstNight ? plugin.firstNightOrder : plugin.order);
  return {
    register: (plugin) => { byId.set(plugin.id, plugin); },
    get: (id) => byId.get(id),
    has: (id) => byId.has(id),
    all: () => [...byId.values()],
    byTeam: (team) => [...byId.values()].filter((plugin) => plugin.team === team),
    byActionValue: (firstNight) => [...byId.values()]
      .filter((plugin) => actionValue(plugin, firstNight) !== undefined)
      .sort((left, right) => actionValue(left, firstNight)! - actionValue(right, firstNight)!),
  };
}

/** 确定性随机源：同一个种子得到同一份洗牌结果。 */
export function createTestRandom(seed = 1): RandomSource {
  let state = seed >>> 0;
  const next = (): number => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
  const int = (minInclusive: number, maxExclusive: number): number =>
    minInclusive + Math.floor(next() * (maxExclusive - minInclusive));
  const shuffle = <T>(items: readonly T[]): readonly T[] => {
    const copy = [...items];
    for (let index = copy.length - 1; index > 0; index -= 1) {
      const other = int(0, index + 1);
      [copy[index], copy[other]] = [copy[other]!, copy[index]!];
    }
    return copy;
  };
  return {
    next,
    int,
    pick: (items) => items[int(0, items.length)]!,
    shuffle,
  };
}

export function createTestGameIds(prefix = 'game'): () => GameId {
  let next = 0;
  return () => `${prefix}-${++next}` as GameId;
}

export const TEST_SCRIPT: RoomScript = {
  id: 'test-script',
  name: '测试剧本',
  roles: ['washerwoman', 'librarian', 'investigator', 'monk', 'butler', 'poisoner', 'imp'] as RoleId[],
  minPlayers: 5,
  maxPlayers: 15,
};
