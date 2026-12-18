import { expect, it } from 'vitest';
import { createDayBus, type DecisionGateway, type NightContext, type StorytellerQuestion } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { executeSeat } from '../../core/src/day/execution.js';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createTestHost } from '../../core/test/production-test-host.js';
import { createOfficialRegistry } from '../src/registry.js';
import { cannibalInheritedState } from '../src/interactions/cannibal/inheritance-policy.js';

function fixture(roles: string[], answers: unknown[] = []) {
  const registry = createOfficialRegistry();
  const state = testState('night', 2, roles.map((role, index) => testPlayer(index + 1,
    { role, alignment: ['minion', 'demon'].includes(registry.get(role)!.team) ? 'evil' : 'good' })));
  const questions: StorytellerQuestion[] = [];
  const scripted = createStubDecisionGateway(answers, { autoConfirm: true });
  const gateway: DecisionGateway = { ...scripted, open(request) {
    questions.push(request.question as StorytellerQuestion);
    return scripted.open(request);
  } };
  const { factory, deathResolver } = createTestHost(state, registry, gateway);
  const ctx = (seat: number) => factory.buildContext(state.players[seat - 1]!);
  const night = (seat: number) => factory.buildNightContext({ owner: state.players[seat - 1]!, role: roles[seat - 1]!,
    nightNumber: 3, night: { insert() {}, suppress() {}, suppressWake() {}, awaken() {} } });
  const bus = createDayBus(state, { registry, buildContext: player => factory.buildContext(player),
    buildGrantedContext: grant => factory.buildGrantedContext!(grant) });
  const reference = () => {
    const question = questions.at(-1);
    if (question?.type !== 'freeform') throw new Error('缺少说书人核定');
    return question.reference;
  };
  const messages = (seat: number) => state.journal.entries.flatMap(entry => entry.audience.kind === 'seat' && entry.audience.seat === seat
    && entry.event.type === 'information.received' ? [entry.event.actualMessage] : []);
  return { ctx, night, state, registry, questions, factory, reference, messages, bus,
    execute: (seat: number) => executeSeat(state, seat, { registry, bus, deathResolver }) };
}

const mathAnswer = (count: number) => ({ reference: { type: 'abilityMalfunctionCount', count }, message: { type: 'abilityMalfunctionCount', count } });

it.each([0, 1])('提线木偶模拟共情者得到 %i，按实际差异计数，重复失常只计一人', async count => {
  const output = { type: 'evilNeighborCount', count };
  const h = fixture(['marionette', 'mathematician', 'imp', 'soldier'], [output, output, mathAnswer(count)]);
  Object.assign(h.state.setup, { setupChoices: new Map([[1, { disguise: 'empath' }]]) });
  const role = h.registry.get('marionette')!;
  await role.hooks.onSetup!(h.ctx(1));
  const ctx = h.night(1);
  const plans = role.hooks.onNightSchedule!({ character: ctx.character, self: ctx.self, players: ctx.players, state: ctx.state,
    ability: ctx.ability, nightNumber: 3 });
  await plans![0]!.action(ctx);
  await plans![0]!.action(ctx);
  await h.registry.get('mathematician')!.hooks.onNight!(h.night(2));
  expect(h.reference()).toMatchObject({ candidates: count ? [1] : [], uncertainty: [], truth: { count },
    evidence: count ? expect.arrayContaining([expect.objectContaining({ ruleId: 'mathematician-marionette', certainty: 'automatic', seat: 1 })]) : [] });
  expect(h.reference()).not.toHaveProperty('resolutions');
  expect(h.messages(2)).toEqual([mathAnswer(count).message]);
});

it.each([false, true])('模拟保护待核定，已有可比较的错误信息时不重复追问（%s）', async mismatch => {
  const h = fixture(['marionette', 'mathematician', 'imp', 'soldier'], [[4], mathAnswer(Number(mismatch))]);
  const simulated = h.ctx(1).simulate('monk', ['ward']);
  await h.registry.get('monk')!.hooks.onNight!(Object.assign(simulated, { nightNumber: 3 }) as NightContext);
  await simulated.action.run('miss', async () => simulated.action.resolve({ outcome: 'noChange', reason: 'notDemon' }));
  if (mismatch) await simulated.action.run('information', async () => {
    await simulated.inform({ type: 'evilNeighborCount', count: 1 });
    simulated.action.resolve({ outcome: 'ineffective', referenceMessage: { type: 'evilNeighborCount', count: 0 } });
  });
  await h.registry.get('mathematician')!.hooks.onNight!(h.night(2));
  expect(h.reference()).toMatchObject({ candidates: mismatch ? [1] : [],
    uncertainty: mismatch ? [] : [{ ruleId: 'mathematician-marionette', certainty: 'assisted', seat: 1 }] });
});

it.each([false, true])('侍女只标记尚未醒来、确实增加数字的数学家（已醒 %s）', async awake => {
  const h = fixture(['chambermaid', 'mathematician', 'soldier', 'imp'], [[2, 3]]);
  h.state.nightAwakened = awake ? [2] : [];
  await h.registry.get('chambermaid')!.hooks.onNight!(h.night(1));
  expect(h.messages(1)).toEqual([{ type: 'wokeCount', count: 1 }]);
  if (awake) expect(h.reference()).not.toHaveProperty('expectedWakes');
  else expect(h.reference()).toMatchObject({ expectedWakes: [2] });
});

