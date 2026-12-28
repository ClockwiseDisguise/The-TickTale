import { createHumanRoom } from './test-kit.js';
import { alchemist } from '../../characters/src/townsfolk/alchemist.js';
import type {
  AccountId, CharacterPlugin, CharacterRegistry, RandomSource, RoleId, RoomId,
} from '@ticktale/core';
import { describe, expect, it } from 'vitest';
import {
  createInMemoryJoinThrottle, createInMemoryRoomRepository, createRoomManager,
} from '../src/index.js';
import type {
  Room, RoomActor, RoomManagerDeps, RoomRolePreset, RoomScript,
} from '../src/index.js';
import { startSeats, randomRolePresets, roomConfigurationView } from '../src/preparation.js';
import {
  createTestGameIds, createTestRandom, createTestRegistry, createTestRoomKeyHasher,
} from './test-kit.js';

const KEY = 'Night-26';
const host: RoomActor = { accountId: 'host' as AccountId, displayName: '说书人' };
const players: readonly RoomActor[] = [
  { accountId: 'p1' as AccountId, displayName: '一号' },
  { accountId: 'p2' as AccountId, displayName: '二号' },
  { accountId: 'p3' as AccountId, displayName: '三号' },
  { accountId: 'p4' as AccountId, displayName: '四号' },
  { accountId: 'p5' as AccountId, displayName: '五号' },
  { accountId: 'p6' as AccountId, displayName: '六号' },
];

const PROMPT = '酒鬼伪装';

/** 只声明一个 requirement 的假酒鬼：发牌时按预选交付认知身份。 */
const drunk: CharacterPlugin = {
  id: 'drunk' as RoleId,
  team: 'outsider',
  hooks: {
    onSetup: (ctx) => {
      const disguise = ctx.setup.choices.disguise;
      if (disguise === undefined) throw new Error('disguise must be chosen before dealing');
      return { role: disguise, alignment: ctx.self.alignment };
    },
  },
  setup: {
    requirements: [
      {
        id: 'disguise',
        kind: 'role',
        prompt: PROMPT,
        candidates: (view) => {
          const townsfolk = view.registry.byTeam('townsfolk').map((plugin) => plugin.id);
          const inPlay = new Set(view.seats.map((seat) => seat.role));
          const absent = townsfolk.filter((id) => !inPlay.has(id));
          return absent.length > 0 ? absent : townsfolk;
        },
      },
    ],
  },
};

const marionette: CharacterPlugin = {
  id: 'marionette' as RoleId,
  team: 'minion',
  hooks: {},
  setup: { rules: ['demon-neighbor'] },
};

function choiceRegistry(): CharacterRegistry {
  const registry = createTestRegistry();
  registry.register(drunk);
  registry.register(marionette);
  return registry;
}

const CHOICE_SCRIPT: RoomScript = {
  id: 'choice-script',
  name: '选择测试',
  roles: [
    'washerwoman', 'librarian', 'investigator', 'monk', 'drunk', 'poisoner', 'imp',
  ] as RoleId[],
  minPlayers: 5,
  maxPlayers: 15,
};

/** 只有提线木偶一名爪牙，随机分发必须处理 demon-neighbor。 */
const NEIGHBOR_SCRIPT: RoomScript = {
  ...CHOICE_SCRIPT,
  id: 'neighbor-script',
  roles: [
    'washerwoman', 'librarian', 'investigator', 'monk', 'drunk', 'marionette', 'imp',
  ] as RoleId[],
};

const DEFAULT_ROLES: readonly RoleId[] = [
  'drunk', 'washerwoman', 'librarian', 'investigator', 'poisoner', 'imp',
];

function kit(overrides: Partial<RoomManagerDeps> = {}) {
  const repository = createInMemoryRoomRepository();
  const registry = overrides.registry ?? choiceRegistry();
  const manager = createRoomManager({
    repository,
    now: () => 1000,
    roomId: () => '100001' as RoomId,
    keys: createTestRoomKeyHasher(),
    joinThrottle: createInMemoryJoinThrottle(),
    registry,
    random: createTestRandom(7),
    gameId: createTestGameIds(),
    ...overrides,
  });
  return { manager, repository, registry };
}

