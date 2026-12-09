import { describe, expect, it } from 'vitest';
import type { CharacterPlugin, DecisionGateway, DecisionRequest, EffectId, NightContext, PluginContext } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { createTestHost } from '../../core/test/production-test-host.js';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createCharacterRegistry } from '../src/registry.js';
import { harpy } from '../src/minions/harpy.js';

const noNight = { insert() {}, suppress() {}, suppressWake() {}, awaken() {} };

function harness(answers: readonly unknown[], extra: readonly CharacterPlugin[] = [], ownerRole = 'harpy') {
  const registry = createCharacterRegistry([
    harpy, { id: 'villager', team: 'townsfolk', hooks: {} },
    { id: 'imp', team: 'demon', hooks: {} },
    { id: 'provider', team: 'demon', hooks: {} }, ...extra,
  ]);
  const state = testState('night', 0, [
    testPlayer(1, { role: ownerRole, alignment: 'evil' }),
    testPlayer(2, { role: 'villager' }), testPlayer(3, { role: 'villager' }),
    testPlayer(4, { role: 'imp', alignment: 'evil' }),
    testPlayer(5, { role: 'villager' }), testPlayer(6, { role: 'provider', alignment: 'evil' }),
  ]);
  const base = createStubDecisionGateway(answers, { autoConfirm: true });
  const requests: DecisionRequest[] = [];
  let afterAnswer: ((request: DecisionRequest) => void | Promise<void>) | undefined;
  const gateway: DecisionGateway = { ...base, open: async request => {
    requests.push(request);
    const result = await base.open(request);
    await afterAnswer?.(request);
    return result;
  } };
  const host = createTestHost(state, registry, gateway);
  const player = (seat: number) => state.players.find(value => value.seat === seat)!;
  const ctx = (seat = 1) => host.factory.buildContext(player(seat));
  const night = (number = state.dayNumber + 1) => host.factory.buildNightContext({
    owner: player(1), role: player(1).role, nightNumber: number, night: noNight,
  });
  const act = async (number = state.dayNumber + 1, context = night(number)) => {
    await (number === 1 ? harpy.hooks.onFirstNight! : harpy.hooks.onNight!)(context);
  };
  const madness = (seat = 2, context: PluginContext = ctx()) => harpy.hooks.onMadness!(context, {
    player: { seat, alive: player(seat).alive }, evidence: '公开声称第二名玩家值得信任，并拒绝作出邪恶指控',
  });
  const day = (number = 1) => { state.phase = 'day'; state.dayNumber = number; };
  const afflict = async (seat = 1, kind: 'drunk' | 'poisoned' = 'poisoned') => {
    let id!: EffectId;
    await ctx(4).update(draft => { id = draft.effects.create({ target: seat, kind }); });
    return () => ctx(4).update(draft => draft.effects.end(id));
  };
  const deaths = () => state.journal.entries.flatMap(entry =>
    entry.event.type === 'life.changed' && !entry.event.alive ? [entry.event.seat] : []);
  const information = () => state.journal.entries.filter(entry => entry.event.type === 'information.received');
  return { ...host, state, registry, player, ctx, night, act, madness, day, afflict, deaths, information, requests,
    afterAnswer: (callback: typeof afterAnswer) => { afterAnswer = callback; },
  };
}

