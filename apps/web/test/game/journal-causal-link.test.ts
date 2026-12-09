import { expect, it } from 'vitest';
import { journalEntriesFor } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { createCharacterRegistry } from '../../../../packages/characters/src/registry';
import { createTestHost } from '../../../../packages/core/test/production-test-host';
import { testPlayer, testState } from '../../../../packages/core/test/night-test-kit';
import { summarizeJournal } from '../../src/features/game/journal/journalSummary';
import { journalEntry } from '../fixtures/journal';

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
