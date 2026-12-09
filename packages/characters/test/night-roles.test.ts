import { expect, it } from 'vitest';
import { statusOf, type DeathEvent } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createTestHost } from '../../core/test/production-test-host.js';
import { imp, poisoner, createOfficialRegistry } from '../src/index.js';

function harness(roles: string[], answers: unknown[] = [], dead: number[] = []) {
  const state = testState('night', 1, roles.map((role, index) => testPlayer(index + 1, {
    role, alive: !dead.includes(index + 1), alignment: ['imp', 'poisoner'].includes(role) ? 'evil' : 'good',
  })));
  const gateway = createStubDecisionGateway(answers, { autoConfirm: true });
  const questions: unknown[] = [];
  const open = gateway.open.bind(gateway);
  gateway.open = request => { questions.push(request.question); return open(request); };
  const host = createTestHost(state, createOfficialRegistry(), gateway);
  const ctx = host.factory.buildContext(state.players[0]!);
  const night = host.factory.buildNightContext({ owner: state.players[0]!, role: roles[0]!, nightNumber: 2,
    night: { insert() {}, suppress() {}, suppressWake() {}, awaken() {} } });
  return { state, ctx, night, questions };
}

it('Poisoner can poison a dead player and repeated dusk or role-loss cleanup stays harmless', async () => {
  const h = harness(['poisoner', 'chef', 'soldier'], [[2], [3]], [2]);
  await poisoner.hooks.onFirstNight!(h.night);
  expect(statusOf(h.state.players[1]!).poisoned).toBe(true);
  await poisoner.hooks.onDusk!(h.ctx, {});
  await poisoner.hooks.onDusk!(h.ctx, {});
  expect(statusOf(h.state.players[1]!).poisoned).toBe(false);
  await poisoner.hooks.onNight!(h.night);
  expect(statusOf(h.state.players[2]!).poisoned).toBe(true);
  for (let index = 0; index < 2; index++) await poisoner.hooks.onAbilityLost!(h.ctx, { reason: 'death' });
  expect(statusOf(h.state.players[2]!).poisoned).toBe(false);
  expect(h.ctx.state.poison).toBeUndefined();
});

const suicide: DeathEvent = { player: { seat: 1, alive: false }, tags: ['demon-ability'], sourceSeat: 1, phase: 'night' };

it('Imp succession offers only living Minions and changes the selected real role', async () => {
  const h = harness(['imp', 'poisoner', 'poisoner', 'chef'], [[2]], [1, 3]);
  await imp.hooks.onDeath!(h.ctx, suicide);
  expect(h.state.players.map(player => player.role)).toEqual(['imp', 'imp', 'poisoner', 'chef']);
  expect(h.questions).toContainEqual(expect.objectContaining({
    type: 'choosePlayer', candidates: [{ seat: 2, alive: true }],
  }));
});

it('Imp opens no succession decision when there is no living Minion', async () => {
  const h = harness(['imp', 'poisoner', 'chef'], [], [1, 2]);
  await imp.hooks.onDeath!(h.ctx, suicide);
  expect(h.state.players.map(player => player.role)).toEqual(['imp', 'poisoner', 'chef']);
  expect(h.state.journal.entries).toEqual([]);
});

it('execution and another Demon attack never trigger Imp suicide succession', async () => {
  const h = harness(['imp', 'poisoner'], [], [1]);
  await imp.hooks.onDeath!(h.ctx, { ...suicide, tags: ['execution'], sourceSeat: null, phase: 'day' });
  await imp.hooks.onDeath!(h.ctx, { ...suicide, sourceSeat: 2 });
  expect(h.state.players[1]!.role).toBe('poisoner');
  expect(h.state.journal.entries).toEqual([]);
});
