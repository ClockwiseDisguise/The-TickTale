import { describe, expect, it } from 'vitest';
import {
  assertCanEnterDay,
  assertCanEnterNight,
  assertPhaseInvariants,
  enterDayPhase,
  enterNightPhase,
  PhaseTransitionError,
  transitionPhase,
} from '../src/engine/phase-machine.js';
import { isFirstNight } from '../src/domain/game-state.js';
import { testPlayer, testState } from './night-test-kit.js';

describe('phase machine', () => {
  it('runs night 0 → day 1 → night 1 → day 2 and keeps the first-night flag in sync', () => {
    const state = testState('night', 0);

    expect(isFirstNight(state)).toBe(true);
    expect(enterDayPhase(state)).toEqual({ phase: 'day', dayNumber: 1 });
    expect(isFirstNight(state)).toBe(false);
    state.dayState.dayEnded = true;
    expect(enterNightPhase(state)).toEqual({ phase: 'night', dayNumber: 1 });
    expect(enterDayPhase(state)).toEqual({ phase: 'day', dayNumber: 2 });
    expect(state.dayNumber).toBe(2);
  });

  it('accepts the legal phase clock and rejects impossible positions', () => {
    expect(() => assertPhaseInvariants(testState('night', 0))).not.toThrow();
    expect(() => assertPhaseInvariants(testState('night', 3))).not.toThrow();
    expect(() => assertPhaseInvariants(testState('day', 1))).not.toThrow();

    expect(() => assertPhaseInvariants(testState('day', 0))).toThrow(
      'day dayNumber must be >= 1',
    );
    expect(() => assertPhaseInvariants(testState('night', -1))).toThrow(
      'night dayNumber must be >= 0',
    );
  });

  it('clears the finished day state when entering daytime', () => {
    const state = testState('night', 0);
    state.dayState = {
      nominations: [{ nominator: 1, nominee: 2, votes: 2, result: 'passed' }],
      pendingExecution: 2,
      executedToday: true,
      dayEnded: false,
    };

    enterDayPhase(state);

    expect(state.dayState).toEqual({ nominations: [], pendingExecution: null, executedToday: false, dayEnded: false });
  });

  it('clears the finished day state when entering nighttime', () => {
    const state = testState('day', 1);
    state.dayState = {
      nominations: [{ nominator: 1, nominee: 2, votes: 2, result: 'rejected' }],
      pendingExecution: null,
      executedToday: true,
      dayEnded: true,
    };

    enterNightPhase(state);

    expect(state.phase).toBe('night');
    expect(state.dayNumber).toBe(1);
    expect(state.dayState).toEqual({ nominations: [], pendingExecution: null, executedToday: false, dayEnded: false });
  });

  it('refuses to enter night before the day has ended', () => {
    const state = testState('day', 2);

    expect(() => assertCanEnterNight(state)).toThrow('the day has not ended');
    expect(() => enterNightPhase(state)).toThrow(PhaseTransitionError);
    expect(state.phase).toBe('day');
    expect(state.dayNumber).toBe(2);
  });

  it('refuses to enter night while an execution is still pending', () => {
    const state = testState('day', 2);
    state.dayState.pendingExecution = 3;

    expect(() => assertCanEnterNight(state)).toThrow(
      'seat 3 is still pending execution',
    );
    expect(() => enterNightPhase(state)).toThrow(PhaseTransitionError);
    expect(state.phase).toBe('day');
    expect(state.dayNumber).toBe(2);
    expect(state.dayState.pendingExecution).toBe(3);
  });

  it('refuses same-direction transitions and leaves the state untouched', () => {
    const state = testState('day', 3);
    state.dayState = {
      nominations: [{ nominator: 1, nominee: 2, votes: 1, result: 'rejected' }],
      pendingExecution: null,
      executedToday: false,
      dayEnded: false,
    };

    expect(() => enterDayPhase(state)).toThrow('already in daytime');
    expect(state.phase).toBe('day');
    expect(state.dayNumber).toBe(3);
    expect(state.dayState.nominations).toHaveLength(1);

    const night = testState('night', 2);
    expect(() => enterNightPhase(night)).toThrow('already in nighttime');
    expect(night.phase).toBe('night');
    expect(night.dayNumber).toBe(2);
  });

  it('refuses every phase change after the game has ended', () => {
    const night = testState('night', 0);
    night.status = 'ended';
    night.verdict = { winner: 'good', reason: 'demon died' };
    expect(() => enterDayPhase(night)).toThrow('game has ended');

    const day = testState('day', 1);
    day.status = 'ended';
    day.verdict = { winner: 'evil', reason: 'last two players' };
    expect(() => enterNightPhase(day)).toThrow('game has ended');
  });

  it('validates the two transitions without mutating the state', () => {
    const night = testState('night', 0);
    expect(() => assertCanEnterNight(night)).toThrow('already in nighttime');
    expect(() => assertCanEnterDay(night)).not.toThrow();
    expect(night).toMatchObject({ phase: 'night', dayNumber: 0 });

    const day = testState('day', 1);
    expect(() => assertCanEnterDay(day)).toThrow('already in daytime');
    expect(() => assertCanEnterNight(day)).toThrow('the day has not ended');
    day.dayState.dayEnded = true;
    expect(() => assertCanEnterNight(day)).not.toThrow();
    expect(day).toMatchObject({ phase: 'day', dayNumber: 1 });
  });

  it('dispatches both directions through transitionPhase', () => {
    const state = testState('night', 0);

    expect(transitionPhase(state, 'enterDay')).toEqual({
      phase: 'day',
      dayNumber: 1,
    });
    state.dayState.dayEnded = true;
    expect(transitionPhase(state, 'enterNight')).toEqual({
      phase: 'night',
      dayNumber: 1,
    });
  });

  it('leaves players, setup, game status and the log alone', () => {
    const state = testState('night', 0, [testPlayer(1), testPlayer(2)]);
    state.log.entries.push({
      seq: 1,
      day: 0,
      phase: 'night',
      visibility: { scope: 'public' },
      source: { actor: 'engine' },
      type: 'setup',
      data: {},
    });

    enterDayPhase(state);

    expect(state.players.map((player) => player.seat)).toEqual([1, 2]);
    expect(state.setup).toEqual({ spectatorVisibility: 'public' });
    expect(state.status).toBe('running');
    expect(state.verdict).toBeNull();
    expect(state.log.entries).toHaveLength(1);
  });
});
