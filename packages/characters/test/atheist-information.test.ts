import { expect, it } from 'vitest';
import type { DecisionGateway, StorytellerQuestion } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createTestHost } from '../../core/test/production-test-host.js';
import { createOfficialRegistry } from '../src/registry.js';
import { grantedRolesFixture } from './granted-roles-fixture.js';

async function table(roles: string[], answers: unknown[], start = true) {
  const registry = createOfficialRegistry();
  const state = testState('night', 0, roles.map((role, index) => testPlayer(index + 1, { role })));
  const questions: StorytellerQuestion[] = [];
  const scripted = createStubDecisionGateway(answers);
  const gateway: DecisionGateway = { ...scripted, open(request) {
    if (request.kind === 'storyteller') questions.push(request.question as StorytellerQuestion);
    return scripted.open(request);
  } };
  const { factory } = createTestHost(state, registry, gateway, [...roles, 'imp', 'poisoner']);
  const ctx = (seat: number) => factory.buildContext(state.players[seat - 1]!);
  const hooks = (seat: number) => registry.get(state.players[seat - 1]!.role)!.hooks;
  if (start) await hooks(1).onSetup!(ctx(1));
  const night = (seat: number) => {
    const owner = state.players[seat - 1]!;
    return factory.buildNightContext({ owner, role: owner.role, nightNumber: state.dayNumber + 1,
      night: { insert() {}, suppress() {}, suppressWake() {}, awaken() {} } });
  };
  const received = (seat: number) => state.journal.entries.flatMap(entry => entry.audience.kind === 'seat' && entry.audience.seat === seat
    && entry.event.type === 'information.received' ? [entry.event.actualMessage] : []);
  return { state, questions, hooks, ctx, received, first: (seat: number) => hooks(seat).onFirstNight!(night(seat)),
    later: (seat: number) => hooks(seat).onNight!(night(seat)) };
}

const count = (count: number) => ({ type: 'evilNeighborCount', count });

it('无神论者死亡后，调查员仍能在没有爪牙时获知两名玩家与剧本内的爪牙', async () => {
  const pair = { type: 'twoPlayersOneRole', players: [{ seat: 3 }, { seat: 4 }], role: 'poisoner' };
  const h = await table(['atheist', 'investigator', 'empath', 'monk', 'soldier'], [pair]);
  h.state.players[0]!.alive = false;
  await h.first(2);
  const question = h.questions.at(-1);
  expect(question).toMatchObject({ reference: { informationOverride: 'atheist', truth: { type: 'noMinions' } } });
  if (question?.type !== 'freeform' || question.form?.type !== 'informationPlan') throw new Error('缺少信息裁定');
  const options = question.form.plan.options.map(option => option.message);
  expect(options).toContainEqual({ type: 'noMinions' });
  expect(options).toContainEqual(pair);
  expect(options).not.toContainEqual({ ...pair, role: 'imp' });
  expect(h.received(2)).toEqual([pair]);
  expect(h.ctx(2).self.status).toMatchObject({ drunk: false, poisoned: false });
});

it('自由告知不产生醉毒或数学家异常，真实中毒造成的错误仍计入', async () => {
  const reference = { type: 'abilityMalfunctionCount', count: 1 };
  const h = await table(['atheist', 'empath', 'chef', 'mathematician', 'soldier'],
    [count(2), { type: 'evilNeighborPairs', count: 1 }, { reference, message: { ...reference, count: 0 } }]);
  await h.first(2);
  expect(h.ctx(2).history.resolutions.at(-1)).toMatchObject({ outcome: 'effective', referenceMessage: count(0), actualMessage: count(2) });
  expect(h.ctx(2).self.status).toMatchObject({ drunk: false, poisoned: false });
  await h.ctx(5).update(draft => { draft.effects.create({ target: 3, kind: 'poisoned' }); });
  await h.first(3);
  await h.first(4);
  expect(h.questions.at(-1)).toMatchObject({ reference: { candidates: [3], truth: reference },
    form: { type: 'subjectiveInformation', policy: 'unrestricted' } });
  expect(h.received(4)).toEqual([{ ...reference, count: 0 }]);
});

