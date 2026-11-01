import type { GameId, RoomId } from '@ticktale/core';
import { createDecisionGateway } from '@ticktale/core';
import { describe, expect, it } from 'vitest';
import { createGameSession } from '../src/index.js';
import { createTestRandom, createTestRegistry } from './test-kit.js';

const ROOM = '100001' as RoomId;
const GAME = 'game-1' as GameId;

function request() {
  return {
    gameId: GAME,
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

function session(gateway = createDecisionGateway()) {
  return createGameSession({
    roomId: ROOM,
    gameId: GAME,
    registry: createTestRegistry(),
    random: createTestRandom(),
    gateway,
  });
}

describe('game session', () => {
  it('rejects commands before the first night has finished', async () => {
    const game = session();
    expect(() => game.state).toThrow('game has not started');
    await expect(game.dispatch({ type: 'enterDay', actor: { kind: 'storyteller' } }))
      .rejects.toThrow('game has not started');
  });

  it('projects the knowledge snapshot delivered at deal time without falling back to the real role', async () => {
    const game = session();
    await game.start(request());

    // 发牌时引擎把所有座位的认知身份都送达了，普通角色就是真实角色。
    expect(game.knownIdentity(1)).toEqual({ role: 'washerwoman', alignment: 'good' });
    expect(game.knownIdentity(2)).toEqual({ role: 'librarian', alignment: 'good' });
    expect(game.knownIdentity(4)).toEqual({ role: 'poisoner', alignment: 'evil' });

    game.rememberIdentity(1, { role: 'monk', alignment: 'good' });
    expect(game.knownIdentity(1)).toEqual({ role: 'monk', alignment: 'good' });
    expect(game.project({ kind: 'player', seat: 1 })).toMatchObject({
      kind: 'player',
      self: { seat: 1, identity: { role: 'monk', alignment: 'good' } },
    });
    expect(game.project({ kind: 'player', seat: 2 })).toMatchObject({
      kind: 'player',
      self: { seat: 2, identity: { role: 'librarian', alignment: 'good' } },
    });
    expect(game.project({ kind: 'storyteller' })).toMatchObject({
      kind: 'storyteller',
      players: expect.arrayContaining([expect.objectContaining({ seat: 1, role: 'washerwoman' })]),
    });
  });

  it('delivers onSetup overrides to the owning seat before the first night', async () => {
    const registry = createTestRegistry();
    registry.register({
      id: 'test-disguised',
      team: 'townsfolk',
      hooks: {
        onSetup: async () => ({ role: 'monk', alignment: 'good' }),
      },
    });
    const game = createGameSession({
      roomId: ROOM,
      gameId: GAME,
      registry,
      random: createTestRandom(),
      gateway: createDecisionGateway(),
    });
    await game.start({
      ...request(),
      script: {
        roles: ['washerwoman', 'librarian', 'test-disguised', 'poisoner', 'imp'],
        minPlayers: 5,
        maxPlayers: 5,
      },
      seats: [
        { seat: 1, role: 'washerwoman' },
        { seat: 2, role: 'librarian' },
        { seat: 3, role: 'test-disguised' },
        { seat: 4, role: 'poisoner' },
        { seat: 5, role: 'imp' },
      ],
    });

    expect(game.knownIdentity(3)).toEqual({ role: 'monk', alignment: 'good' });
    expect(game.state.players.find((player) => player.seat === 3)!.role).toBe('test-disguised');
    expect(game.project({ kind: 'player', seat: 3 })).toMatchObject({
      kind: 'player',
      self: { seat: 3, identity: { role: 'monk', alignment: 'good' } },
    });
  });

  it('runs exactly one start and closes its gateway on close', async () => {
    const gateway = createDecisionGateway();
    const game = session(gateway);
    await game.start(request());
    await expect(game.start(request())).rejects.toThrow('already started');

    const decision = gateway.open({
      kind: 'storyteller',
      question: { prompt: '选一个' },
      parse: (answer: unknown) => String(answer),
    });
    decision.catch(() => undefined);
    expect(game.pending).toHaveLength(1);
    expect(game.closed).toBe(false);

    game.close();
    expect(game.closed).toBe(true);
    expect(game.pending).toEqual([]);
    await expect(decision).rejects.toThrow('abandoned');
  });
});
