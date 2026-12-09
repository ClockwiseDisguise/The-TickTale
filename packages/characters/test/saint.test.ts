import { expect, it } from 'vitest';
import { createGameEngine, type Alignment, type InformationPlanForm } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createTestHost } from '../../core/test/production-test-host.js';
import { saint, createOfficialRegistry } from '../src/index.js';

function harness(alignment: Alignment = 'good') {
  const state = testState('night', 1, [testPlayer(1, { role: 'saint', alignment }), testPlayer(2, { role: 'imp', alignment: 'evil' })]);
  const host = createTestHost(state, createOfficialRegistry(), createStubDecisionGateway([], { autoConfirm: true }));
  return { state, ctx: () => host.factory.buildContext(state.players[0]!), actor: host.factory.buildContext(state.players[1]!) };
}

it.each([
  ['good', ['execution'], 'evil'], ['evil', ['execution'], 'good'],
  ['good', ['demon-ability'], null], ['good', ['pierce'], null],
] as const)('Saint %s death from %j yields %s only at the execution checkpoint', async (alignment, tags, winner) => {
  const h = harness(alignment);
  await h.actor.kill({ seat: 1, alive: true }, { tags });
  const verdict = await saint.hooks.winClaim!(h.ctx(), { trigger: 'execution', current: null });
  expect(verdict).toEqual(winner === null ? null : { winner, reason: 'saint-executed' });
  expect(await saint.hooks.winClaim!(h.ctx(), { trigger: 'death', current: null })).toBeNull();
});

it('preserves an execution claim through death but drops it after a real role change', async () => {
  const h = harness();
  await h.actor.kill({ seat: 1, alive: true }, { tags: ['execution'] });
  expect(await saint.hooks.winClaim!(h.ctx(), { trigger: 'execution', current: null })).not.toBeNull();
  await h.actor.changeRole({ seat: 1, alive: false }, 'monk');
  expect(await saint.hooks.winClaim!(h.ctx(), { trigger: 'execution', current: null })).toBeNull();
});

it.each([false, true])('settles execution after a real nomination without confusing an earlier Saint night death (night death: %s)', async nightDeath => {
  const gateway = createStubDecisionGateway([[5], ...(nightDeath ? [[3], [4]] : []), ...Array(6).fill('inFavor')], { autoConfirm: true });
  const open = gateway.open.bind(gateway);
  gateway.open = request => {
    const form = (request.question as { form?: InformationPlanForm }).form;
    if (form?.type === 'informationPlan') return Promise.resolve(request.parse({
      planId: form.plan.id, revision: form.plan.revision, optionId: form.plan.options[0]!.id,
    }));
    return open(request);
  };
  const roles = ['soldier', 'washerwoman', 'librarian', 'saint', 'poisoner', 'imp'];
  const engine = createGameEngine({ registry: createOfficialRegistry(), gateway,
    random: { next: () => 0, int: min => min, pick: items => items[0]!, shuffle: items => items } });
  await engine.start({ gameId: 'saint-execution' as never,
    script: { roles, minPlayers: 6, maxPlayers: 6 },
    seats: roles.map((role, index) => ({ seat: index + 1, role })), options: { spectatorVisibility: 'public' } });
  const actor = { kind: 'storyteller' } as const;
  await engine.dispatch({ type: 'enterDay', actor });
  if (nightDeath) {
    await engine.dispatch({ type: 'endDay', actor });
    await engine.dispatch({ type: 'enterNight', actor });
    expect(engine.state.players[3]!.alive).toBe(false);
    expect((await engine.dispatch({ type: 'enterDay', actor })).ended).toBe(false);
  }
  const nominee = nightDeath ? 3 : 4;
  const tally = await engine.dispatch({ type: 'nominate', actor: { kind: 'player', seat: 1 }, nominee });
  expect(tally.nomination).toMatchObject({ nominee, result: 'passed' });
  const end = await engine.dispatch({ type: 'endDay', actor });
  expect(end.ended).toBe(!nightDeath);
  expect(engine.state.status).toBe(nightDeath ? 'running' : 'ended');
  expect(engine.state.verdict).toEqual(nightDeath ? null : { winner: 'evil', reason: 'saint-executed' });
  expect(engine.state.players[nominee - 1]!.alive).toBe(false);
});