it('占卜师保留干扰项和原选目标，送葬者可更改被处决者的角色', async () => {
  const reading = { type: 'demonAmongTwo', players: [{ seat: 4 }, { seat: 5 }], yes: false };
  const executed = { type: 'executedRole', player: { seat: 5 }, role: 'imp' };
  const h = await table(['atheist', 'fortuneteller', 'undertaker', 'monk', 'soldier'], [[4], [4, 5], reading, executed]);
  await h.first(2);
  expect(h.questions.at(-1)).toMatchObject({ reference: { truth: { ...reading, yes: true }, decisiveRedHerring: 4 } });
  expect(h.received(2)).toEqual([reading]);
  h.state.dayNumber = 1;
  await h.hooks(3).onOtherDeath!(h.ctx(3), { player: { seat: 5, alive: false }, sourceSeat: null, phase: 'day', tags: ['execution'] });
  await h.later(3);
  expect(h.questions.at(-1)).toMatchObject({ reference: { truth: { ...executed, role: 'soldier' } } });
  expect(h.received(3)).toEqual([executed]);
});

it('私访的参考、真假标注与自由裁定原因只留给说书人', async () => {
  const question = '今天是第一天吗？';
  const actual = { type: 'artistAnswer', question, answer: 'no' };
  const statements = { type: 'savantStatements', statements: ['第一条', '第二条'] };
  const h = await table(['atheist', 'artist', 'savant', 'monk', 'soldier'],
    [{ reference: { ...actual, answer: 'yes' }, message: actual }, { ...statements, truths: [true, true] }]);
  h.state.phase = 'day';
  h.state.dayNumber = 1;
  const visit = { player: { seat: 2, alive: true }, request: { type: 'artist' as const, question } };
  await h.hooks(2).onPrivateVisit!(h.ctx(2), visit);
  await h.hooks(2).onPrivateVisit!(h.ctx(2), visit);
  await h.hooks(3).onPrivateVisit!(h.ctx(3), { player: { seat: 3, alive: true }, request: { type: 'savant' } });
  expect(h.received(2)).toEqual([actual]);
  expect(h.received(3)).toEqual([statements]);
  expect(h.questions).toMatchObject([
    { form: { policy: 'unrestricted' }, reference: { informationOverride: 'atheist' } },
    { form: { truthPolicy: 'unrestricted' }, reference: { informationOverride: 'atheist' } },
  ]);
  const visible = h.state.journal.entries.filter(entry => entry.audience.kind !== 'truth');
  expect(JSON.stringify(visible)).not.toMatch(/informationOverride|atheist|无神论者|truths|referenceMessage/);
  expect(JSON.stringify(h.state.journal.entries)).not.toContain('informationOverride');
});

it.each([
  [3, 3, 'demonKillerAmongTwo'],
  [4, 5, 'choirboyDemon'],
] as const)('说书人用小恶魔杀死 %i 号后，可以照常选择信息而不伪造恶魔座位', async (target, recipient, type) => {
  const registry = createOfficialRegistry();
  const game = await grantedRolesFixture(registry.get('atheist')!, {
    seats: ['atheist', 'driver', 'sage', 'king', 'choirboy', 'villager', 'other'],
    extras: ['imp', 'sage', 'king', 'choirboy'].map(role => registry.get(role)!),
    decide(question) {
      if (question.form?.type === 'abilitySet') return ['imp'];
      if (question.type === 'choosePlayer') return [target];
      if (question.form?.type === 'informationPlan') {
        const plan = question.form.plan;
        expect(question.reference).toMatchObject({ informationOverride: 'atheist' });
        expect(question.reference).not.toHaveProperty('truth');
        expect(plan.options).toHaveLength(type === 'choirboyDemon' ? 7 : 21);
        return { planId: plan.id, revision: plan.revision, optionId: plan.options[0].id };
      }
    },
  });
  await game.next();
  expect(game.messages(recipient).at(-1)).toMatchObject({ type });
});

it('没有开局效力或无神论者已离场时，健康的共情者仍只能发送真实数字', async () => {
  for (const start of [false, true]) {
    const h = await table(['atheist', 'empath', 'chef', 'monk', 'soldier'], [count(0)], start);
    if (start) h.state.players[0]!.role = 'chef';
    await h.first(2);
    const question = h.questions.at(-1);
    if (question?.type !== 'freeform' || question.form?.type !== 'informationPlan') throw new Error('缺少信息裁定');
    expect(question.form.plan.options.map(option => option.message)).toEqual([count(0)]);
    expect(question.reference).not.toHaveProperty('informationOverride');
  }
});