interface PrepareOptions {
  readonly script?: RoomScript;
  readonly presets?: readonly RoleId[];
  readonly deps?: Partial<RoomManagerDeps>;
}

async function prepare(options: PrepareOptions = {}) {
  const { manager, registry } = kit({ registry: choiceRegistry(), ...options.deps });
  const room = await createHumanRoom(manager, host, { title: '准备间', roomKey: KEY, seatCount: 6 });
  for (const [index, player] of players.entries()) {
    await manager.join(room.id, player, KEY);
    await manager.sit(room.id, player.accountId, index + 1);
  }
  const script = options.script ?? CHOICE_SCRIPT;
  await manager.setScript(room.id, host.accountId, script);
  const configuration = { seatCount: 6, script, times: (await manager.getSetup(room.id, host.accountId)).times,
    rolePresets: (options.presets ?? DEFAULT_ROLES).map((role, i) => ({ seat: i + 1, role, choices: {} as Record<string, RoleId> })) };
  return { manager, registry, roomId: room.id, configuration };
}

function isAdjacent(left: number, right: number, count: number) {
  const distance = Math.abs(left - right);
  return distance === 1 || distance === count - 1;
}

describe('final setup configuration', () => {
  it('exposes the prepared Alchemist Godfather adjustment and accepts its resolved composition', () => {
    const registry = choiceRegistry();
    registry.register(alchemist);
    registry.register({ id: 'godfather', team: 'minion', hooks: {}, setup: { outsiderDelta: [-1, 1] } });
    const room = craftRoom({ seat: 1, role: 'alchemist', choices: { ability: 'godfather' } });
    room.script = { ...CHOICE_SCRIPT, roles: [...CHOICE_SCRIPT.roles, 'alchemist', 'godfather'] };
    const pending = roomConfigurationView(room, registry);
    expect(pending.rolePresets[0]).toMatchObject({ outsiderAdjustmentOptions: [-1, 1] });
    expect(pending.pendingChoices).toContainEqual(expect.objectContaining({ seat: 1, requirementId: 'outsider-adjustment' }));
    room.rolePresets[0] = { ...room.rolePresets[0]!, outsiderAdjustment: -1 };
    expect(roomConfigurationView(room, registry).readiness.canStart).toBe(true);
  });
  it('shows a pending outsider adjustment and the resolved zero adjustment in private configuration', () => {
    const registry = choiceRegistry();
    registry.register({ id: 'variable', team: 'townsfolk', hooks: {}, setup: { outsiderDelta: [0, 1] } });
    const room = craftRoom({ seat: 1, role: 'drunk', choices: { disguise: 'monk' } });
    room.script = { ...CHOICE_SCRIPT, roles: [...CHOICE_SCRIPT.roles, 'variable'] };
    room.rolePresets[2] = { seat: 3, role: 'variable' };
    const pending = roomConfigurationView(room, registry);
    expect(pending.rolePresets[2]).toMatchObject({ outsiderAdjustmentOptions: [0, 1] });
    expect(pending.pendingChoices).toContainEqual(expect.objectContaining({ seat: 3, requirementId: 'outsider-adjustment' }));
    expect(pending.readiness).toMatchObject({ assignmentValid: true, canStart: false });

    room.rolePresets[2] = { ...room.rolePresets[2]!, outsiderAdjustment: 0 };
    const ready = roomConfigurationView(room, registry);
    expect(ready.rolePresets[2]).toMatchObject({ outsiderAdjustment: 0 });
    expect(ready.pendingChoices).toEqual([]);
    expect(ready.distribution.target?.outsider).toBe(1);
    expect(ready.readiness.canStart).toBe(true);
  });

  it.each([0, 1])('requires and applies a numeric outsider adjustment of %i through RoomManager', async adjustment => {
    const registry = choiceRegistry();
    registry.register({ id: 'variable', team: 'townsfolk', hooks: {}, setup: { outsiderDelta: [0, 1] } });
    const presets = ['variable', 'washerwoman', adjustment === 0 ? 'librarian' : 'butler', 'drunk', 'poisoner', 'imp'];
    const script = { ...CHOICE_SCRIPT, roles: [...CHOICE_SCRIPT.roles, 'variable', 'butler'] };
    const { manager, roomId, configuration } = await prepare({ deps: { registry }, presets, script });
    try {
      configuration.rolePresets[3]!.choices.disguise = 'monk';
      await expect(manager.startGame(roomId, host.accountId, configuration).completed).rejects.toThrow('explicit outsider adjustment');
      await expect(manager.startGame(roomId, host.accountId, {
        ...configuration, rolePresets: configuration.rolePresets.map((preset, i) => i ? preset : { ...preset, outsiderAdjustment: 2 }),
      }).completed).rejects.toThrow('outside the declared alternatives');
      const configured = configuration.rolePresets.map((preset, i) => i ? preset : { ...preset, outsiderAdjustment: adjustment });
      await manager.startGame(roomId, host.accountId, { ...configuration, rolePresets: configured }).completed;
      expect((await manager.getGameView(roomId, host.accountId)).players[0]).toMatchObject({ role: 'variable' });
      expect(await manager.getSetup(roomId, players[0]!.accountId)).not.toHaveProperty('rolePresets');
    } finally { manager.dispose(); }
  });

  it('submits a complete choice through the engine and keeps it out of player views', async () => {
    const { manager, roomId, configuration } = await prepare();
    try {
      configuration.rolePresets[0]!.choices.disguise = 'monk' as RoleId;
      await manager.startGame(roomId, host.accountId, configuration).completed;
      const player = await manager.getGameView(roomId, players[0]!.accountId);
      expect(player.kind).toBe('player');
      if (player.kind !== 'player') throw new Error('wrong view');
      expect(player.self.identity).toEqual({ role: 'monk', alignment: 'good' });
      expect(JSON.stringify(player)).not.toContain('"disguise"');
      const truth = await manager.getGameView(roomId, host.accountId);
      expect(truth.players[0]).toMatchObject({ role: 'drunk' });
      expect(await manager.getSetup(roomId, players[0]!.accountId)).not.toHaveProperty('rolePresets');
    } finally { manager.dispose(); }
  });

  it('rejects incomplete and invalid choices without committing a local draft', async () => {
    const { manager, roomId, configuration } = await prepare();
    try {
      const before = await manager.getConfiguration(roomId, host.accountId);
      for (const choices of [{} as Record<string, RoleId>, { disguise: 'washerwoman' }, { other: 'monk' }]) {
        await expect(manager.startGame(roomId, host.accountId, { ...configuration, rolePresets: configuration.rolePresets.map((row, i) => i ? row : { ...row, choices }) }).completed).rejects.toMatchObject({ code: 'invalid-game-setup' });
        expect(await manager.getConfiguration(roomId, host.accountId)).toEqual(before);
      }
      await expect(manager.getConfiguration(roomId, players[0]!.accountId)).rejects.toMatchObject({ code: 'forbidden' });
    } finally { manager.dispose(); }
  });

  it('validates declared choices at the final start gate', () => {
    const registry = choiceRegistry();
    const room = craftRoom({ seat: 1, role: 'drunk' as RoleId });
    expect(() => startSeats(room, registry)).toThrow(/explicit choice/);
    room.rolePresets[0] = { ...room.rolePresets[0]!, choices: { disguise: 'washerwoman' as RoleId } };
    expect(() => startSeats(room, registry)).toThrow(/outside the declared candidates/);
    room.rolePresets[0] = { ...room.rolePresets[0]!, choices: { other: 'monk' as RoleId } };
    expect(() => startSeats(room, registry)).toThrow(/not declared/);
  });

  it('回放旧档仍拒绝非镇民目标和未声明的其他选择', () => {
    const registry = choiceRegistry();
    registry.register({ id: 'hunter', team: 'townsfolk', hooks: {}, setup: { rules: ['one-evil-townsfolk'] } });
    const invalid: Record<string, RoleId>[] = [{ evilTownsfolk: '5' }, { evilTownsfolk: '3', unknown: '4' }];
    for (const choices of invalid) {
      const room = craftRoom({ seat: 1, role: 'drunk', choices: { disguise: 'monk' } });
      room.script = { ...CHOICE_SCRIPT, roles: [...CHOICE_SCRIPT.roles, 'hunter'] };
      room.rolePresets[1] = { seat: 2, role: 'hunter', choices };
      expect(() => startSeats(room, registry, true)).toThrow(expect.objectContaining({ code: 'invalid-game-setup' }));
    }
  });

  it('generates valid random choices and neighboring demon/minion seats for AI setup', () => {
    const room = { ...craftRoom({ seat: 1, role: 'drunk' as RoleId }), script: NEIGHBOR_SCRIPT };
    const roles = randomRolePresets(room, choiceRegistry(), createTestRandom(7));
    const drunkPreset = roles.find(p => p.role === 'drunk');
    expect(drunkPreset?.choices?.disguise).toBeDefined();
    const minion = roles.find(p => p.role === 'marionette')!;
    const demon = roles.find(p => p.role === 'imp')!;
    expect(isAdjacent(minion.seat, demon.seat, 6)).toBe(true);
    expect(() => startSeats({ ...room, rolePresets: roles }, choiceRegistry())).not.toThrow();
  });

  it('fails random generation when the random source cannot satisfy seating constraints', () => {
    const random: RandomSource = { next: () => 0, int: min => min, pick: items => items[0]!, shuffle: items => {
      if (items.length !== 6) return items;
      const other = items.filter(item => String(item) !== 'marionette' && String(item) !== 'imp');
      return [items.find(item => String(item) === 'marionette')!, other[0]!, other[1]!, items.find(item => String(item) === 'imp')!, other[2]!, other[3]!];
    } };
    const room = { ...craftRoom({ seat: 1, role: 'drunk' as RoleId }), script: NEIGHBOR_SCRIPT };
    expect(() => randomRolePresets(room, choiceRegistry(), random)).toThrow();
  });

  it('keeps a malformed candidate declaration readable and rejects its final configuration', () => {
    const plugin: CharacterPlugin = { id: 'boom', team: 'outsider', hooks: {}, setup: {
      requirements: [{ id: 'x', kind: 'role', prompt: '坏候选', candidates: () => { throw new Error('boom'); } }],
    } };
    const { registry, script, presets } = brokenKit(plugin);
    const room = { ...craftRoom({ seat: 1, role: plugin.id }), script, rolePresets: presets.map((role, i) => ({ seat: i + 1, role })) };
    expect(roomConfigurationView(room, registry).rolePresets[0]?.requirements).toEqual([{ id: 'x', prompt: '坏候选', candidates: [] }]);
    expect(() => startSeats(room, registry)).toThrow();
  });
});

