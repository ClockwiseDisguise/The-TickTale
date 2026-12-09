import { describe, expect, it } from 'vitest';
import { runNight, type DecisionGateway, type GameInformation, type NightContext, type Player, type StorytellerQuestion } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { createTestHost } from '../../core/test/production-test-host.js';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createCharacterRegistry } from '../src/registry.js';
import { king } from '../src/townsfolk/king.js';
import { imp } from '../src/demons/imp.js';
import { vortox } from '../src/demons/vortox.js';

const roleInfo = (role: string): GameInformation => ({ type: 'kingRole', role });
function harness(answers: readonly unknown[] = [], overrides: Partial<Player>[] = []) {
  const registry = createCharacterRegistry([king, vortox,
    { id: 'imp', team: 'demon', hooks: {} }, { id: 'chef', team: 'townsfolk', hooks: {} },
    { id: 'monk', team: 'townsfolk', hooks: {} }, { id: 'philosopher', team: 'townsfolk', hooks: {} },
    { id: 'drunk', team: 'outsider', hooks: {} }, { id: 'zombuul', team: 'demon', hooks: {} },
  ]);
  const roles = ['king', 'imp', 'chef', 'monk', 'chef', 'monk'];
  const state = testState('night', 1, roles.map((role, index) => testPlayer(index + 1, {
    role, alignment: role === 'imp' ? 'evil' : 'good', alive: index < 3, ...overrides[index],
  })));
  const questions: StorytellerQuestion[] = [];
  const scripted = createStubDecisionGateway(answers, { autoConfirm: true });
  const gateway: DecisionGateway = { ...scripted, open(request) {
    questions.push(request.question as StorytellerQuestion); return scripted.open(request);
  } };
  const host = createTestHost(state, registry, gateway);
  const ctx = (seat = 1) => host.factory.buildContext(state.players[seat - 1]!);
  const night = (seat = 1) => host.factory.buildNightContext({ owner: state.players[seat - 1]!, role: state.players[seat - 1]!.role,
    nightNumber: state.dayNumber + 1, night: { insert() {}, suppress() {}, suppressWake() {}, awaken() {} } });
  const received = (seat: number) => state.journal.entries.flatMap(entry => entry.event.type === 'information.received'
    && entry.event.recipientSeat === seat ? [entry.event.actualMessage] : []);
  const run = () => runNight(state, { registry, buildContext: request => host.factory.buildNightContext(request) });
  const afflict = (kind: 'drunk' | 'poisoned') => ctx().update(draft => { draft.effects.create({ target: 1, kind }); });
  return { state, registry, host, questions, ctx, night, received, run, afflict };
}

