import { describe, expect, it } from 'vitest';
import { createGameEngine, projectGameView, type CharacterPlugin, type GameId, type GameState, type GameInformation, type RandomSource, type StartGameRequest, } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { createCharacterRegistry, officialCharacters, } from '../src/index.js';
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
      {
        seat: 1, role: 'washerwoman'
      },
      {
        seat: 2, role: 'librarian'
      },
      {
        seat: 3, role: 'investigator'
      },
      {
        seat: 4, role: 'fixture-minion'
      },
      {
        seat: 5, role: 'fixture-demon'
      },
    ],
    options: {
      spectatorVisibility: 'public'
    },
  };
}
function learnFor(state: GameState, seat: number): GameInformation {
  const entry = state.journal.entries.find((candidate) => candidate.event.type === 'information.received' && candidate.event.actualMessage.type !== 'identity' &&
    candidate.audience.kind === 'seat' &&
    candidate.audience.seat === seat);
  expect(entry, `seat ${seat} should have learned something`).toBeDefined();
  return (entry!.event.type === 'information.received' ? entry!.event.actualMessage : entry!.event) as GameInformation;
}
function pairOf(info: GameInformation): {
  seats: number[];
  role: string;
} {
  expect(info.type).toBe('twoPlayersOneRole');
  if (info.type !== 'twoPlayersOneRole')
    throw new Error('expected pair');
  const players = info.players;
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
    const gateway = createStubDecisionGateway([{
        "type": "twoPlayersOneRole", "players": [{
            "seat": 2
          }, {
            "seat": 4
          }], "role": "librarian"
      }, {
        "type": "noOutsiders"
      }, {
        "type": "twoPlayersOneRole", "players": [{
            "seat": 4
          }, {
            "seat": 1
          }], "role": "fixture-minion"
      }]);
    const engine = createGameEngine({
      registry, gateway, random
    });
    await engine.start(startRequest());
    const state = engine.state;
    const washerwoman = pairOf(learnFor(state, 1));
    expect(washerwoman.seats).toEqual([2, 4]);
    expect(washerwoman.role).toBe('librarian');
    expect(learnFor(state, 2)).toEqual({
      type: 'noOutsiders'
    });
    const investigator = pairOf(learnFor(state, 3));
    expect(investigator.seats).toEqual([4, 1]);
    expect(investigator.role).toBe('fixture-minion');
    expect(state.journal.entries.filter((entry) => entry.event.type === 'information.received' && entry.event.actualMessage.type !== 'identity' &&
      entry.audience.kind === 'seat' &&
      (entry.audience.seat === 4 || entry.audience.seat === 5))).toEqual([]);
    const roleBySeat = new Map(state.players.map((player) => [player.seat, player.role]));
    for (const info of [washerwoman, investigator]) {
      expect(info.seats.some((seat) => roleBySeat.get(seat) === info.role), `one of ${info.seats.join('/')} should hold ${info.role}`).toBe(true);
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
      gateway: createStubDecisionGateway([{
          "type": "twoPlayersOneRole", "players": [{
              "seat": 2
            }, {
              "seat": 4
            }], "role": "librarian"
        }, {
          "type": "noOutsiders"
        }, {
          "type": "twoPlayersOneRole", "players": [{
              "seat": 4
            }, {
              "seat": 1
            }], "role": "fixture-minion"
        }]),
      random,
    });
    await engine.start(startRequest());
    const state = engine.state;
    const playerKnowledge = new Map(state.players.map((player) => [
      player.seat,
      {
        role: player.role, alignment: player.alignment
      },
    ]));
    const seat1 = projectGameView(state, {
      kind: 'player', seat: 1
    }, {
      playerKnowledge
    });
    const seat2 = projectGameView(state, {
      kind: 'player', seat: 2
    }, {
      playerKnowledge
    });
    const storyteller = projectGameView(state, {
      kind: 'storyteller'
    });
    expect(seat1.journal.filter((entry) => entry.event.type === 'information.received' && entry.event.actualMessage.type !== 'identity')).toHaveLength(1);
    expect(seat2.journal.every((entry) => entry.event.type !== 'information.received' ||
      (entry.audience.kind === 'seat' && entry.audience.seat === 2))).toBe(true);
    expect(storyteller.journal.filter((entry) => entry.event.type === 'information.received' && entry.event.actualMessage.type !== 'identity')).toHaveLength(3);
  });
});
