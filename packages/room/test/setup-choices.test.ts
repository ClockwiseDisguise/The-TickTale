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
import { startSeats } from '../src/preparation.js';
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
  const deps = { registry: choiceRegistry(), ...options.deps };
  const { manager } = kit(deps);
  const room = await manager.create(host, { title: '准备间', roomKey: KEY, seatCount: 6 });
  for (const [index, player] of players.entries()) {
    await manager.join(room.id, player, KEY);
    await manager.sit(room.id, player.accountId, index + 1);
  }
  await manager.setScript(room.id, host.accountId, options.script ?? CHOICE_SCRIPT);
  for (const [index, role] of (options.presets ?? DEFAULT_ROLES).entries()) {
    await manager.presetRole(room.id, host.accountId, index + 1, role);
  }
  return { manager, roomId: room.id };
}

function isAdjacent(left: number, right: number, seatCount: number): boolean {
  const distance = Math.abs(left - right);
  return distance === 1 || distance === seatCount - 1;
}

describe('room setup choices', () => {
  it('keeps pending choices in the storyteller configuration only', async () => {
    const { manager, roomId } = await prepare();

    const setup = await manager.getSetup(roomId, players[0]!.accountId);
    expect(setup.readiness).toEqual({
      scriptSelected: true,
      seatCountInRange: true,
      allSeatsOccupied: true,
      allSeatsPreset: true,
      assignmentValid: true,
      canStart: false,
    });
    expect(JSON.stringify(setup)).not.toContain('disguise');

    const configuration = await manager.getConfiguration(roomId, host.accountId);
    expect(configuration.pendingChoices).toEqual([
      { seat: 1, requirementId: 'disguise', prompt: PROMPT },
    ]);
    expect(configuration.rolePresets[0]).toEqual({
      seat: 1,
      role: 'drunk',
      requirements: [{ id: 'disguise', prompt: PROMPT, candidates: ['monk'] }],
    });
  });

  it('validates setRoleChoice and unlocks the start checklist', async () => {
    const { manager, roomId } = await prepare();

    await expect(manager.setRoleChoice(
      roomId, players[0]!.accountId, 1, 'disguise', 'monk',
    )).rejects.toMatchObject({ code: 'forbidden' });
    await expect(manager.setRoleChoice(roomId, host.accountId, 0, 'disguise', 'monk'))
      .rejects.toMatchObject({ code: 'invalid-seat' });
    await expect(manager.setRoleChoice(roomId, host.accountId, 7, 'disguise', 'monk'))
      .rejects.toMatchObject({ code: 'invalid-seat' });
    await expect(manager.setRoleChoice(roomId, host.accountId, 2, 'disguise', 'monk'))
      .rejects.toMatchObject({ code: 'invalid-role-assignment' });
    await expect(manager.setRoleChoice(roomId, host.accountId, 1, 'unknown', 'monk'))
      .rejects.toMatchObject({ code: 'invalid-role-assignment' });
    await expect(manager.setRoleChoice(roomId, host.accountId, 1, 'disguise', 'washerwoman'))
      .rejects.toMatchObject({ code: 'invalid-role-assignment' });

    const first = await manager.setRoleChoice(roomId, host.accountId, 1, 'disguise', 'monk');
    const idempotent = await manager.setRoleChoice(roomId, host.accountId, 1, 'disguise', 'monk');
    expect(idempotent.version).toBe(first.version);

    const configuration = await manager.getConfiguration(roomId, host.accountId);
    expect(configuration.rolePresets[0]?.choices).toEqual({ disguise: 'monk' });
    expect(configuration.pendingChoices).toEqual([]);
    expect(configuration.readiness.canStart).toBe(true);
  });

  it('passes the choice through the engine and keeps it out of public views', async () => {
    const { manager, roomId } = await prepare();
    await manager.setRoleChoice(roomId, host.accountId, 1, 'disguise', 'monk');

    const result = await manager.startGame(roomId, host.accountId).completed;
    expect(result.room.status).toBe('playing');

    const playerView = await manager.getGameView(roomId, players[0]!.accountId);
    expect(playerView.kind).toBe('player');
    if (playerView.kind !== 'player') throw new Error('unreachable');
    expect(playerView.self.identity).toEqual({ role: 'monk', alignment: 'good' });

    const storytellerView = await manager.getGameView(roomId, host.accountId);
    if (storytellerView.kind !== 'storyteller') throw new Error('unreachable');
    expect(storytellerView.players.find((player) => player.seat === 1)?.role).toBe('drunk');
    expect(JSON.stringify(playerView)).not.toContain('"disguise"');
  });

  it('refuses to start while a declared choice is missing', async () => {
    const { manager, roomId } = await prepare();

    await expect(manager.startGame(roomId, host.accountId).completed)
      .rejects.toMatchObject({ code: 'invalid-game-setup' });
    expect((await manager.get(roomId, host.accountId)).status).toBe('lobby');
  });

  it('prunes choices that its role no longer declares or that fell out of the candidates', async () => {
    const { manager, roomId } = await prepare();
    await manager.setRoleChoice(roomId, host.accountId, 1, 'disguise', 'monk');

    // 把 monk 换进在场座位：monk 不再是酒鬼的候选，旧选择必须清掉。
    await manager.presetRole(roomId, host.accountId, 4, 'monk');
    const configuration = await manager.getConfiguration(roomId, host.accountId);
    const preset = configuration.rolePresets.find((candidate) => candidate.seat === 1);
    expect(preset?.choices).toBeUndefined();
    expect(preset?.requirements[0]?.value).toBeUndefined();
    expect(configuration.pendingChoices).toEqual([
      { seat: 1, requirementId: 'disguise', prompt: PROMPT },
    ]);

    await manager.setRoleChoice(roomId, host.accountId, 1, 'disguise', 'investigator');
    await manager.presetRole(roomId, host.accountId, 1, 'investigator');
    const afterRoleChange = await manager.getConfiguration(roomId, host.accountId);
    expect(afterRoleChange.rolePresets.find((candidate) => candidate.seat === 1)?.choices)
      .toBeUndefined();
  });

  it('rejects missing, out-of-range and undeclared choices at the start gate', () => {
    const registry = choiceRegistry();
    const room = craftRoom({ seat: 1, role: 'drunk' as RoleId });
    const replaceDrunk = (preset: RoomRolePreset): void => {
      room.rolePresets = [
        preset,
        ...room.rolePresets.filter((candidate) => candidate.seat !== 1),
      ];
    };
    expect(() => startSeats(room, registry)).toThrow(/explicit choice/);

    replaceDrunk({ seat: 1, role: 'drunk' as RoleId, choices: { disguise: 'washerwoman' } });
    expect(() => startSeats(room, registry)).toThrow(/outside the declared candidates/);

    replaceDrunk({ seat: 1, role: 'drunk' as RoleId, choices: { other: 'monk' } });
    expect(() => startSeats(room, registry)).toThrow(/not declared/);
  });

  it('fills random choices and keeps retrying until seating rules hold', async () => {
    const { manager, roomId } = await prepare({ script: NEIGHBOR_SCRIPT, presets: [] });
    await manager.randomizeRoles(roomId, host.accountId);

    const configuration = await manager.getConfiguration(roomId, host.accountId);
    const drunkPreset = configuration.rolePresets.find((preset) => preset.role === 'drunk');
    expect(drunkPreset?.choices?.disguise).toBeDefined();
    expect(configuration.pendingChoices).toEqual([]);
    expect(configuration.readiness.canStart).toBe(true);

    const marionettePreset = configuration.rolePresets.find((preset) => preset.role === 'marionette');
    const impPreset = configuration.rolePresets.find((preset) => preset.role === 'imp');
    expect(marionettePreset).toBeDefined();
    expect(impPreset).toBeDefined();
    expect(isAdjacent(marionettePreset!.seat, impPreset!.seat, 6)).toBe(true);
  });

  it('rejects without saving an invalid preset when seating retries run out', async () => {
    // Fix roles by identity: generator draw order is deliberately not part of the contract.
    const stuck: RandomSource = {
      next: () => 0,
      int: (minInclusive) => minInclusive,
      pick: (items) => items[0]!,
      shuffle: (items) => {
        if (items.length !== 6) return items;
        const ordinary = items.filter(item => String(item) !== 'marionette' && String(item) !== 'imp');
        return [items.find(item => String(item) === 'marionette')!, ordinary[0]!, ordinary[1]!, items.find(item => String(item) === 'imp')!, ordinary[2]!, ordinary[3]!];
      },
    };
    const { manager, roomId } = await prepare({
      script: NEIGHBOR_SCRIPT,
      presets: [],
      deps: { random: stuck },
    });

    await expect(manager.randomizeRoles(roomId, host.accountId))
      .rejects.toMatchObject({ code: 'invalid-game-setup' });
    expect((await manager.getConfiguration(roomId, host.accountId)).rolePresets).toEqual([]);
  });

  it('keeps the lobby readable when a candidate function throws', async () => {
    const boom: CharacterPlugin = {
      id: 'boom' as RoleId,
      team: 'outsider',
      hooks: {},
      setup: {
        requirements: [
          {
            id: 'x',
            kind: 'role',
            prompt: '坏候选',
            candidates: () => { throw new Error('boom'); },
          },
        ],
      },
    };
    const { registry, script, presets } = brokenKit(boom);
    const { manager, roomId } = await prepare({ script, presets, deps: { registry } });

    const setup = await manager.getSetup(roomId, players[0]!.accountId);
    expect(setup.readiness.assignmentValid).toBe(true);
    expect(setup.readiness.canStart).toBe(false);

    const configuration = await manager.getConfiguration(roomId, host.accountId);
    expect(configuration.rolePresets[0]?.requirements).toEqual([
      { id: 'x', prompt: '坏候选', candidates: [] },
    ]);
    expect(configuration.pendingChoices).toEqual([
      { seat: 1, requirementId: 'x', prompt: '坏候选' },
    ]);

    await expect(manager.setRoleChoice(roomId, host.accountId, 1, 'x', 'monk'))
      .rejects.toMatchObject({ code: 'invalid-role-assignment' });
    await expect(manager.startGame(roomId, host.accountId).completed)
      .rejects.toMatchObject({ code: 'invalid-game-setup' });
  });

  it('treats a malformed requirements declaration as empty instead of crashing', async () => {
    const malformed: CharacterPlugin = {
      id: 'malformed' as RoleId,
      team: 'outsider',
      hooks: {},
      setup: { requirements: 'nope' } as unknown as CharacterPlugin['setup'],
    };
    const { registry, script, presets } = brokenKit(malformed);
    const { manager, roomId } = await prepare({ script, presets, deps: { registry } });

    const setup = await manager.getSetup(roomId, players[0]!.accountId);
    expect(setup.readiness.assignmentValid).toBe(false);
    expect(setup.readiness.canStart).toBe(false);

    const configuration = await manager.getConfiguration(roomId, host.accountId);
    expect(configuration.rolePresets[0]?.requirements).toEqual([]);
    expect(configuration.pendingChoices).toEqual([]);

    await expect(manager.startGame(roomId, host.accountId).completed)
      .rejects.toMatchObject({ code: 'invalid-game-setup' });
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
    id: '100001' as RoomId,
    title: '准备间',
    status: 'lobby',
    hostId: host.accountId,
    storytellerId: host.accountId,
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
