import { createDayBus, evaluateWinCondition } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { executeSeat } from '../../core/src/day/execution.js';
import { createTestHost } from '../../core/test/production-test-host.js';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createOfficialRegistry } from '../src/registry.js';

/** Production plugin ports and decisions, with a fixed seat order and no fake role hooks. */
export function table(roles: string[], decisions: unknown[], nightNumber = 2) {
  const registry = createOfficialRegistry();
  const players = roles.map((role, i) => {
    const team = registry.get(role)!.team;
    return testPlayer(i + 1, { role, alignment: team === 'demon' || team === 'minion' ? 'evil' : 'good' });
  });
  const state = testState('night', nightNumber - 1, players);
  const host = createTestHost(state, registry, createStubDecisionGateway(decisions, { autoConfirm: true }));
  const at = (seat: number) => state.players[seat - 1]!;
  const context = (seat: number) => host.factory.buildNightContext({
    owner: at(seat), role: at(seat).role, nightNumber: state.dayNumber + 1,
    night: { insert() {}, suppress() {}, suppressWake() {}, awaken() {} },
  }, registry.get(at(seat).role)!.team === 'demon' ? {tags:['demon-ability']} : {});
  const act = async (seat: number) => {
    const hooks = registry.get(at(seat).role)!.hooks;
    await (state.dayNumber === 0 ? hooks.onFirstNight! : hooks.onNight!)(context(seat));
  };
  const info = (seat: number) => state.journal.entries.flatMap(({ event }) =>
    event.type === 'information.received' && event.recipientSeat === seat ? [event.actualMessage] : []);
  return { ...host, registry, state, at, context, act, info };
}

export function day(h: ReturnType<typeof table>, number = 2) {
  h.state.dayNumber = number;
  h.state.phase = 'day';
  const deps = { registry: h.registry, ...h.factory };
  const bus = createDayBus(h.state, deps);
  return {
    execute: (seat: number, nominator?: number) =>
      executeSeat(h.state, seat, { registry: h.registry, bus, deathResolver: h.deathResolver }, nominator),
    verdict: () => evaluateWinCondition(h.state, deps, { trigger: 'execution' }),
  };
}
