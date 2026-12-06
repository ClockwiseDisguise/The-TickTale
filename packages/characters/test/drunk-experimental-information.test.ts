import { expect, it } from 'vitest';
import { runNight, type GameInformation } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { createTestHost } from '../../core/test/production-test-host.js';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createCharacterRegistry } from '../src/registry.js';
import { drunk } from '../src/outsiders/drunk.js';
import { noble } from '../src/townsfolk/noble.js';
import { steward } from '../src/townsfolk/steward.js';
import { knight } from '../src/townsfolk/knight.js';
import { shugenja } from '../src/townsfolk/shugenja.js';

const cases: readonly { disguise: string; message: GameInformation }[] = [
  { disguise: 'noble', message: { type: 'noblePlayers', players: [{ seat: 1 }, { seat: 2 }, { seat: 3 }] } },
  { disguise: 'steward', message: { type: 'stewardPlayer', player: { seat: 2 } } },
  { disguise: 'knight', message: { type: 'knightPlayers', players: [{ seat: 2 }, { seat: 3 }] } },
  { disguise: 'shugenja', message: { type: 'shugenjaDirection', direction: 'clockwise' } },
];

it.each(cases)('late-created Drunk $disguise delivers first simulated information once without reinserting a past slot', async ({ disguise, message }) => {
  const changer = { id: 'changer', team: 'townsfolk' as const, order: 400, hooks: { onNight: async (ctx: import('@ticktale/core').NightContext) => {
    if (ctx.players[0]!.role !== 'drunk') await ctx.changeRole({ seat: 1, alive: true }, 'drunk');
  } } };
  const registry = createCharacterRegistry([drunk, noble, steward, knight, shugenja, changer,
    { id: 'monk', team: 'townsfolk', hooks: {} }, { id: 'imp', team: 'demon', hooks: {} },
    { id: 'poisoner', team: 'minion', hooks: {} }]);
  const state = testState('night', 3, [testPlayer(1, { role: 'monk' }), testPlayer(2, { role: 'changer' }),
    testPlayer(3, { role: 'imp', alignment: 'evil' }), testPlayer(4, { role: 'poisoner', alignment: 'evil' })]);
  const host = createTestHost(state, registry, createStubDecisionGateway([disguise, message], { autoConfirm: true }));
  await runNight(state, { registry, buildContext: request => host.factory.buildNightContext(request) });
  state.dayNumber++;
  await runNight(state, { registry, buildContext: request => host.factory.buildNightContext(request) });
  const receipts = state.journal.entries.filter(entry => entry.event.type === 'information.received' && entry.event.channel === 'ability');
  expect(receipts).toHaveLength(1);
  expect(receipts[0]).toMatchObject({ audience: { kind: 'seat', seat: 1 }, event: { displayRole: disguise, actualMessage: message } });
  expect(state.players[0]!.role).toBe('drunk');
  expect(state.journal.entries.filter(entry => entry.event.type === 'action.started' && entry.event.role === disguise))
    .toMatchObject([{ actorSeat: 1, event: { mode: 'simulated', sourceRole: 'drunk' } }]);
});
