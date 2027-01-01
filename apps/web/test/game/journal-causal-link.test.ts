import { expect, it } from 'vitest';
import { journalEntriesFor, createNightScheduler, runNight } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { officialCharacters } from '@ticktale/characters';
import { createCharacterRegistry } from '../../../../packages/characters/src/registry';
import { createTestHost } from '../../../../packages/core/test/production-test-host';
import { testPlayer, testState } from '../../../../packages/core/test/night-test-kit';
import { summarizeJournal } from '../../src/features/game/journal/journalSummary';
import { journalEntry } from '../fixtures/journal';

it('keeps one global choice and one anonymous public notice when a Fearmonger changes target', async () => {
  const state = testState('night', 0, ['princess', 'soldier', 'fearmonger'].map((role, index) =>
    testPlayer(index + 1, { role, alignment: index === 2 ? 'evil' : 'good' })));
  const registry = createCharacterRegistry(officialCharacters);
  const host = createTestHost(state, registry, createStubDecisionGateway([[1], [1], [2]], { autoConfirm: true }));
  for (const day of [0, 1, 2]) {
    state.dayNumber = day;
    await runNight(state, { registry, scheduler: createNightScheduler(state, registry), buildContext: role => host.factory.buildNightContext(role) });
  }
  const rows = summarizeJournal(state.journal.entries, { storyteller: true });
  expect(rows.map(row => row.text)).toEqual([1,1,2].map(target => `3号恐惧之灵选择了${target}号。`));
  const personal = journalEntriesFor(state.journal, { kind: 'player', seat: 2 });
  expect(summarizeJournal(personal, { selfSeat: 2 }).map(row => row.text)).toEqual(Array(2).fill('恐惧之灵选定了新的目标。'));
});

it('summarizes the actual charge and all three subsequent attacks once per night', async () => {
  const state = testState('night', 1, ['princess', 'virgin', 'slayer', 'klutz', 'goblin', 'po'].map((role, index) =>
    testPlayer(index + 1, { role, alignment: index >= 4 ? 'evil' : 'good' })));
  const registry = createCharacterRegistry(officialCharacters);
  const host = createTestHost(state, registry, createStubDecisionGateway([[], [1], [2], [3]], { autoConfirm: true }));
  for (const day of [1, 2]) {
    state.dayNumber = day;
    await runNight(state, { registry, scheduler: createNightScheduler(state, registry), buildContext: role => host.factory.buildNightContext(role) });
  }
  expect(state.players.filter(player => !player.alive).map(player => player.seat)).toEqual([1, 2, 3]);
  const rows = summarizeJournal(state.journal.entries, { storyteller: true }).map(row => row.text);
  expect(rows).toEqual(['6号珀完成蓄力，下一夜可袭击3名玩家。', '6号珀先后袭击了1号、2号和3号，3人全部死亡。']);
  expect(rows[0]).not.toMatch(/后续|结算/);
  expect(rows[1]?.match(/死亡/g)).toHaveLength(1);
  for (const seat of [1, 2, 3]) expect(rows[1]?.split(`${seat}号`)).toHaveLength(2);
});

it('distinguishes the absent role, the host ruling and the demon’s delegated exchange', async () => {
  const state = testState('night', 1, ['princess', 'virgin', 'slayer', 'barber', 'goblin', 'ojo'].map((role, index) =>
    testPlayer(index + 1, { role, alignment: index >= 4 ? 'evil' : 'good' })));
  const registry = createCharacterRegistry(officialCharacters);
  const host = createTestHost(state, registry, createStubDecisionGateway(['king', [4], [1, 2]], { autoConfirm: true }));
  await runNight(state, { registry, scheduler: createNightScheduler(state, registry), buildContext: role => host.factory.buildNightContext(role) });
  expect(state.players.slice(0, 2).map(player => player.role)).toEqual(['virgin', 'princess']);
  const rows = summarizeJournal(state.journal.entries, { storyteller: true }).map(row => row.text);
  expect(rows[0]).toMatch(/奥赫.*国王.*说书人.*4号/);
  expect(rows[1]).toMatch(/理发师.*6号.*交换.*1号.*2号/);
  const personal = journalEntriesFor(state.journal, { kind: 'player', seat: 6 });
  const own = summarizeJournal(personal, { selfSeat: 6 }).map(row => row.text).join('');
  expect(own).toContain('交换');
  expect(own).not.toMatch(/理发师|说书人|4号|贞洁者|公主/);
});

