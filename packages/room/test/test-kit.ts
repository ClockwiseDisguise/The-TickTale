import { RoomError } from '../src/index.js';
import { slayer, gossip, juggler, artist, savant, fisherman, philosopher, virgin, moonchild, klutz, drunk, butler, saint } from '../../characters/src/index.js';
import type {
  AccountId, CharacterPlugin, CharacterRegistry, GameId, RandomSource, RoleId, RoomId,
} from '@ticktale/core';
import type { CreateRoomInput, RoomActor, RoomKeyHasher, RoomManager, RoomOperation, RoomRolePreset, RoomScript, RoomStartConfiguration, StartGameResult } from '../src/index.js';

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

/**
 * 房间协议测试复用官方角色的公开白天声明，能力钩子和夜间排期保持为空。
 * 测试替换角色钩子时默认保留声明；传入 dayAbilities 可显式覆盖该元数据。
 */
export function createTestRegistry(): CharacterRegistry {
  const plugins: CharacterPlugin[] = [
    { id: 'washerwoman', team: 'townsfolk', hooks: {} },
    { id: 'librarian', team: 'townsfolk', hooks: {} },
    { id: 'investigator', team: 'townsfolk', hooks: {} },
    { id: 'monk', team: 'townsfolk', hooks: {} },
    { id: 'poisoner', team: 'minion', hooks: {} },
    { id: 'imp', team: 'demon', hooks: {} },
    ...[slayer, gossip, juggler, artist, savant, fisherman, philosopher, virgin, moonchild, klutz, drunk, butler, saint]
      .map(({id, team, dayAbilities}) => ({ id, team, ...(dayAbilities ? {dayAbilities} : {}), hooks: {} })),
  ];
  const byId = new Map(plugins.map((plugin) => [plugin.id, plugin]));
  const actionValue = (plugin: CharacterPlugin, firstNight: boolean): number | undefined =>
    (firstNight ? plugin.firstNightOrder : plugin.order);
  return {
    register: (plugin) => {
      const dayAbilities = byId.get(plugin.id)?.dayAbilities;
      byId.set(plugin.id, { ...(dayAbilities ? {dayAbilities} : {}), ...plugin });
    },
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

/** 建房即由创建者担任真人说书人。 */
export async function createHumanRoom(manager: RoomManager, actor: RoomActor, input: CreateRoomInput) {
  return manager.create(actor, input);
}

const testDrafts = new WeakMap<RoomManager, Map<RoomId, RoomRolePreset[]>>();

/** Local test draft; configuration reaches the runtime only through startGame. */
export function setTestPreset(manager: RoomManager, roomId: RoomId, seat: number, role: RoleId) {
  let rooms = testDrafts.get(manager);
  if (!rooms) { rooms = new Map(); testDrafts.set(manager, rooms); }
  const presets = rooms.get(roomId) ?? [];
  rooms.set(roomId, [...presets.filter(preset => preset.seat !== seat), { seat, role }]);
}

export function startTestGame(manager: RoomManager, roomId: RoomId, actorId: AccountId, configuration?: RoomStartConfiguration): RoomOperation<StartGameResult> {
  const operation = manager.getSetup(roomId, actorId).then(setup => {
    if (!setup.script) throw new RoomError('invalid-game-setup', 'select a script');
    return manager.startGame(roomId, actorId, configuration ?? {
      seatCount: setup.seatCount, script: setup.script, times: setup.times,
      rolePresets: testDrafts.get(manager)?.get(roomId) ?? [],
    });
  });
  const accepted = operation.then(value => value.accepted);
  const completed = operation.then(value => value.completed);
  void accepted.catch(() => {});
  void completed.catch(() => {});
  return { accepted, completed };
}

/** Fresh five-seat setup; callers retain their own game identity. */
export function createFiveSeatStartRequest(gameId: GameId) {
  return {
    gameId,
    script: {
      roles: ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'] as const,
      minPlayers: 5,
      maxPlayers: 5,
    },
    seats: [
      { seat: 1, role: 'washerwoman' },
      { seat: 2, role: 'librarian' },
      { seat: 3, role: 'investigator' },
      { seat: 4, role: 'poisoner' },
      { seat: 5, role: 'imp' },
    ] as const,
    options: { spectatorVisibility: 'public' as const },
  };
}