describe('Harpy night madness', () => {
  it('chooses two ordered players in one submission and privately tells only the first to believe the second is evil', async () => {
    const h = harness([[2, 3]]);
    await h.act();
    expect(h.requests.filter(request => request.kind === 'choose').map(request => request.question)).toMatchObject([
      { type: 'choosePlayer', count: { min: 2, max: 2 }, candidates: expect.arrayContaining([{ seat: 2, alive: true }, { seat: 3, alive: true }]) },
    ]);
    expect(h.information()).toMatchObject([{
      audience: { kind: 'seat', seat: 2 },
      event: { type: 'information.received', recipientSeat: 2, displayRole: 'harpy', channel: 'ability',
        actualMessage: { type: 'madnessAlignment', player: { seat: 3 }, alignment: 'evil' } },
    }]);
    expect(h.player(3).alignment).toBe('good');
  });

  it('rejects choosing the same player twice', async () => {
    const h = harness([[2, 2]]);
    await expect(h.act()).rejects.toMatchObject({ cause: expect.objectContaining({ message: expect.stringContaining('duplicate') }) });
    expect(h.information()).toEqual([]);
  });

  it('preserves the chosen order rather than sorting the two seats', async () => {
    const h = harness([[3, 2]]);
    await h.act();
    expect(h.requests.filter(request => request.kind === 'choose')).toHaveLength(1);
    expect(h.information()).toMatchObject([{event:{recipientSeat:3,actualMessage:{type:'madnessAlignment',player:{seat:2},alignment:'evil'}}}]);
  });

  it.each([2, 3])('allows dead player %s as either ordered choice', async seat => {
    const h = harness([[2, 3], seat === 2 ? [3] : [2]]);
    h.player(seat).alive = false;
    await h.act(); h.day();
    await h.madness();
    expect(h.deaths()).toEqual(seat === 2 ? [3] : [2]);
    const ruling = h.requests.find(request => request.kind === 'storyteller' && (request.question as { type: string }).type === 'choosePlayer');
    expect(ruling?.question).toMatchObject({ candidates: [{ seat: seat === 2 ? 3 : 2, alive: true }], count: { min: 0, max: 1 } });
  });

  it('never punishes before the following day starts or for the second player’s evidence', async () => {
    const h = harness([[2, 3]]);
    await h.act(); await h.madness(); h.day(); await h.madness(3);
    expect(h.deaths()).toEqual([]);
    expect(h.requests).toHaveLength(2);
  });

  it('keeps the task through dusk, dawn, and the next night until the next actual action', async () => {
    const h = harness([[2, 3], [3]]);
    await h.act(); h.day();
    await harpy.hooks.onDawn?.(h.ctx(), {});
    await harpy.hooks.onDusk?.(h.ctx(), {});
    h.state.phase = 'night';
    await h.madness();
    expect(h.deaths()).toEqual([3]);
  });

  it('replaces the old task on each night and waits until tomorrow to punish the new task', async () => {
    const h = harness([[2, 3], [5, 4], [4]]);
    await h.act(); h.day(); h.state.phase = 'night'; await h.act(2);
    await h.madness(2); await h.madness(5);
    expect(h.deaths()).toEqual([]);
    h.day(2); await h.madness(5);
    expect(h.deaths()).toEqual([4]);
  });

  it.each(['drunk', 'poisoned'] as const)('an actual %s action expires the old task without creating a new task', async kind => {
    const h = harness([[2, 3], [5, 4]]);
    await h.act(); h.day(); const recover = await h.afflict(1, kind);
    h.state.phase = 'night'; await h.act(2); await recover(); h.day(2);
    await h.madness(2); await h.madness(5);
    expect(h.information()).toHaveLength(1);
    expect(h.deaths()).toEqual([]);
  });

  it.each(['poison', 'death', 'roleChange'] as const)('rechecks source validity after night confirmation: %s', async change => {
    const h = harness([[2, 3]]);
    let recover: (() => Promise<void>) | undefined;
    h.afterAnswer(async request => {
      if ((request.question as { form?: { type: string } }).form?.type !== 'confirmation') return;
      if (change === 'poison') recover = await h.afflict();
      else if (change === 'death') await h.ctx(4).kill(h.player(1));
      else await h.ctx(4).changeRole(h.player(1), 'villager');
    });
    await h.act();
    h.afterAnswer(undefined);
    await recover?.();
    if (change === 'death') await h.ctx(4).revive(h.player(1));
    if (change === 'roleChange') await h.ctx(4).changeRole(h.player(1), 'harpy');
    h.day(); await h.madness();
    expect(h.information()).toEqual([]);
    expect(h.player(2).alive).toBe(true); expect(h.player(3).alive).toBe(true);
  });

  it('uses the recovered source state when night confirmation completes', async () => {
    const h = harness([[2, 3], [3]]);
    const recover = await h.afflict();
    h.afterAnswer(async request => {
      if ((request.question as { form?: { type: string } }).form?.type === 'confirmation') await recover();
    });
    await h.act(); h.day(); await h.madness();
    expect(h.deaths()).toEqual([3]);
    expect(h.information()).toHaveLength(1);
  });
});

