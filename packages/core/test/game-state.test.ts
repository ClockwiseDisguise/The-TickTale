import { describe, expect, it } from 'vitest';
import { alivePlayers, findPlayer, isFirstNight } from '../src/domain/game-state.js';
import type { GameId } from '../src/domain/ids.js';
import type { Phase } from '../src/domain/phase.js';
import type { GameState } from '../src/domain/game-state.js';
import { UNLIMITED_VOTES } from '../src/domain/player.js';
import type { Player } from '../src/domain/player.js';
import type { PlayerRef } from '../src/domain/player-ref.js';

function player(seat: number, overrides: Partial<Player> = {}): Player {
  return {
    seat,
    role: 'washerwoman',
    alignment: 'good',
    alive: true,
    votes: UNLIMITED_VOTES,
    status: { effects: [] },
    ...overrides,
  };
}

function state(phase: Phase, dayNumber: number, players: Player[] = []): GameState {
  return {
    gameId: 'game-1' as GameId,
    players,
    setup: { spectatorVisibility: 'public' },
    phase,
    dayNumber,
    status: 'running',
    verdict: null,
    dayState: { nominations: [], pendingExecution: null, executedToday: false, dayEnded: false },
    journal: { entries: [], revealed: false },
  };
}

describe('GameState helpers', () => {
  it('alivePlayers keeps seat order and drops dead players', () => {
    const game = state('night', 0, [
      player(1),
      player(2, { alive: false }),
      player(3),
      player(4, { alive: false }),
    ]);

    expect(alivePlayers(game).map((p) => p.seat)).toEqual([1, 3]);
  });

  it('isFirstNight is true only for night 0', () => {
    expect(isFirstNight(state('night', 0))).toBe(true);
    expect(isFirstNight(state('night', 1))).toBe(false);
    expect(isFirstNight(state('day', 1))).toBe(false);
  });

  it('the clock runs night 0 → day 1 → night 1 → day 2', () => {
    // 前几轮的 (阶段, 天数) 组合；标签跟文档一致。
    const clock: readonly (readonly [Phase, number, string])[] = [
      ['night', 0, '第0天夜晚（首夜）'],
      ['day', 1, '第1天白天'],
      ['night', 1, '第1天夜晚'],
      ['day', 2, '第2天白天'],
    ];

    expect(clock.map(([phase, dayNumber]) => ({ phase, dayNumber, first: isFirstNight(state(phase, dayNumber)) }))).toEqual([
      { phase: 'night', dayNumber: 0, first: true },
      { phase: 'day', dayNumber: 1, first: false },
      { phase: 'night', dayNumber: 1, first: false },
      { phase: 'day', dayNumber: 2, first: false },
    ]);
  });

  it('findPlayer resolves by seat and misses unknown seats', () => {
    const game = state('night', 0, [player(1), player(2)]);

    expect(findPlayer(game, 2)?.role).toBe('washerwoman');
    expect(findPlayer(game, 9)).toBeUndefined();
  });

  it('Player is assignable to the truth-free PlayerRef', () => {
    const game = state('night', 0, [player(1, { role: 'imp', alignment: 'evil' })]);

    const refs: readonly PlayerRef[] = game.players;
    expect(refs.map((p) => p.seat)).toEqual([1]);

    // PlayerRef 里没有角色字段；真相留在领域记录上。
    type RefExposesRole = 'role' extends keyof PlayerRef ? true : false;
    const refExposesRole: RefExposesRole = false;
    expect(refExposesRole).toBe(false);
  });
});