/** 用坏角色替换酒鬼座位，保持 6 人配比不变。 */
function brokenKit(plugin: CharacterPlugin) {
  const registry = choiceRegistry();
  registry.register(plugin);
  return {
    registry,
    script: {
      ...CHOICE_SCRIPT,
      id: `script-${plugin.id}`,
      roles: CHOICE_SCRIPT.roles.map((role) => (role === 'drunk' ? plugin.id : role)),
    },
    presets: DEFAULT_ROLES.map((role) => (role === 'drunk' ? plugin.id : role)),
  };
}

function craftRoom(drunkPreset: RoomRolePreset): Room {
  const presets: RoomRolePreset[] = [
    drunkPreset,
    { seat: 2, role: 'washerwoman' as RoleId },
    { seat: 3, role: 'librarian' as RoleId },
    { seat: 4, role: 'investigator' as RoleId },
    { seat: 5, role: 'poisoner' as RoleId },
    { seat: 6, role: 'imp' as RoleId },
  ];
  return {
    deliveryDelay: { minSeconds: 0, maxSeconds: 0 },
    id: '100001' as RoomId,
    title: '准备间',
    status: 'lobby',
    hostId: host.accountId,
    storyteller: { kind: 'human', accountId: host.accountId },
    seatCount: 6,
    memberLimit: 32,
    spectatorVisibility: 'public',
    keyHash: 'hash',
    script: CHOICE_SCRIPT,
    rolePresets: presets,
    members: players.map((player, index) => ({ ...player, seat: index + 1, joinedAt: 1000 })),
    bannedAccountIds: [],
    version: 0,
    createdAt: 1000,
    updatedAt: 1000,
  };
}
