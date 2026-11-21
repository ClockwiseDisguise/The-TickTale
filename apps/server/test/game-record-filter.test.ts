import { expect, it } from 'vitest';
import type { AccountId, RoleId } from '@ticktale/core';
import type { FinishedGamePlayer } from '@ticktale/room';
import { isRecordedGame } from '../src/application/create-application.js';

const player = (seat: number, ai = false): FinishedGamePlayer => ({
  accountId: `player-${seat}` as AccountId,
  seat,
  displayName: `玩家${seat}`,
  role: 'soldier' as RoleId,
  alignment: 'good',
  won: true,
  alive: true,
  ...(ai ? { ai: true as const } : {}),
});

it('excludes games with fewer than two human players', () => {
  expect(isRecordedGame([player(1), player(2, true), player(3, true)])).toBe(false);
  expect(isRecordedGame([player(1)])).toBe(false);
  expect(isRecordedGame([])).toBe(false);
});

it('records games with at least two human players, AI seats included', () => {
  expect(isRecordedGame([player(1), player(2)])).toBe(true);
  expect(isRecordedGame([player(1), player(2), player(3, true), player(4, true)])).toBe(true);
});