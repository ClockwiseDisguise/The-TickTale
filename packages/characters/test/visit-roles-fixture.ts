import { createGameLoop, runNight, type CharacterPlugin, type DecisionGateway } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { createTestHost } from '../../core/test/production-test-host.js';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createCharacterRegistry } from '../src/registry.js';

/** Real context/choice/journal wiring; only the remote decision answers are scripted. */
export function visitRolesFixture(plugin: CharacterPlugin, answers: readonly unknown[], day = false) {
  const registry = createCharacterRegistry([plugin,
    { id: 'monk', team: 'townsfolk', hooks: {} },
    { id: 'chef', team: 'townsfolk', hooks: {} },
    { id: 'empath', team: 'townsfolk', hooks: {} },
    { id: 'saint', team: 'outsider', hooks: {} },
    { id: 'poisoner', team: 'minion', hooks: {} },
    { id: 'spy', team: 'minion', hooks: {} },
    { id: 'imp', team: 'demon', hooks: {} },
  ]);
  const state = testState(day ? 'day' : 'night', day ? 1 : 0, [
    testPlayer(1, { role: plugin.id }), testPlayer(2, { role: 'monk' }),
    testPlayer(3, { role: 'imp', alignment: 'evil' }),
    testPlayer(4, { role: 'poisoner', alignment: 'evil' }),
    testPlayer(5, { role: 'spy', alignment: 'evil' }),
  ]);
  const questions: unknown[] = [];
  const script = createStubDecisionGateway(answers, { autoConfirm: true });
  const gateway: DecisionGateway = { ...script, open(request) { questions.push(request.question); return script.open(request); } };
  const host = createTestHost(state, registry, gateway);
  const context = () => host.factory.buildContext(state.players[0]!);
  const nightContext = () => host.factory.buildNightContext({ owner: state.players[0]!, role: plugin.id, nightNumber: state.dayNumber + 1,
    night: { insert() {}, suppress() {}, suppressWake() {}, awaken() {} } });
  const receipts = () => state.journal.entries.filter(entry => entry.event.type === 'information.received');
  const received = () => receipts().flatMap(entry => entry.event.type === 'information.received' ? [entry.event.actualMessage] : []);
  const loop = createGameLoop({ state, registry, gateway, contexts: host.factory, deathResolver: host.deathResolver });
  const run = async () => {
    await runNight(state, { registry, buildContext: request => host.factory.buildNightContext(request) });
    state.dayNumber += 1;
  };
  const afflict = async (seat: number, kind: 'drunk' | 'poisoned') => {
    await context().update(draft => { draft.effects.create({ target: seat, kind }); });
  };
  return { plugin, registry, state, host, questions, context, nightContext, receipts, received, loop, run, afflict };
}