describe('Harpy madness punishment', () => {
  it.each([[], [2], [3], [2, 3], [3, 2]].map(selected => ({ selected })))('kills the storyteller’s ordered subset $selected as ability deaths', async ({ selected }) => {
    const h = harness([[2, 3], selected]);
    await h.act(); h.day();
    expect(await h.madness()).toBeUndefined();
    expect(h.deaths()).toEqual(selected);
    const resolved = h.state.journal.entries.flatMap(entry => entry.event.type === 'death.resolved' ? [entry.event] : []);
    expect(resolved).toEqual(selected.map(seat => expect.objectContaining({ seat, sourceSeat: 1, tags: [] })));
    expect(h.state.dayState.executedToday).toBe(false);
    expect(h.state.journal.entries.some(entry => entry.event.type === 'execution.resolved')).toBe(false);
  });

  it.each([[5], [2, 2], [2, 3, 5], [99]].map(selected => ({ selected })))('rejects an invalid punishment selection $selected before any death', async ({ selected }) => {
    const h = harness([[2, 3], selected]);
    await h.act(); h.day();
    await expect(h.madness()).rejects.toThrow('scripted answer did not pass validation');
    expect(h.deaths()).toEqual([]);
  });

  it('does not offer a punishment when both marked players are already dead', async () => {
    const h = harness([[2, 3]]);
    h.player(2).alive = false; h.player(3).alive = false;
    await h.act(); h.day(); await h.madness();
    expect(h.requests).toHaveLength(2);
    expect(h.deaths()).toEqual([]);
  });

  it('allows a marked dead player who is revived before adjudication to be killed', async () => {
    const h = harness([[2, 3], [3]]);
    h.player(3).alive = false;
    await h.act(); h.day();
    await h.ctx(4).revive(h.player(3)); await h.madness();
    expect(h.deaths()).toEqual([3]);
  });

  it('observes ordinary death protection without treating punishment as an execution', async () => {
    const h = harness([[2, 3], [3, 2]], [{ id: 'protected', team: 'townsfolk', hooks: {
      passive: { deathImmunity: (ctx, intent) => intent.target.seat === ctx.self.seat },
    } }]);
    h.player(3).role = 'protected';
    await h.act(); h.day(); await h.madness();
    expect(h.deaths()).toEqual([2]);
    expect(h.player(3).alive).toBe(true);
  });

  it('commits the whole chosen batch when the source is the first player killed', async () => {
    const h = harness([[1, 3], [1, 3]]);
    await h.act(); h.day(); await h.madness(1);
    expect(h.deaths()).toEqual([1, 3]);
    expect(h.ctx().ability.active).toBe(false);
  });

  it.each(['drunk', 'poisoned'] as const)('temporary source %s pauses punishment and recovery restores the existing task', async kind => {
    const h = harness([[2, 3], [3]]);
    await h.act(); h.day(); const recover = await h.afflict(1, kind);
    await h.madness(); expect(h.deaths()).toEqual([]);
    await recover(); await h.madness();
    expect(h.deaths()).toEqual([3]);
  });

  it.each(['poison', 'death', 'roleChange'] as const)('rechecks source validity after adjudication: %s', async change => {
    const h = harness([[2, 3], [2, 3]]);
    await h.act(); h.day();
    h.afterAnswer(async request => {
      if (request.kind !== 'storyteller' || (request.question as { type: string }).type !== 'choosePlayer') return;
      if (change === 'poison') await h.afflict();
      else if (change === 'death') await h.ctx(4).kill(h.player(1));
      else await h.ctx(4).changeRole(h.player(1), 'villager');
    });
    await h.madness();
    expect(h.player(2).alive).toBe(true); expect(h.player(3).alive).toBe(true);
  });

  it.each(['death', 'roleChange'] as const)('losing and regaining the ability cannot restore a cleared task: %s', async change => {
    const h = harness([[2, 3]]);
    await h.act(); h.day();
    if (change === 'death') {
      await h.ctx(4).kill(h.player(1)); await h.ctx(4).revive(h.player(1));
    } else {
      await h.ctx(4).changeRole(h.player(1), 'villager'); await h.ctx(4).changeRole(h.player(1), 'harpy');
    }
    await h.madness();
    expect(h.player(2).alive).toBe(true); expect(h.player(3).alive).toBe(true);
    expect(h.requests).toHaveLength(2);
  });
});

describe('Harpy ability contexts', () => {
  it('simulated Harpy makes choices without informing other players or retaining an effective task', async () => {
    const h = harness([[2, 3]], [], 'villager');
    const simulated = Object.assign(h.ctx().simulate('harpy', ['simulation']), { nightNumber: 1, night: noNight }) as NightContext;
    await h.act(1, simulated); h.day(); await h.madness(2, simulated);
    expect(h.requests).toHaveLength(2);
    expect(h.information()).toEqual([]); expect(h.deaths()).toEqual([]);
  });

  it('borrowed Harpy uses its own memory, reveals Harpy as the source, and keeps the actual character', async () => {
    const h = harness([[2, 3], [3]], [], 'villager');
    const grant = await h.ctx().grantAbility!({ role: 'harpy', statePath: ['borrowed'] });
    const borrowed = Object.assign(h.factory.buildGrantedContext!(grant), { nightNumber: 1, night: noNight }) as NightContext;
    await h.act(1, borrowed); h.day();
    await h.madness(); expect(h.deaths()).toEqual([]);
    await h.madness(2, borrowed);
    expect(h.deaths()).toEqual([3]); expect(h.player(1).role).toBe('villager');
    expect(h.information()[0]?.event).toMatchObject({ displayRole: 'harpy' });
  });

  it('retained dead Harpy acts and resumes the old task after its provider recovers', async () => {
    const h = harness([[2, 3], [3]]);
    await h.ctx(6).retainAbility(h.player(1), ['minion']);
    await h.ctx(4).kill(h.player(1));
    expect(h.ctx().ability.active).toBe(true);
    await h.act(); h.day();
    const recover = await h.afflict(6);
    await h.madness();
    h.state.phase = 'night'; await h.act(2);
    await recover(); await h.madness();
    expect(h.deaths()).toEqual([1, 3]);
  });

  it('releasing a dead source’s retained ability clears the existing task', async () => {
    const h = harness([[2, 3]]);
    await h.ctx(6).retainAbility(h.player(1), ['minion']); await h.ctx(4).kill(h.player(1));
    await h.act(); h.day(); await h.ctx(6).releaseRetainedAbility(h.player(1));
    await h.ctx(4).revive(h.player(1)); await h.madness();
    expect(h.player(2).alive).toBe(true); expect(h.player(3).alive).toBe(true);
    expect(h.requests).toHaveLength(2);
  });
});