it('贤者获知含真正恶魔的另一组人，不会导致数学家多计一次', async () => {
  const pair = { type: 'demonKillerAmongTwo', players: [{ seat: 2 }, { seat: 4 }] };
  const h = fixture(['sage', 'imp', 'mathematician', 'spy'], [pair, mathAnswer(0)]);
  await h.registry.get('sage')!.hooks.onDeath!(h.ctx(1), { player: { seat: 1, alive: false }, phase: 'night', sourceSeat: 2, tags: ['demon-ability'] });
  expect(h.questions.some(question => question.type === 'registerPlayer')).toBe(false);
  expect(h.ctx(1).history.resolutions.at(-1)).toMatchObject({ referenceMessage: pair, actualMessage: pair });
  await h.registry.get('mathematician')!.hooks.onNight!(h.night(3));
  expect(h.reference()).toMatchObject({ candidates: [], truth: { count: 0 } });
});

it('食人魔选到真实间谍时不询问阵营，也不向食人魔透露间谍', async () => {
  const h = fixture(['ogre', 'spy', 'imp', 'soldier'], [[2]]);
  await h.registry.get('ogre')!.hooks.onFirstNight!(h.night(1));
  expect(h.ctx(1).self.alignment).toBe('evil');
  expect(h.questions.some(question => question.type === 'registerPlayer')).toBe(false);
  expect(h.messages(1)).toEqual([]);
});

it.each(['good', 'evil'] as const)('食人魔选择陌客，本次视为 %s 时只私下获知邪恶结果', async alignment => {
  const h = fixture(['ogre', 'recluse', 'imp', 'soldier'], [[2], { alignment }]);
  await h.registry.get('ogre')!.hooks.onFirstNight!(h.night(1));
  expect(h.ctx(1).self.alignment).toBe(alignment);
  expect(h.messages(1)).toEqual(alignment === 'evil' ? [{ type: 'identity', role: 'ogre', alignment }] : []);
  expect(h.messages(2)).toEqual([]);
});

it('召唤师与陌客同时改变身份时，只解释影响钟表匠距离的那一次变化', async () => {
  const message = { type: 'demonMinionDistance', count: 1 };
  const h = fixture(['clockmaker', 'summoner', 'soldier', 'poisoner', 'recluse', 'imp', 'soldier', 'saint'], [message]);
  await h.registry.get('clockmaker')!.hooks.onFirstNight!(h.night(1));
  expect(h.reference()).toMatchObject({ truth: { count: 2 }, registrationFactors: expect.arrayContaining([expect.objectContaining({ message, seats: [5] })]) });
  expect(h.messages(1)).toEqual([message]);
});

it.each([true, false])('召唤师只有在改变钟表匠数字时才提示（有其他爪牙 %s）', async minion => {
  const h = fixture(['clockmaker', 'summoner', minion ? 'poisoner' : 'soldier', 'saint']);
  await h.registry.get('clockmaker')!.hooks.onFirstNight!(h.night(1));
  expect(h.messages(1)).toEqual([{ type: 'demonMinionDistance', count: minion ? 1 : 0 }]);
  if (minion) expect(h.reference()).toMatchObject({ registrationResults: h.messages(1) });
  else expect(h.reference()).not.toHaveProperty('registrationResults');
});

it.each([
  { first: true, guess: 'soldier', count: 1 },
  { first: true, guess: 'saint', count: 0 },
  { first: false, guess: 'soldier', count: 0 },
])('食人族按猜测时的角色继承杂耍艺人结果（首日 $first，猜 $guess）', async ({ first, guess, count }) => {
  const h = fixture(['cannibal', 'juggler', 'soldier', 'imp']);
  h.state.phase = 'day';
  if (!first) h.state.dayNumber = 1;
  await h.registry.get('juggler')!.hooks.onDawn!(h.ctx(2), {});
  h.state.dayNumber = 2;
  await h.bus.emit({ type: 'publicClaim', player: { seat: 2, alive: true }, claim: { type: 'roleGuess', ability: 'juggler',
    guesses: [{ target: { seat: 3, alive: true }, role: guess }] } });
  await h.ctx(4).changeRole({ seat: 3, alive: true }, 'saint');
  await h.execute(2);
  expect(h.questions).toEqual([]);
  const grant = h.state.grantedAbilities!.find(g => g.seat === 1 && g.role === 'juggler')!;
  h.state.phase = 'night';
  const inherited = Object.assign(h.factory.buildGrantedContext!(grant), { nightNumber: 3 }) as NightContext;
  await h.registry.get('juggler')!.hooks.onNight!(inherited);
  await h.registry.get('juggler')!.hooks.onNight!(inherited);
  expect(h.questions).toEqual([]);
  expect(h.messages(1)).toEqual(first ? [{ type: 'jugglerCount', count }] : []);
  expect(h.messages(2)).toEqual([]);
});

it('缺少处决时的核定记录时只追问原玩家当天的猜测，拒绝超过猜测次数的答案', async () => {
  const h = fixture(['cannibal', 'juggler', 'soldier', 'imp'], [true, { type: 'jugglerCount', count: 2 }]);
  h.state.phase = 'day';
  const ctx = h.ctx(1);
  const claim = { type: 'roleGuess' as const, ability: 'juggler', guesses: [{ target: { seat: 3 }, role: 'soldier' }] };
  const history = { ...ctx.history, claims: [2, 3].map(seat => ({ seat, day: 2, phase: 'day' as const, claim })) };
  const event = { player: { seat: 2, alive: false }, died: true, deceasedIdentity: { role: 'juggler', team: 'townsfolk', alignment: 'good' } } as const;
  await expect(cannibalInheritedState({ ...ctx, history }, event, 'juggler')).rejects.toThrow('scripted answer did not pass validation');
  expect(h.reference()).toMatchObject({ sourceSeat: 2, guesses: [{ target: 3, role: 'soldier' }] });
  expect(h.messages(1)).toEqual([]);
});