it('joins an actual Imp attack to the Mayor substitution', async () => {
  const state = testState('night', 1, ['princess', 'mayor', 'soldier', 'goblin', 'imp'].map((role, index) =>
    testPlayer(index + 1, { role, alignment: index >= 3 ? 'evil' : 'good' })));
  const registry = createCharacterRegistry(officialCharacters);
  const host = createTestHost(state, registry, createStubDecisionGateway([[2], [1]], { autoConfirm: true }));
  const scheduler = createNightScheduler(state, registry);
  await runNight(state, { registry, scheduler, buildContext: role => host.factory.buildNightContext(role) });
  const rows = summarizeJournal(state.journal.entries, { storyteller: true });
  expect(rows.map(row => row.text)).toEqual(['5号小恶魔袭击了2号镇长，1号代为死亡。']);
});

it.each(['summoner', 'alchemist', 'pixie'])('links the real %s decision and information delivery into one journal summary', async role => {
  const state = testState('night', 0, [testPlayer(1, { role }), testPlayer(4, { role: 'monk' })]);
  const registry = createCharacterRegistry([{ id: role, team: 'townsfolk', hooks: {} }]);
  const answers = role === 'summoner' ? [['washerwoman', 'nightwatchman', 'heretic']]
    : role === 'alchemist' ? [{ confirmed: true }] : [[4]];
  const host = createTestHost(state, registry, createStubDecisionGateway(answers));
  const ctx = host.factory.buildContext(state.players[0]!);
  if (role === 'summoner') {
    await ctx.storyteller.decide({ type: 'freeform', prompt: '选择伪装',
      schema: { parse: value => value as string[] } });
    await ctx.inform({ type: 'demonBluffs', bluffs: ['washerwoman', 'nightwatchman', 'heretic'] });
  } else if (role === 'alchemist') {
    await ctx.storyteller.decide({ type: 'freeform', prompt: '确认能力', form: { type: 'confirmation' },
      schema: { parse: value => value as { confirmed: boolean } } });
    await ctx.inform({ type: 'roleInPlay', role: 'witch' });
  } else {
    await ctx.storyteller.decide({ type: 'choosePlayer', prompt: '选择小精灵信息', candidates: [{ seat: 4, alive: true }], count: { min: 1, max: 1 } });
    await ctx.inform({ type: 'roleInPlay', role: 'monk' });
  }
  const rows = summarizeJournal(state.journal.entries, { storyteller: true });
  expect(rows).toHaveLength(1);
  expect(rows[0]!.entries).toHaveLength(2);
  expect(rows[0]!.text).not.toMatch(/说书人为|说书人确认|选定了/);
  expect(state.journal.entries[1]!.actionId).toBe(state.journal.entries[0]!.actionId);
  const personal = journalEntriesFor(state.journal, { kind: 'player', seat: 1 });
  expect(personal).toHaveLength(1);
  expect(personal[0]).toMatchObject({ actionId: 'a1', event: { type: 'information.received' } });
  expect(personal[0]!.presentation).toBeUndefined();
  expect(summarizeJournal(personal, { selfSeat: 1 })[0]!.text).not.toMatch(/说书人|4号/);
});

it('uses an old receipt presentation to correlate its ruling without changing the original journal', () => {
  const actionId = 'old-alchemist';
  const entries = [
    journalEntry(1, { type: 'ruling.made', role: 'alchemist', abilityKey: 'decision', rule: 'freeform', answer: true },
      { actionId, actorSeat: 3, presentation: { actionId, groupId: actionId, stepIndex: 0 } }),
    journalEntry(2, { type: 'information.received', recipientSeat: 3, displayRole: 'alchemist', channel: 'ability', actualMessage: { type: 'roleInPlay', role: 'witch' } },
      { actorSeat: 3, presentation: { actionId, groupId: actionId, stepIndex: 1 } }),
  ];
  const rows = summarizeJournal(entries, { storyteller: true });
  expect(rows).toHaveLength(1);
  expect(rows[0]!.text).toContain('女巫');
  expect(rows[0]!.text).not.toContain('裁定');
  expect(entries[1]!.actionId).toBeUndefined();
});

it('does not repeat an implicit ability death as an unlinked life change', async () => {
  const state = testState('night', 0, [testPlayer(1, { role: 'assassin' }), testPlayer(4, { role: 'monk' })]);
  const registry = createCharacterRegistry([{ id: 'assassin', team: 'minion', hooks: {} }]);
  const host = createTestHost(state, registry, createStubDecisionGateway([[4]]));
  const ctx = host.factory.buildContext(state.players[0]!);
  const [target] = await ctx.storyteller.decide({ type: 'choosePlayer', prompt: '选择死亡目标', candidates: [{ seat: 4, alive: true }], count: { min: 1, max: 1 } });
  await ctx.kill(target!);
  ctx.action.resolve({ outcome: 'effective', targetSeat: 4 });
  const rows = summarizeJournal(state.journal.entries, { storyteller: true });
  expect(rows).toHaveLength(1);
  expect(rows[0]!.text.match(/死亡/g)).toHaveLength(1);
  expect(new Set(state.journal.entries.map(entry => entry.actionId)).size).toBe(1);
});
