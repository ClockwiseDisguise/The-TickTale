import { expect, it } from 'vitest';
import { createDecisionGateway } from '../src/ports/decision-gateway.js';
import { createStubDecisionGateway } from '../src/testing/stub-decision-gateway.js';
import { makeRegistry, testPlayer, testState } from './night-test-kit.js';
import { createTestHost } from './production-test-host.js';

function registry(seen: number[] = []) {
  return makeRegistry([
    { id: 'source', team: 'townsfolk', hooks: {} },
    { id: 'extra', team: 'minion', hooks: {} },
    { id: 'target', team: 'townsfolk', hooks: { onChosen: async ctx => { seen.push(ctx.self.seat); } } },
  ]);
}

it('returns rejected choices to the player and triggers only the approved target', async () => {
  const seen: number[] = [];
  const gateway = createDecisionGateway();
  const state = testState('night', 0, ['source', 'target', 'target'].map((role, i) => testPlayer(i + 1, { role })));
  const host = createTestHost(state, registry(seen), gateway);
  const grant = await host.factory.buildContext(state.players[0]!).grantAbility!({ role: 'extra', allowStorytellerOverrideChoice: true });
  const ctx = host.factory.buildGrantedContext!(grant);
  const work = ctx.choose.player({ prompt: '请选择一名玩家', candidates: state.players });
  try {
    const initial = gateway.pending()[0]!;
    expect(initial).toMatchObject({ kind: 'choose', ownerSeat: 1, question: { playerOnly: true } });
    gateway.answer(initial.id, [2]);
    await expect.poll(() => gateway.pending()[0]?.kind).toBe('storyteller');
    const review = gateway.pending()[0]!;
    expect(review.question).toMatchObject({ type: 'freeform', form: { type: 'confirmation' }, reference: { action: 'reviewChoice', targets: [2] } });
    expect(seen).toEqual([]);
    expect(() => gateway.answer(review.id, [3])).toThrow();
    gateway.answer(review.id, { confirmed: false });
    await expect.poll(() => gateway.pending()[0]?.kind).toBe('choose');
    const retried = gateway.pending()[0]!;
    expect(retried.id).not.toBe(initial.id);
    expect(retried.question).toMatchObject({ reselect: true, prompt: '请重新进行选择。请选择一名玩家' });
    expect(seen).toEqual([]);
    gateway.answer(retried.id, [3]);
    await expect.poll(() => gateway.pending()[0]?.kind).toBe('storyteller');
    gateway.answer(gateway.pending()[0]!.id, { confirmed: true });
    expect((await work).seat).toBe(3);
    expect(seen).toEqual([3]);
    await ctx.storyteller.decide({ type: 'freeform', prompt: '确认本次生效', form: { type: 'confirmation' },
      reference: { action: 'poison', targets: [3] }, schema: { parse: () => ({ confirmed: true }) } });
    expect(gateway.pending()).toEqual([]);
  } finally { gateway.close(); await work.catch(() => {}); }
});

it('reviews optional passes and role selections without substituting a storyteller choice', async () => {
  const gateway = createStubDecisionGateway([[], { confirmed: false }, [2], { confirmed: true },
    'target', { confirmed: false }, 'source', { confirmed: true }]);
  const state = testState('night', 0, [testPlayer(1, { role: 'source' }), testPlayer(2, { role: 'target' })]);
  const host = createTestHost(state, registry(), gateway);
  const grant = await host.factory.buildContext(state.players[0]!).grantAbility!({ role: 'extra', allowStorytellerOverrideChoice: true });
  const ctx = host.factory.buildGrantedContext!(grant);
  expect((await ctx.choose.player({ prompt: '可不选', candidates: state.players, optional: true }))?.seat).toBe(2);
  expect((await ctx.choose.role({ prompt: '选择角色', candidates: [{ id: 'target', name: '目标', team: 'townsfolk' },
    { id: 'source', name: '来源', team: 'townsfolk' }] })).id).toBe('source');
});

it('does not ask a second confirmation when an approved pass keeps the owner sober', async () => {
  const gateway = createStubDecisionGateway([[], { confirmed: true }]);
  const state = testState('night', 0, [testPlayer(1, { role: 'source' })]);
  const host = createTestHost(state, registry(), gateway);
  const grant = await host.factory.buildContext(state.players[0]!).grantAbility!({ role: 'extra', allowStorytellerOverrideChoice: true });
  const ctx = host.factory.buildGrantedContext!(grant);
  expect(await ctx.choose.player({ prompt: '选择自己自醉，或放弃', candidates: [ctx.self], optional: true })).toBeUndefined();
  await ctx.storyteller.decide({ type: 'freeform', prompt: '确认保持清醒', form: { type: 'confirmation' },
    reference: { action: 'selfDrunk', targets: [1], drunk: false }, schema: { parse: () => ({ confirmed: true }) } });
});

it('combines a storyteller-selected recipient with a player-approved role without another confirmation', async () => {
  const gateway = createStubDecisionGateway([[2], 'target', { confirmed: true }]);
  const state = testState('night', 0, [testPlayer(1, { role: 'source' }), testPlayer(2, { role: 'target' })]);
  const host = createTestHost(state, registry(), gateway);
  const grant = await host.factory.buildContext(state.players[0]!).grantAbility!({ role: 'extra', allowStorytellerOverrideChoice: true });
  const ctx = host.factory.buildGrantedContext!(grant);
  await ctx.storyteller.decide({ type: 'choosePlayer', prompt: '由说书人确定召唤对象', candidates: state.players, count: { min: 1, max: 1 } });
  await ctx.choose.role({ prompt: '由玩家选择角色', candidates: [{ id: 'target', name: '目标', team: 'townsfolk' }] });
  await ctx.storyteller.decide({ type: 'freeform', prompt: '确认召唤', form: { type: 'confirmation' },
    reference: { action: 'summon', targets: [2], role: 'target' }, schema: { parse: () => ({ confirmed: true }) } });
});
