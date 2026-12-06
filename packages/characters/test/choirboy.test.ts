import { describe, expect, it } from 'vitest';
import { runNight, type CharacterPlugin, type DecisionGateway, type GameInformation, type Player, type StorytellerQuestion } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { createTestHost } from '../../core/test/production-test-host.js';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createCharacterRegistry } from '../src/registry.js';
import { choirboy } from '../src/townsfolk/choirboy.js';
import { king } from '../src/townsfolk/king.js';
import { vortox } from '../src/demons/vortox.js';
const demonInfo = (seat: number): GameInformation => ({ type: 'choirboyDemon', player: { seat } });
function harness(answers: readonly unknown[] = [], overrides: Partial<Player>[] = [], plugins: CharacterPlugin[] = []) {
  const registry = createCharacterRegistry([choirboy, king, { id: 'vortox', team: 'demon', hooks: { passive: vortox.hooks.passive } },
    { id: 'imp', team: 'demon', hooks: {} }, { id: 'assassin', team: 'minion', hooks: {} },
    { id: 'chef', team: 'townsfolk', hooks: {} }, { id: 'philosopher', team: 'townsfolk', hooks: {} }, ...plugins,
  ]);
  const roles = ['choirboy', 'king', 'imp', 'assassin', 'chef'];
  const state = testState('night', 1, roles.map((role, index) => testPlayer(index + 1, {
    role, alignment: role === 'imp' || role === 'assassin' ? 'evil' : 'good', ...overrides[index],
  })));
  const questions: StorytellerQuestion[] = [];
  const scripted = createStubDecisionGateway(answers, { autoConfirm: true });
  const gateway: DecisionGateway = { ...scripted, open(request) {
    questions.push(request.question as StorytellerQuestion); return scripted.open(request);
  } };
  const host = createTestHost(state, registry, gateway);
  const ctx = (seat = 1) => host.factory.buildContext(state.players[seat - 1]!);
  const run = () => runNight(state, { registry, buildContext: request => host.factory.buildNightContext(request) });
  const received = () => state.journal.entries.flatMap(entry => entry.event.type === 'information.received'
    && entry.event.recipientSeat === 1 ? [entry.event.actualMessage] : []);
  const kill = (source = 3, tags: readonly ('demon-ability' | 'execution')[] = ['demon-ability']) => ctx(source).kill({ seat: 2, alive: true }, { tags });
  return { state, registry, host, questions, ctx, run, received, kill };
}

