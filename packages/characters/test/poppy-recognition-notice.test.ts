import { expect, it } from 'vitest';
import { createDecisionGateway, type DecisionGateway, type StorytellerQuestion } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { createTestHost } from '../../core/test/production-test-host.js';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createOfficialRegistry } from '../src/registry.js';

it.each(['minionRecognition', 'demonRecognition'] as const)('waits for confirmation when Poppy blocks %s', async kind => {
  const registry = createOfficialRegistry();
  const state = testState('night', 0, ['poppygrower', 'poisoner', 'imp', 'chef', 'monk', 'soldier', 'mayor'].map((role, i) => testPlayer(i + 1, { role })));
  const gateway = createDecisionGateway();
  const host = createTestHost(state, registry, gateway);
  const system = registry.systemAbilities!.find(system => system.id === 'system-evil-information')!;
  const plan = system.plan(host.factory.systemView()).find(plan => plan.setup?.kind === kind)!;
  let done = false;
  const work = host.factory.runSystemAction(system.id, plan, 'recognition').then(() => { done = true; });
  try {
    await expect.poll(() => done || gateway.pending().length > 0).toBe(true);
    expect(done).toBe(false);
    const pending = gateway.pending()[0]!;
    expect(pending.question).toMatchObject({ prompt: '罂粟种植者在场，今晚恶魔与爪牙不相认。', form: { type: 'confirmation' },
      reference: { manualConfirmation: true } });
    gateway.answer(pending.id, { confirmed: true });
    await work;
    expect(state.journal.entries.some(entry => entry.event.type === 'information.received')).toBe(false);
  } finally { gateway.close(); await work.catch(() => {}); }
});

it('线下互认只唤醒真实接收者，只有提线时保留恶魔互认和伪装', () => {
  const registry = createOfficialRegistry({ physicalWakes: true });
  const system = registry.systemAbilities!.find(item => item.id === 'system-evil-information')!;
  function plans(role: string) {
    const state = testState('night', 0, ['marionette', 'imp', role, 'chef', 'monk', 'soldier', 'mayor']
      .map((role, index) => testPlayer(index + 1, { role })));
    const host = createTestHost(state, registry, createStubDecisionGateway([]));
    return system.plan(host.factory.systemView());
  }
  expect(plans('poisoner')[0]).toMatchObject({
    actorSeat: 3, setup: { kind: 'minionRecognition', recipientSeats: [3] },
  });
  expect(plans('empath').map(plan => plan.setup?.kind)).toEqual(['demonRecognition', 'demonBluffs']);
});

it('shows the Marionette label only to the Demon and only on a disclosed Minion', async () => {
  const registry = createOfficialRegistry();
  const state = testState('night', 0, ['poisoner', 'marionette', 'imp', 'chef', 'monk', 'soldier', 'mayor'].map((role, i) => testPlayer(i + 1, { role })));
  const host = createTestHost(state, registry, createStubDecisionGateway([true, true]));
  const system = registry.systemAbilities!.find(item => item.id === 'system-evil-information')!;
  for (const plan of system.plan(host.factory.systemView()).filter(item => item.key.startsWith('recognition:')))
    await host.factory.runSystemAction(system.id, plan, plan.key);
  const deliveries = state.journal.entries.flatMap(({event}) => event.type === 'information.received'
    && event.actualMessage.type === 'teamRecognition' ? [event] : []);
  expect(deliveries.map(row => row.recipientSeat)).toEqual([1, 3]);
  expect(deliveries[0]!.actualMessage).not.toHaveProperty('marionetteSeats');
  expect(deliveries[1]!.actualMessage).toMatchObject({ audience: 'demon', marionetteSeats: [2], minions: expect.arrayContaining([{seat: 2}]) });
});

it('asks once for a suppressed batch and still delivers both sides after the blocker dies', async () => {
  const registry = createOfficialRegistry();
  const state = testState('night', 0, ['poppygrower', 'poisoner', 'imp', 'chef', 'monk', 'soldier', 'mayor'].map((role, i) => testPlayer(i + 1, { role })));
  const base = createStubDecisionGateway([{ confirmed: true }, true, true]);
  const prompts: string[] = [];
  const gateway: DecisionGateway = { ...base, open: async request => {
    prompts.push((request.question as StorytellerQuestion).prompt);
    return base.open(request);
  } };
  const host = createTestHost(state, registry, gateway);
  const system = registry.systemAbilities!.find(item => item.id === 'system-evil-information')!;
  async function runBoth() {
    for (const plan of system.plan(host.factory.systemView()).filter(item => item.key.startsWith('recognition:'))) {
      await host.factory.runSystemAction(system.id, plan, plan.key);
    }
  }
  await runBoth();
  expect(prompts).toHaveLength(1);
  expect(state.journal.entries.some(row => row.event.type === 'information.received')).toBe(false);
  await host.deathResolver.submit({ target: { seat: 1, alive: true }, source: 'test:death' as never, sourceSeat: 3, tags: [] });
  await runBoth();
  const team = state.journal.entries.flatMap(({event}) => event.type === 'information.received'
    && event.actualMessage.type === 'teamRecognition' ? [event.recipientSeat] : []);
  expect(team).toEqual([2, 3]);
});

it('begins death-triggered recognition with the Poppy death notice', async () => {
  const registry = createOfficialRegistry();
  const state = testState('night', 1, ['poppygrower', 'poisoner', 'imp', 'chef', 'monk', 'soldier', 'mayor'].map((role, i) => testPlayer(i + 1, { role })));
  const base = createStubDecisionGateway([true]);
  const questions: StorytellerQuestion[] = [];
  const gateway: DecisionGateway = { ...base, open: async request => {
    questions.push(request.question as StorytellerQuestion);
    return base.open(request);
  } };
  const host = createTestHost(state, registry, gateway);
  await host.deathResolver.submit({ target: { seat: 1, alive: true }, source: 'test:death' as never, sourceSeat: 3, tags: [] });
  const system = registry.systemAbilities!.find(system => system.id === 'system-evil-information')!;
  const plan = system.plan(host.factory.systemView()).find(plan => plan.setup?.kind === 'minionRecognition')!;
  await host.factory.runSystemAction(system.id, plan, 'death-recognition');
  expect(questions[0]!.prompt.startsWith('罂粟种植者死亡。')).toBe(true);
  expect(state.journal.entries.some(entry => entry.event.type === 'information.received' && entry.event.actualMessage.type === 'teamRecognition')).toBe(true);
});
