import {expect, it} from 'vitest';
import {executeSeat} from '../src/day/execution.js';
import type {CharacterPlugin} from '../src/plugin/character-plugin.js';
import {makeDayKit} from './day-test-kit.js';
import {testPlayer, testState} from './night-test-kit.js';

it('a plugin can prevent execution death while committing the execution and closing the day', async () => {
  const events: string[] = [];
  const state = testState('day', 1, [testPlayer(1, {role: 'shield'}), testPlayer(2), testPlayer(3)]);
  const plugin = {id: 'shield', team: 'townsfolk', hooks: {
    onExecutionCommitted: async () => { events.push('committed'); },
    onBeforeExecutionDeath: (_ctx: unknown, event: {nominator?: {seat: number}}) => {
      expect(event.nominator?.seat).toBe(2); events.push('choice'); return {preventDeath: true};
    },
    onExecution: async () => { events.push('execution'); },
  }} as CharacterPlugin;
  const kit = makeDayKit(state, [plugin]);
  const result = await executeSeat(state, 1, {bus: kit.bus, deathResolver: kit.deathResolver}, 2);
  expect(result.died).toBe(false);
  expect(state.players[0]!.alive).toBe(true);
  expect(state.dayState.executedToday).toBe(true);
  expect(events).toEqual(['committed', 'choice', 'execution']);
  expect(state.journal.entries.some(e => e.event.type === 'execution.resolved' && !e.event.died)).toBe(true);
  expect(state.journal.entries.some(e => e.event.type === 'death.resolved')).toBe(false);
});

it('an unprotected response continues through the normal execution death pipeline', async () => {
  let calls = 0;
  const state = testState('day', 1, [testPlayer(1, {role: 'shield'}), testPlayer(2), testPlayer(3)]);
  const plugin = {id: 'shield', team: 'townsfolk', hooks: {onBeforeExecutionDeath: () => { calls++; }}} as CharacterPlugin;
  const kit = makeDayKit(state, [plugin]);
  const result = await executeSeat(state, 1, {bus: kit.bus, deathResolver: kit.deathResolver});
  expect(calls).toBe(1);
  expect(result.died).toBe(true);
});
