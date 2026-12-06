import { describe, expect, it } from 'vitest';
import type { DecisionGateway, GameInformation, StorytellerQuestion } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { createTestHost } from '../../core/test/production-test-host.js';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createCharacterRegistry } from '../src/registry.js';
import { sage } from '../src/townsfolk/sage.js';
import { recluse } from '../src/outsiders/recluse.js';
import { soldier } from '../src/townsfolk/soldier.js';
import { imp } from '../src/demons/imp.js';
import { philosopher } from '../src/townsfolk/philosopher.js';
import { vortox } from '../src/demons/vortox.js';

const pair = (first: number, second: number): GameInformation => ({
  type: 'demonKillerAmongTwo', players: [{ seat: first }, { seat: second }],
});

function harness(message: GameInformation, options: { registerAsDemon?: boolean; roles?: readonly string[] } = {}) {
  const registry = createCharacterRegistry([sage, recluse, soldier, imp, philosopher, vortox]);
  const state = testState('night', 1, (options.roles ?? ['sage', 'recluse', 'imp', 'soldier']).map((role, index) =>
    testPlayer(index + 1, { role, alignment: registry.get(role)!.team === 'demon' ? 'evil' : 'good' })));
  const questions: StorytellerQuestion[] = [];
  const scripted = createStubDecisionGateway([message], { autoConfirm: true });
  const gateway: DecisionGateway = {
    ...scripted,
    open(request) {
      const question = request.question as StorytellerQuestion;
      questions.push(question);
      if (question.type === 'registerPlayer') {
        return createStubDecisionGateway([options.registerAsDemon === false ? { role: 'recluse', team: 'outsider' } : { role: 'imp', team: 'demon' }]).open(request);
      }
      if (question.type === 'choosePlayer' && question.actorSeat === 3) {
        return createStubDecisionGateway([[1]]).open(request);
      }
      if (question.type === 'chooseRole' && (question.actorSeat === 1 || question.actorSeat === 2)) {
        return createStubDecisionGateway([question.actorSeat === 1 ? 'sage' : 'recluse']).open(request);
      }
      return scripted.open(request);
    },
  };
  const host = createTestHost(state, registry, gateway);
  const ctx = (seat: number) => host.factory.buildContext(state.players.find(player => player.seat === seat)!);
  const kill = () => imp.hooks.onNight!(host.factory.buildNightContext({
    owner: state.players[2]!, role: 'imp', nightNumber: 2,
    night: { insert() {}, suppress() {}, suppressWake() {}, awaken() {} },
  }, { tags: ['demon-ability'] }));
  const acquire = (seat: number) => philosopher.hooks.onFirstNight!(host.factory.buildNightContext({
    owner: state.players[seat - 1]!, role: 'philosopher', nightNumber: 2,
    night: { insert() {}, suppress() {}, suppressWake() {}, awaken() {} },
  }));
  const received = () => state.journal.entries.flatMap(entry => entry.event.type === 'information.received' && entry.event.recipientSeat === 1 ? [entry.event.actualMessage] : []);
  return { state, registry, host, questions, ctx, kill, acquire, received };
}

