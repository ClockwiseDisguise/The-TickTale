import { describe, expect, it } from 'vitest';
import {
  createGameEngine,
  projectGameView,
  type CharacterPlugin,
  type GameId,
  type GameState,
  type LearnQuery,
  type PlayerRef,
  type RandomSource,
  type StartGameRequest,
} from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import {
  createCharacterRegistry,
  officialCharacters,
} from '../src/index.js';

const fixtureMinion: CharacterPlugin = {
  id: 'fixture-minion',
  team: 'minion',
  hooks: {},
};

const fixtureDemon: CharacterPlugin = {
  id: 'fixture-demon',
  team: 'demon',
  hooks: {},
};

const random: RandomSource = {
  next: () => 0,
  int: (minInclusive) => minInclusive,
  pick: (items) => items[0]!,
  shuffle: (items) => items,
};

function startRequest(): StartGameRequest {
  return {
    gameId: 'first-night-roles' as GameId,
    script: {
      roles: [
        'washerwoman',
        'librarian',
        'investigator',
        'fixture-minion',
        'fixture-demon',
      ],
      minPlayers: 5,
      maxPlayers: 5,
    },
    seats: [
      { seat: 1, role: 'washerwoman' },
      { seat: 2, role: 'librarian' },
      { seat: 3, role: 'investigator' },
      { seat: 4, role: 'fixture-minion' },
      { seat: 5, role: 'fixture-demon' },
    ],
    options: { spectatorVisibility: 'public' },
  };
}

function learnFor(state: GameState, seat: number): LearnQuery {
  const entry = state.log.entries.find(
    (candidate) =>
      candidate.type === 'learn' &&
      candidate.visibility.scope === 'player' &&
      candidate.visibility.seat === seat,
  );
  expect(entry, `seat ${seat} should have learned something`).toBeDefined();
  return entry!.data as LearnQuery;
}

function pairOf(info: LearnQuery): { seats: number[]; role: string } {
  expect(info.type).toBe('twoPlayersOneRole');
  const players = info.players as readonly PlayerRef[];
  return {
    seats: players.map((player) => player.seat),
    role: info.role as string,
  };
}

describe('三件套首夜经引擎跑通', () => {
  it('说书人选出各自的目标与陪衬，信息写入对应座位的日志', async () => {
    const registry = createCharacterRegistry([
      ...officialCharacters,
      fixtureMinion,
      fixtureDemon,
    ]);
    const gateway = createStubDecisionGateway([{"type":"twoPlayersOneRole","players":[{"seat":2,"alive":true},{"seat":4,"alive":true}],"role":"librarian"},{"type":"noOutsiders"},{"type":"twoPlayersOneRole","players":[{"seat":4,"alive":true},{"seat":1,"alive":true}],"role":"fixture-minion"}], { autoConfirm: true });
    const engine = createGameEngine({ registry, gateway, random });

    await engine.start(startRequest());
    const state = engine.state;

    const washerwoman = pairOf(learnFor(state, 1));
    expect(washerwoman.seats).toEqual([2, 4]);
    expect(washerwoman.role).toBe('librarian');

    expect(learnFor(state, 2)).toEqual({ type: 'noOutsiders' });

    const investigator = pairOf(learnFor(state, 3));
    expect(investigator.seats).toEqual([4, 1]);
    expect(investigator.role).toBe('fixture-minion');

    expect(
      state.log.entries.filter(
        (entry) =>
          entry.type === 'learn' &&
          entry.visibility.scope === 'player' &&
          (entry.visibility.seat === 4 || entry.visibility.seat === 5),
      ),
    ).toEqual([]);

    const roleBySeat = new Map(state.players.map((player) => [player.seat, player.role]));
    for (const info of [washerwoman, investigator]) {
      expect(
        info.seats.some((seat) => roleBySeat.get(seat) === info.role),
        `one of ${info.seats.join('/')} should hold ${info.role}`,
      ).toBe(true);
    }

    expect(gateway.pending()).toEqual([]);
  });

  it('learn 只出现在对应座位的视图里，说书人看得到全部', async () => {
    const registry = createCharacterRegistry([
      ...officialCharacters,
      fixtureMinion,
      fixtureDemon,
    ]);
    const engine = createGameEngine({
      registry,
      gateway: createStubDecisionGateway([{"type":"twoPlayersOneRole","players":[{"seat":2,"alive":true},{"seat":4,"alive":true}],"role":"librarian"},{"type":"noOutsiders"},{"type":"twoPlayersOneRole","players":[{"seat":4,"alive":true},{"seat":1,"alive":true}],"role":"fixture-minion"}], { autoConfirm: true }),
      random,
    });
    await engine.start(startRequest());
    const state = engine.state;
    const playerKnowledge = new Map(
      state.players.map((player) => [
        player.seat,
        { role: player.role, alignment: player.alignment },
      ]),
    );

    const seat1 = projectGameView(
      state,
      { kind: 'player', seat: 1 },
      { playerKnowledge },
    );
    const seat2 = projectGameView(
      state,
      { kind: 'player', seat: 2 },
      { playerKnowledge },
    );
    const storyteller = projectGameView(state, { kind: 'storyteller' });

    expect(seat1.log.filter((entry) => entry.type === 'learn')).toHaveLength(1);
    expect(
      seat2.log.every(
        (entry) =>
          entry.type !== 'learn' ||
          (entry.visibility.scope === 'player' && entry.visibility.seat === 2),
      ),
    ).toBe(true);
    expect(storyteller.log.filter((entry) => entry.type === 'learn')).toHaveLength(3);
  });
});
