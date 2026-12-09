import { describe, expect, it } from 'vitest';
import {
  assertCommand,
  type Command,
  type PlayerActor,
  type StorytellerActor,
} from '../src/engine/command.js';
import { testPlayer, testState } from './night-test-kit.js';

const storyteller: StorytellerActor = { kind: 'storyteller' };
const player = (seat: number): PlayerActor => ({ kind: 'player', seat });

function dayState() {
  return testState('day', 1, [testPlayer(1), testPlayer(2), testPlayer(3)]);
}

function nightState() {
  return testState('night', 1, [testPlayer(1), testPlayer(2), testPlayer(3)]);
}

describe('command surface', () => {
  it('allows a storyteller madness judgment without a written reason', () => {
    expect(() => assertCommand(dayState(), { type: 'judgeMadness', actor: storyteller, target: 2,
      evidence: '', intentId: 'madness-no-reason' })).not.toThrow();
  });

  it('accepts every storyteller command while the game is running', () => {
    const day = dayState();
    expect(() => assertCommand(day, { type: 'endDay', actor: storyteller })).not.toThrow();
    expect(() => assertCommand(day, { type: 'execute', actor: storyteller })).not.toThrow();
    expect(() => assertCommand(day, { type: 'enterNight', actor: storyteller })).not.toThrow();
    expect(() => assertCommand(day, { type: 'endNominations', actor: storyteller })).not.toThrow();

    const night = nightState();
    expect(() => assertCommand(night, { type: 'enterDay', actor: storyteller })).not.toThrow();
    expect(() =>
      assertCommand(night, { type: 'storytellerKill', actor: storyteller, target: 2 }),
    ).not.toThrow();
    expect(() =>
      assertCommand(night, {
        type: 'forceEnd',
        actor: storyteller,
        winner: 'evil',
        reason: 'storyteller calls it',
      }),
    ).not.toThrow();
  });

  it('accepts player commands during daytime', () => {
    const state = dayState();

    expect(() => assertCommand(state, { type: 'nominate', actor: player(1), nominee: 2 })).not.toThrow();
    expect(() =>
      assertCommand(state, {
        type: 'publicClaim',
        actor: player(2),
        claim: { type: 'statement', text: 'I am the soldier' },
      }),
    ).not.toThrow();
  });

  it('rejects every write command once the game has ended', () => {
    const state = dayState();
    state.status = 'ended';
    state.verdict = { winner: 'good', reason: 'all-demons-dead' };

    const commands: Command[] = [
      { type: 'enterDay', actor: storyteller },
      { type: 'endDay', actor: storyteller },
      { type: 'execute', actor: storyteller },
      { type: 'enterNight', actor: storyteller },
      { type: 'endNominations', actor: storyteller },
      { type: 'storytellerKill', actor: storyteller, target: 2 },
      { type: 'forceEnd', actor: storyteller, winner: 'good', reason: 'x' },
      { type: 'nominate', actor: player(1), nominee: 2 },
      {
        type: 'publicClaim',
        actor: player(2),
        claim: { type: 'statement', text: 'hello' },
      },
    ];

    for (const command of commands) {
      expect(() => assertCommand(state, command), command.type).toThrow(
        'after the game has ended',
      );
    }
  });

  it('rejects a command type outside the union', () => {
    const state = dayState();

    expect(() =>
      assertCommand(state, { type: 'godMode', actor: storyteller } as unknown as Command),
    ).toThrow('unknown command type');
  });

  it('keeps player and storyteller authority separate at runtime', () => {
    const state = dayState();

    expect(() =>
      assertCommand(state, {
        type: 'enterDay',
        actor: player(1),
      } as unknown as Command),
    ).toThrow('can only be dispatched by the storyteller');

    expect(() =>
      assertCommand(state, {
        type: 'endDay',
        actor: player(1),
      } as unknown as Command),
    ).toThrow('can only be dispatched by the storyteller');

    expect(() =>
      assertCommand(state, {
        type: 'execute', actor: player(1),
      } as unknown as Command),
    ).toThrow('can only be dispatched by the storyteller');

    expect(() =>
      assertCommand(state, {
        type: 'nominate',
        actor: storyteller,
        nominee: 2,
      } as unknown as Command),
    ).toThrow('can only be dispatched by a player');
  });

  it('rejects a player actor whose seat does not exist', () => {
    const state = dayState();

    expect(() => assertCommand(state, { type: 'nominate', actor: player(9), nominee: 2 })).toThrow(
      'no player occupies seat 9 (actor)',
    );
  });

  it('rejects day-only commands at night', () => {
    const state = nightState();

    expect(() => assertCommand(state, { type: 'endDay', actor: storyteller })).toThrow(
      'can only be dispatched during daytime',
    );
    expect(() => assertCommand(state, { type: 'execute', actor: storyteller })).toThrow(
      'can only be dispatched during daytime',
    );
    expect(() => assertCommand(state, { type: 'nominate', actor: player(1), nominee: 2 })).toThrow(
      'can only be dispatched during daytime',
    );
    expect(() => assertCommand(state, { type: 'endNominations', actor: storyteller })).toThrow(
      'can only be dispatched during daytime',
    );
    expect(() =>
      assertCommand(state, {
        type: 'publicClaim',
        actor: player(1),
        claim: { type: 'statement', text: 'hello' },
      }),
    ).toThrow('can only be dispatched during daytime');
  });

  it('rejects day-only commands once the day has ended', () => {
    const state = dayState();
    state.dayState.dayEnded = true;

    const commands: Command[] = [
      { type: 'endDay', actor: storyteller },
      { type: 'execute', actor: storyteller },
      { type: 'endNominations', actor: storyteller },
      { type: 'nominate', actor: player(1), nominee: 2 },
      {
        type: 'publicClaim',
        actor: player(2),
        claim: { type: 'statement', text: 'too late' },
      },
    ];
    for (const command of commands) {
      expect(() => assertCommand(state, command), command.type).toThrow(
        'cannot be dispatched after the day has ended',
      );
    }
  });

  it('rejects payloads that point at missing seats', () => {
    const state = dayState();

    expect(() => assertCommand(state, { type: 'nominate', actor: player(1), nominee: 9 })).toThrow(
      'no player occupies seat 9 (nominee)',
    );
    expect(() =>
      assertCommand(state, { type: 'storytellerKill', actor: storyteller, target: 9 }),
    ).toThrow('no player occupies seat 9 (target)');
  });

  it('allows the storyteller to kill a seat that is already dead', () => {
    const state = dayState();
    const target = state.players.find((entry) => entry.seat === 2);
    if (!target) throw new Error('test fixture is missing seat 2');
    target.alive = false;

    expect(() =>
      assertCommand(state, { type: 'storytellerKill', actor: storyteller, target: 2 }),
    ).not.toThrow();
  });

  it('requires forceEnd to carry a valid winner and a non-empty reason', () => {
    const state = dayState();

    expect(() =>
      assertCommand(state, {
        type: 'forceEnd',
        actor: storyteller,
        winner: 'good',
        reason: '   ',
      }),
    ).toThrow('non-empty reason');

    expect(() =>
      assertCommand(state, {
        type: 'forceEnd',
        actor: storyteller,
        winner: 'neutral',
        reason: 'x',
      } as unknown as Command),
    ).toThrow('winner must be good or evil');
  });

  it('leaves phase-direction validation to the phase machine', () => {
    const state = dayState();

    expect(() => assertCommand(state, { type: 'enterDay', actor: storyteller })).not.toThrow();
    expect(() => assertCommand(state, { type: 'enterNight', actor: storyteller })).not.toThrow();
  });
});