describe('Recluse / Sage', () => {
  it('allows the registered Recluse with a Soldier when the actual Imp kills the Sage', async () => {
    const h = harness(pair(2, 4));
    await h.kill();
    expect(h.state.players[0]!.alive).toBe(false);
    expect(h.state.journal.entries.find(entry => entry.event.type === 'death.resolved')?.event).toMatchObject({
      seat: 1, sourceSeat: 3, tags: ['demon-ability'],
    });
    expect(h.received()).toEqual([pair(2, 4)]);
    const registrations = h.questions.filter(question => question.type === 'registerPlayer');
    expect(registrations).toHaveLength(1);
    expect(registrations[0]?.registrationQuery).toMatchObject({
      abilityRole: 'sage', purpose: 'demonKillerInformation', targetSeat: 2, reading: 'role',
    });
  });

  it('allows a healthy dead Recluse to register as the killer', async () => {
    const h = harness(pair(2, 4));
    await h.ctx(4).kill({ seat: 2, alive: true });
    await h.kill();
    expect(h.received()).toEqual([pair(2, 4)]);
  });

  it('rejects a non-killer pair when the Recluse retains their true registration', async () => {
    const h = harness(pair(2, 4), { registerAsDemon: false });
    await expect(h.kill()).rejects.toThrow('scripted answer did not pass validation');
    expect(h.received()).toEqual([]);
  });

  it.each(['drunk', 'poisoned'] as const)('a %s Recluse cannot replace the killer in healthy Sage information', async kind => {
    const h = harness(pair(2, 4));
    await h.ctx(3).update(draft => { draft.effects.create({ target: 2, kind }); });
    await expect(h.kill()).rejects.toThrow('scripted answer did not pass validation');
    expect(h.questions.filter(question => question.type === 'registerPlayer')).toEqual([]);
    expect(h.received()).toEqual([]);
  });

  it('still allows the actual killer when the Recluse registers truthfully', async () => {
    const h = harness(pair(3, 4), { registerAsDemon: false });
    await h.kill();
    expect(h.received()).toEqual([pair(3, 4)]);
  });

  it('does not add an unrelated actual Demon to the killer candidates', async () => {
    const h = harness(pair(4, 5), { roles: ['sage', 'recluse', 'imp', 'soldier', 'imp'], registerAsDemon: false });
    await expect(h.kill()).rejects.toThrow('scripted answer did not pass validation');
    expect(h.received()).toEqual([]);
  });

  it('a drunk Sage may receive a pair outside the registered killer candidates', async () => {
    const h = harness(pair(1, 4));
    await h.ctx(3).update(draft => { draft.effects.create({ target: 1, kind: 'drunk' }); });
    await h.kill();
    expect(h.received()).toEqual([pair(1, 4)]);
    expect(h.ctx(1).history.resolutions.find(resolution => resolution.role === 'sage')).toMatchObject({ outcome: 'ineffective', reason: 'impaired' });
  });

  it('Vortox rejects a pair containing a Recluse registered as the killer', async () => {
    const h = harness(pair(2, 4), { roles: ['sage', 'recluse', 'imp', 'soldier', 'vortox'] });
    await expect(h.kill()).rejects.toThrow('scripted answer did not pass validation');
    expect(h.received()).toEqual([]);
  });

  it('Vortox permits a pair excluding both the registered Recluse and actual killer, even for a drunk Sage', async () => {
    const h = harness(pair(1, 4), { roles: ['sage', 'recluse', 'imp', 'soldier', 'vortox'] });
    await h.ctx(3).update(draft => { draft.effects.create({ target: 1, kind: 'drunk' }); });
    await h.kill();
    expect(h.received()).toEqual([pair(1, 4)]);
    expect(h.ctx(1).history.resolutions.find(resolution => resolution.role === 'sage')).toMatchObject({ outcome: 'ineffective', reason: 'vortox' });
  });

  it('does not trigger Sage information when a Recluse kills without a Demon ability', async () => {
    const h = harness(pair(2, 4));
    await h.ctx(2).kill({ seat: 1, alive: true });
    expect(h.received()).toEqual([]);
    expect(h.questions).toEqual([]);
  });

  it('a Philosopher with the Sage ability receives Recluse information through the borrowed context', async () => {
    const h = harness(pair(2, 4), { roles: ['philosopher', 'recluse', 'imp', 'soldier'] });
    await h.acquire(1);
    await h.kill();
    expect(h.state.players[0]!.role).toBe('philosopher');
    expect(h.received()).toEqual([pair(2, 4)]);
    expect(h.questions.find(question => question.type === 'registerPlayer')?.registrationQuery).toMatchObject({ abilityRole: 'sage' });
  });

  it('a Philosopher with the Recluse ability may register as the killer without changing true identity', async () => {
    const h = harness(pair(2, 4), { roles: ['sage', 'philosopher', 'imp', 'soldier'] });
    await h.acquire(2);
    await h.kill();
    expect(h.state.players[1]!.role).toBe('philosopher');
    expect(h.received()).toEqual([pair(2, 4)]);
  });
});
