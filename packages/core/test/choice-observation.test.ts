import { expect, it } from 'vitest';
import { createTestHost } from './production-test-host.js';
import { makeRegistry, testPlayer, testState } from './night-test-kit.js';
import { createStubDecisionGateway } from '../src/testing/index.js';
import { journalEntriesFor } from '../src/journal/index.js';

it('选人观察在能力继续前完成，后续现读醉毒及阵营，真相日志不公开', async () => {
  const registry = makeRegistry([{ id: 'target', team: 'outsider', hooks: { onChosen: async (ctx, event) => {
    await ctx.update(draft => { draft.effects.create({ target: event.chooser.seat, kind: 'drunk' }); });
    await ctx.changeAlignment(ctx.self, 'evil');
  } } }]);
  const state = testState('night', 1, [testPlayer(1), testPlayer(2, { role: 'target' })]);
  const host = createTestHost(state, registry, createStubDecisionGateway([[2]]));
  const actor = host.factory.buildContext(state.players[0]!);
  await actor.choose.player({ prompt: 'choose', candidates: [{ seat: 2, alive: true }] });
  expect(actor.self.status.drunk).toBe(true);
  expect(state.players[1]!.alignment).toBe('evil');
  expect(state.journal.entries.some(entry => entry.event.type === 'alignment.changed')).toBe(true);
  expect(journalEntriesFor(state.journal, { kind: 'player', seat: 2 })).toEqual([]);
});

it('不把白天选择送入夜间选择观察，模拟模式仍明确标识', async () => {
  const modes: string[] = [];
  const registry = makeRegistry([{ id: 'target', team: 'outsider', hooks: { onChosen: async (_ctx, event) => { modes.push(event.mode); } } }]);
  const state = testState('day', 1, [testPlayer(1), testPlayer(2, { role: 'target' })]);
  const host = createTestHost(state, registry, createStubDecisionGateway([[2], [2]]));
  await host.factory.buildContext(state.players[0]!).choose.player({ prompt: 'day', candidates: [{ seat: 2, alive: true }] });
  state.phase = 'night';
  await host.factory.buildContext(state.players[0]!).simulate('target', ['simulated']).choose.player({ prompt: 'night', candidates: [{ seat: 2, alive: true }] });
  expect(modes).toEqual(['simulated']);
});
