import { expect, it } from 'vitest';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createTestHost } from '../../core/test/production-test-host.js';
import { createOfficialRegistry } from '../src/registry.js';

function table() {
  const state = testState('night', 1, ['wraith', 'spy', 'monk', 'imp'].map((role, i) =>
    testPlayer(i + 1, { role, alignment: i === 2 ? 'good' : 'evil' })));
  const registry = createOfficialRegistry();
  const host = createTestHost(state, registry, createStubDecisionGateway([{ confirmed: true }], { autoConfirm: true }));
  const ctx = (seat: number) => host.factory.buildNightContext({
    owner: state.players[seat - 1]!, role: state.players[seat - 1]!.role, nightNumber: 2,
    night: { insert() {}, suppress() {}, suppressWake() {}, awaken() {} },
  });
  const messages = () => state.journal.entries.flatMap(({ event }) =>
    event.type === 'information.received' && event.recipientSeat === 1 ? [event.actualMessage] : []);
  return { registry, state, ctx, messages };
}

it('善良玩家夜醒不自动告知幽魂，邪恶玩家同醒计入侍女计数', () => {
  const h = table();
  h.ctx(3).awakenSelf();
  expect(h.messages()).toEqual([]);
  expect(h.state.nightAwakened).toEqual([3]);
  h.ctx(4).awakenSelf();
  expect(h.state.nightAwakened).toEqual(expect.arrayContaining([1, 4]));
  expect(h.messages()).toEqual([{ type: 'nightWake', seat: 4 }]);
});

it('间谍展示魔典时幽魂同醒，但不分享魔典', async () => {
  const h = table();
  await h.registry.get('spy')!.hooks.onNight!(h.ctx(2));
  expect(h.state.nightAwakened).toEqual(expect.arrayContaining([1, 2]));
  expect(h.messages()).toEqual([{ type: 'nightWake', seat: 2 }]);
});

it('失能通知本身不算主动夜醒，失能者不跟随邪恶玩家醒来', async () => {
  const h = table();
  await h.ctx(4).update(draft => { draft.effects.create({ target: 1, kind: 'poisoned' }); });
  h.ctx(2).awakenSelf();
  expect(h.messages()).toEqual([{ type: 'abilityState', active: false }]);
  expect(h.state.nightAwakened).not.toContain(1);
});
