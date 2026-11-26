import { expect, it } from 'vitest';
import { gameInformationSchema } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { createTestHost } from '../../core/test/production-test-host.js';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createOfficialRegistry } from '../src/registry.js';

function harness(answers: unknown[] = [[2, 3]]) {
  const state = testState('night', 1, [testPlayer(1, { role: 'chambermaid' }), testPlayer(2, { role: 'monk' }), testPlayer(3, { role: 'soldier' }), testPlayer(4, { role: 'imp', alignment: 'evil' })]);
  state.nightAwakened = [2];
  const registry = createOfficialRegistry();
  const host = createTestHost(state, registry, createStubDecisionGateway(answers, { autoConfirm: true }));
  const run = async () => {
    const hook = registry.get('chambermaid')?.hooks.onNight;
    expect(hook).toBeTypeOf('function');
    await hook!(host.factory.buildNightContext({ owner: state.players[0]!, role: 'chambermaid', nightNumber: 2, night: { insert() {}, suppress() {}, suppressWake() {}, awaken() {} } }));
  };
  return { state, host, run };
}

it('侍女信息严格限制为0至2', () => {
  expect(gameInformationSchema.safeParse({ type: 'wokeCount', count: 2 }).success).toBe(true);
  for (const count of [-1, 3, 0.5]) expect(gameInformationSchema.safeParse({ type: 'wokeCount', count }).success).toBe(false);
});

it('只告知两名被选玩家中的自身能力夜醒人数', async () => {
  const h = harness();
  await h.run();
  expect(h.state.journal.entries.find(entry => entry.event.type === 'information.received')?.event).toMatchObject({ actualMessage: { type: 'wokeCount', count: 1 } });
  expect(h.state.journal.entries.filter(entry => entry.event.type === 'information.received').map(entry => entry.audience)).toEqual([{ kind: 'seat', seat: 1 }]);
});

it('醉毒时仍选择，并由说书人提供合法假报', async () => {
  const h = harness([[2, 3], { type: 'wokeCount', count: 0 }]);
  await h.host.factory.buildContext(h.state.players[0]!).update(draft => { draft.effects.create({ target: 1, kind: 'poisoned' }); });
  await h.run();
  expect(h.state.journal.entries.find(entry => entry.event.type === 'information.received')?.event).toMatchObject({ actualMessage: { type: 'wokeCount', count: 0 } });
});

it('不足两名其他存活玩家时不要求无解选择', async () => {
  const h = harness([]);
  h.state.players[2]!.alive = false;
  h.state.players[3]!.alive = false;
  await h.run();
  expect(h.state.journal.entries).toEqual([]);
});

it('不能选择自己或死亡玩家', async () => {
  const self = harness([[1, 2]]);
  await expect(self.run()).rejects.toThrow();
  const dead = harness([[2, 3]]);
  dead.state.players[2]!.alive = false;
  await expect(dead.run()).rejects.toThrow();
});
