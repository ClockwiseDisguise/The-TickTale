import { describe, expect, it } from 'vitest';
import type { GameId } from '../src/domain/ids.js';
import { initialAlignment } from '../src/engine/game-options.js';
import type { GameOptions, StartGameRequest } from '../src/engine/game-options.js';
import type { CharacterPlugin } from '../src/plugin/character-plugin.js';
import { validateSetup } from '../src/rules/setup.js';
import { makeRegistry } from './night-test-kit.js';

function character(id: string, team: CharacterPlugin['team']): CharacterPlugin {
  return { id, team, hooks: {} };
}

const registry = makeRegistry([
  character('washerwoman', 'townsfolk'),
  character('chef', 'townsfolk'),
  character('librarian', 'townsfolk'),
  character('poisoner', 'minion'),
  character('imp', 'demon'),
]);

const options: GameOptions = { spectatorVisibility: 'storyteller' };

const request: StartGameRequest = {
  gameId: 'game-1' as GameId,
  script: {
    roles: ['washerwoman', 'chef', 'librarian', 'poisoner', 'imp'],
    minPlayers: 5,
    maxPlayers: 5,
  },
  seats: [
    { seat: 1, role: 'washerwoman' },
    { seat: 2, role: 'chef' },
    { seat: 3, role: 'librarian', alignment: 'evil' },
    { seat: 4, role: 'poisoner' },
    { seat: 5, role: 'imp' },
  ],
  options,
};

describe('initialAlignment', () => {
  it('defaults townsfolk, outsider, traveler and fabled to good', () => {
    for (const team of ['townsfolk', 'outsider', 'traveler', 'fabled'] as const) {
      expect(initialAlignment(team)).toBe('good');
    }
  });

  it('defaults minion and demon to evil', () => {
    for (const team of ['minion', 'demon'] as const) {
      expect(initialAlignment(team)).toBe('evil');
    }
  });

  it('keeps an explicit alignment even when it disagrees with the team', () => {
    expect(initialAlignment('townsfolk', 'evil')).toBe('evil');
    expect(initialAlignment('demon', 'good')).toBe('good');
  });

  it('fills each seat from its role team unless the seat overrides it', () => {
    const aligned = request.seats.map((seat) => ({
      seat: seat.seat,
      alignment: initialAlignment(registry.get(seat.role)!.team, seat.alignment),
    }));

    expect(aligned).toEqual([
      { seat: 1, alignment: 'good' },
      { seat: 2, alignment: 'good' },
      { seat: 3, alignment: 'evil' },
      { seat: 4, alignment: 'evil' },
      { seat: 5, alignment: 'evil' },
    ]);
  });
});

describe('StartGameRequest', () => {
  it('is accepted by validateSetup as-is', () => {
    const result = validateSetup(request, { registry });

    expect(result.ok).toBe(true);
    expect(result.actual).toEqual({
      townsfolk: 3,
      outsider: 0,
      minion: 1,
      demon: 1,
    });
  });

  it('does not let an explicit seat alignment change setup validation', () => {
    const consistent: StartGameRequest = {
      ...request,
      seats: request.seats.map(({ seat, role }) => ({ seat, role })),
    };

    expect(validateSetup(consistent, { registry }).ok).toBe(true);
    expect(validateSetup(request, { registry }).ok).toBe(true);
  });
});