describe('Choirboy', () => {
  it('learns the actual killing Demon seat at its night slot', async () => {
    const h = harness();
    await h.kill();
    expect(h.received()).toEqual([]);
    await h.run();
    expect(h.received()).toEqual([demonInfo(3)]);
    expect(h.state.nightAwakened).toEqual([1]);
  });

  it.each(['drunk', 'poisoned'] as const)('a %s Choirboy still receives information', async kind => {
    const h = harness([demonInfo(4)]);
    await h.ctx().update(draft => { draft.effects.create({ target: 1, kind }); });
    await h.kill();
    await h.run();
    expect(h.received()).toEqual([demonInfo(4)]);
    expect(h.ctx().history.resolutions.at(-1)).toMatchObject({ role: 'choirboy', outcome: 'ineffective', reason: 'impaired' });
  });

  it('Vortox rejects the actual killer even when the Choirboy is drunk', async () => {
    const h = harness([demonInfo(3)], [{}, {}, {}, {}, { role: 'vortox' }]);
    await h.ctx().update(draft => { draft.effects.create({ target: 1, kind: 'drunk' }); });
    await h.kill();
    await expect(h.run()).rejects.toThrow('scripted answer did not pass validation');
    expect(h.received()).toEqual([]);
  });

  it('Vortox permits a different player, including another actual Demon', async () => {
    const h = harness([demonInfo(5)], [{}, {}, {}, {}, { role: 'vortox' }]);
    await h.kill();
    await h.run();
    expect(h.received()).toEqual([demonInfo(5)]);
  });

  it.each([
    { source: 4, tags: [] as const }, { source: 3, tags: ['execution'] as const },
  ])('ignores King deaths without a Demon ability: %j', async ({ source, tags }) => {
    const h = harness();
    await h.kill(source, tags);
    await h.run();
    expect(h.received()).toEqual([]);
  });

  it('does not trigger if protection prevents the King death', async () => {
    const h = harness([], [], [{ id: 'guardian', team: 'townsfolk', hooks: { passive: { deathImmunity: (_ctx, intent) => intent.target.seat === 2 } } }]);
    h.state.players[4]!.role = 'guardian';
    await h.kill();
    await h.run();
    expect(h.state.players[1]!.alive).toBe(true);
    expect(h.received()).toEqual([]);
  });

  it('queues a daytime Demon kill for the next night', async () => {
    const h = harness();
    h.state.phase = 'day';
    await h.kill();
    expect(h.received()).toEqual([]);
    h.state.phase = 'night';
    await h.run();
    expect(h.received()).toEqual([demonInfo(3)]);
    h.state.dayNumber++;
    await h.run();
    expect(h.received()).toEqual([demonInfo(3)]);
  });

  it('loses the pending information when killed before its night slot', async () => {
    const h = harness();
    await h.kill();
    await h.ctx(3).kill({ seat: 1, alive: true }, { tags: ['demon-ability'] });
    await h.ctx(5).revive({ seat: 1, alive: false });
    await h.run();
    expect(h.received()).toEqual([]);
  });

  it('does not react when a death chain kills the Choirboy before the King listeners run', async () => {
    const h = harness([], [], [{ ...king, hooks: { ...king.hooks, onDeath: async ctx => { await ctx.kill({ seat: 1, alive: true }); } } }]);
    await h.kill();
    await h.run();
    expect(h.received()).toEqual([]);
  });

  it('uses the deceased King identity even if its death ability changes character', async () => {
    const h = harness([], [], [{ ...king, hooks: { ...king.hooks, onDeath: async ctx => { await ctx.changeRole({ seat: 2, alive: false }, 'chef'); } } }]);
    await h.kill();
    await h.run();
    expect(h.state.players[1]!.role).toBe('chef');
    expect(h.received()).toEqual([demonInfo(3)]);
  });

  it('does not mistake a non-King who becomes King during death for a killed King', async () => {
    const h = harness([], [{}, { role: 'chef' }], [{ id: 'chef', team: 'townsfolk', hooks: {
      onDeath: async ctx => { await ctx.changeRole({ seat: 2, alive: false }, 'king'); },
    } }]);
    await h.kill();
    await h.run();
    expect(h.state.players[1]!.role).toBe('king');
    expect(h.received()).toEqual([]);
  });

  it('does not treat a Philosopher with the borrowed King ability as the King character', async () => {
    const h = harness([], [{}, { role: 'philosopher' }]);
    await king.hooks.onFirstNight!(Object.assign(h.ctx(2).borrow('king', ['royalAbility']), { nightNumber: 2 }));
    await h.kill();
    await h.run();
    expect(h.received()).toEqual([]);
  });

  it('recognizes a deceased player registered as the King', async () => {
    const h = harness([], [{}, { role: 'mirage' }], [{ id: 'mirage', team: 'minion', hooks: {
      onIdentityRegistration: async (_ctx, event) => ({ ...event.truth, role: 'king', team: 'townsfolk' }),
    } }]);
    await h.kill();
    await h.run();
    expect(h.received()).toEqual([demonInfo(3)]);
  });

  it('a borrowed Choirboy ability observes and delivers the King death', async () => {
    const h = harness([], [{ role: 'philosopher' }]);
    const borrowed = h.ctx().borrow('choirboy', ['royalAbility']);
    h.registry.register({ id: 'philosopher', team: 'townsfolk', order: 238, hooks: {
      onOtherDeath: async (_ctx, event) => { await choirboy.hooks.onOtherDeath!(borrowed, event); },
      onNight: async ctx => { await choirboy.hooks.onNight!(Object.assign(ctx.borrow('choirboy', ['royalAbility']), { nightNumber: 2 })); },
    } });
    await h.kill();
    await h.run();
    expect(h.state.players[0]!.role).toBe('philosopher');
    expect(h.received()).toEqual([demonInfo(3)]);
  });

  it('clears information from the previous Choirboy incarnation on role loss', async () => {
    const h = harness();
    await h.kill();
    await h.ctx(5).changeRole({ seat: 1, alive: true }, 'chef');
    await h.ctx(5).changeRole({ seat: 1, alive: true }, 'choirboy');
    await h.run();
    expect(h.received()).toEqual([]);
  });
});