describe('King', () => {
  it('reveals the King to a Demon token holder while retaining the holder character', async () => {
    const h = harness([], [{}, {role: 'chef', alignment: 'good'}]);
    h.state.demonHolderSeat = 2;
    await king.hooks.onFirstNight!(h.night());
    expect(h.received(2)).toEqual([{type: 'kingKnown', player: {seat: 1}}]);
    expect(h.state.players[1]).toMatchObject({role: 'chef', alignment: 'good'});
  });
  it('reveals a King created during the day before an early Demon attack on the next night', async () => {
    const h = harness([[1]], [{role:'chef'}]);
    h.registry.register({...imp,hooks:{onNight:imp.hooks.onNight}});
    h.state.phase = 'day';
    await h.ctx(2).changeRole(h.state.players[0]!, 'king');
    h.state.phase = 'night';
    await h.run();
    expect(h.state.players[0]!.alive).toBe(false);
    expect(h.received(2)).toContainEqual({type:'kingKnown',player:{seat:1}});
  });
  it('learns an alive character at the equal-dead boundary without its seat', async () => {
    const h = harness([roleInfo('imp')]);
    await king.hooks.onNight!(h.night());
    expect(h.received(1)).toEqual([roleInfo('imp')]);
    expect(h.received(2)).toEqual([{ type: 'kingKnown', player: { seat: 1 } }]);
    expect(h.state.nightAwakened).toEqual([1]);
  });

  it('does not learn before the dead equal the living', async () => {
    const h = harness([], [{}, {}, {}, { alive: true }]);
    await king.hooks.onNight!(h.night());
    expect(h.received(1)).toEqual([]);
    expect(h.questions).toMatchObject([{type:'freeform',form:{type:'confirmation'},reference:{action:'revealKing',targets:[2]}}]);
  });

  it('rejects a character that is only dead while healthy', async () => {
    const h = harness([roleInfo('monk')]);
    await expect(king.hooks.onNight!(h.night())).rejects.toThrow('scripted answer did not pass validation');
    expect(h.received(1)).toEqual([]);
  });

  it.each(['drunk', 'poisoned'] as const)('a %s King still learns information but cannot reveal themselves to the Demon', async kind => {
    const h = harness([roleInfo('monk')]);
    await h.afflict(kind);
    await king.hooks.onNight!(h.night());
    expect(h.received(1)).toEqual([roleInfo('monk')]);
    expect(h.received(2)).toEqual([]);
  });

  it.each(['king', 'imp', 'chef'] as const)('Vortox rejects every living character, including %s', async role => {
    const h = harness([roleInfo(role)], [{}, {}, {}, { role: 'vortox', alive: true }]);
    h.state.players.push(testPlayer(7, { role: 'monk', alive: false }), testPlayer(8, { role: 'monk', alive: false }));
    await expect(king.hooks.onNight!(h.night())).rejects.toThrow('scripted answer did not pass validation');
    expect(h.received(1)).toEqual([]);
  });

  it('Vortox still requires false information from a drunk King', async () => {
    const h = harness([roleInfo('monk')], [{}, {}, { role: 'vortox' }]);
    await h.afflict('drunk');
    await king.hooks.onNight!(h.night());
    expect(h.received(1)).toEqual([roleInfo('monk')]);
    expect(h.ctx().history.resolutions.at(-1)).toMatchObject({ outcome: 'ineffective', reason: 'vortox' });
  });

  it('counts the Zombuul as dead for its threshold and never reveals its living character', async () => {
    const h = harness([roleInfo('king')], [{}, {}, { role: 'zombuul', registeredDead: true }, { alive: true }]);
    await king.hooks.onNight!(h.night());
    expect(h.received(1)).toEqual([roleInfo('king')]);
    const form = h.questions.find(question => question.type === 'freeform' && question.form?.type === 'informationPlan');
    expect(form?.type === 'freeform' && form.form?.type === 'informationPlan' ? form.form.plan.options.map(option => option.message) : []).toEqual([
      roleInfo('king'), roleInfo('imp'), roleInfo('monk'),
    ]);
  });

  it('announces the King once per Demon incarnation, including one created at night', async () => {
    const h = harness();
    await king.hooks.onFirstNight!(h.night());
    await king.hooks.onFirstNight!(h.night());
    expect(h.received(2)).toHaveLength(1);
    await h.ctx(3).changeRole({ seat: 3, alive: true }, 'imp');
    expect(h.received(2)).toHaveLength(1);
    expect(h.received(3)).toEqual([{ type: 'kingKnown', player: { seat: 1 } }]);
    expect(h.state.nightAwakened ?? []).toEqual([]);
  });

  it('notifies a Demon again after it loses and regains its Demon character', async () => {
    const h = harness();
    await king.hooks.onFirstNight!(h.night());
    await h.ctx(3).changeRole({ seat: 2, alive: true }, 'chef');
    await h.ctx(3).changeRole({ seat: 2, alive: true }, 'imp');
    expect(h.received(2)).toHaveLength(2);
  });

  it('the first-night notification does not count as the King or Demon waking for its own ability', async () => {
    const h = harness([], [{}, {}, {}, { alive: true }]);
    h.state.dayNumber = 0;
    await h.run();
    expect(h.received(2)).toEqual([{ type: 'kingKnown', player: { seat: 1 } }]);
    expect(h.received(1)).toEqual([]);
    expect(h.state.nightAwakened).toEqual([]);
  });

  it('learns the registered character of a living player', async () => {
    const h = harness([roleInfo('monk')]);
    h.registry.register({ id: 'mirage', team: 'townsfolk', hooks: {
      onIdentityRegistration: async (_ctx, event) => ({ ...event.truth, role: 'monk', team: 'townsfolk' }),
      onIdentityRegistrationOptions: (_ctx, event) => [{ ...event.truth, role: 'monk', team: 'townsfolk' }],
    } });
    h.state.players[2]!.role = 'mirage';
    await king.hooks.onNight!(h.night());
    expect(h.received(1)).toEqual([roleInfo('monk')]);
  });

  it('notifies the Demon about a mid-game King on that night', async () => {
    const h = harness([], [{ role: 'chef' }]);
    await h.ctx(3).changeRole({ seat: 1, alive: true }, 'king');
    expect(h.received(2)).toEqual([{ type: 'kingKnown', player: { seat: 1 } }]);
  });

  it('a dead King learns nothing and revival starts a fresh notification cycle', async () => {
    const h = harness([roleInfo('imp')]);
    await king.hooks.onFirstNight!(h.night());
    await h.ctx(3).kill({ seat: 1, alive: true });
    await king.hooks.onNight!(h.night());
    expect(h.received(1)).toEqual([]);
    await h.ctx(3).revive({ seat: 1, alive: false });
    await king.hooks.onNight!(h.night());
    expect(h.received(1)).toEqual([roleInfo('imp')]);
    expect(h.received(2)).toHaveLength(2);
  });

  it('a borrowed King ability notifies the Demon without changing the Philosopher character', async () => {
    const h = harness([], [{ role: 'philosopher' }]);
    const grant = await h.ctx().grantAbility!({ role: 'king', statePath: ['royalAbility'] });
    const borrowed = Object.assign(h.host.factory.buildGrantedContext!(grant), { nightNumber: 2 }) as NightContext;
    await king.hooks.onFirstNight!(borrowed);
    expect(h.state.players[0]!.role).toBe('philosopher');
    expect(h.received(2)).toEqual([{ type: 'kingKnown', player: { seat: 1 } }]);
  });

  it('a simulated King can receive misinformation without revealing the Drunk to the Demon', async () => {
    const h = harness([roleInfo('monk')], [{ role: 'drunk' }]);
    const simulated = Object.assign(h.ctx().simulate('king', ['royalSimulation']), { nightNumber: 2 }) as NightContext;
    await king.hooks.onFirstNight!(simulated);
    await king.hooks.onNight!(simulated);
    expect(h.received(1)).toEqual([roleInfo('monk')]);
    expect(h.received(2)).toEqual([]);
  });

  it('checks its information threshold after the earlier night deaths', async () => {
    const h = harness([roleInfo('imp')], [{}, {}, {}, { alive: true }]);
    h.registry.register({ id: 'early-killer', team: 'townsfolk', order: 200, hooks: { onNight: async ctx => { await ctx.kill({ seat: 4, alive: true }); } } });
    h.state.players[2]!.role = 'early-killer';
    await h.run();
    expect(h.received(1)).toEqual([roleInfo('imp')]);
  });
});
