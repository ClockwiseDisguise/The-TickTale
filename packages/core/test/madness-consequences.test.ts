import { describe, expect, it } from 'vitest';
import { harpy } from '../../characters/src/minions/harpy.js';
import { mutant } from '../../characters/src/outsiders/mutant.js';
import { cerenovus } from '../../characters/src/minions/cerenovus.js';
import { createStubDecisionGateway } from '../src/testing/index.js';
import { createDecisionGateway } from '../src/ports/decision-gateway.js';
import { projectGameView } from '../src/view/projector.js';
import { recordGameEvent } from '../src/journal/index.js';
import { createGameLoop } from '../src/engine/game-loop.js';
import { transitionPhase } from '../src/engine/phase-machine.js';
import type { CharacterPlugin } from '../src/plugin/character-plugin.js';
import { makeRegistry, testPlayer, testState } from './night-test-kit.js';
import { createTestHost } from './production-test-host.js';

async function harness(selected: readonly number[], marks = [2, 3], extra: readonly CharacterPlugin[] = []) {
  const registry = makeRegistry([
    harpy, { id: 'villager', team: 'townsfolk', hooks: {} },
    { id: 'imp', team: 'demon', hooks: {} }, ...extra,
  ]);
  const state = testState('night', 0, [
    testPlayer(1, { role: 'harpy', alignment: 'evil' }),
    testPlayer(2, { role: 'villager' }), testPlayer(3, { role: 'villager' }),
    testPlayer(4, { role: 'imp', alignment: 'evil' }),
    testPlayer(5, { role: 'villager' }), testPlayer(6, { role: 'villager' }),
  ]);
  const gateway = createStubDecisionGateway([[marks[0]], [marks[1]], [...selected]], { autoConfirm: true });
  const host = createTestHost(state, registry, gateway);
  const loop = createGameLoop({ state, registry, gateway, deathResolver: host.deathResolver, contexts: host.factory });
  await loop.start(); await loop.enterDay();
  const judge = (id = 'ruling') => loop.judgeMadness(marks[0]!, '公开否认被要求的疯狂', id);
  const deaths = () => state.journal.entries.flatMap(entry => entry.event.type === 'life.changed' && !entry.event.alive ? [entry.event.seat] : []);
  const announced = () => state.journal.entries.flatMap(entry => entry.audience.kind === 'public' && entry.event.type === 'life.announced' && !entry.event.alive ? [entry.event.seat] : []);
  return { ...host, state, registry, loop, judge, deaths, announced };
}

describe('generic madness consequences in the production host', () => {
  it('checks the complete ordered death batch and announces daytime deaths without consuming execution', async () => {
    const h = await harness([3, 2]);
    h.state.dayState.pendingExecution = 5;
    const result = await h.judge();
    expect(result.checkpoints).toEqual([{ trigger: 'death', deferred: false, verdict: null }]);
    expect(h.deaths()).toEqual([3, 2]);
    expect(h.announced()).toEqual([2, 3]);
    expect(h.state.dayState).toMatchObject({ pendingExecution: 5, executedToday: false, dayEnded: false });
    expect(h.state.journal.entries.some(entry => entry.event.type === 'execution.resolved')).toBe(false);
    const count = h.state.journal.entries.length;
    await h.judge();
    expect(h.state.journal.entries).toHaveLength(count);
    await h.loop.acceptNomination({ nominator: 6, nominee: 1 });
    expect(h.state.dayState.acceptedNomination).toMatchObject({ nominator: 6, nominee: 1 });
  });

  it.each(['execution', 'dusk'] as const)('allows direct deaths after %s has closed execution admission', async stage => {
    const h = await harness([3]);
    if (stage === 'execution') { h.state.dayState.pendingExecution = 5; await h.loop.execute(); }
    else await h.loop.endDay();
    await h.judge();
    expect(h.deaths()).toEqual(stage === 'execution' ? [5, 3] : [3]);
    expect(h.announced()).toContain(3);
    expect(h.state.journal.entries.filter(entry => entry.event.type === 'execution.resolved')).toHaveLength(stage === 'execution' ? 1 : 0);
  });

  it('finishes only after all chosen targets die when the first target is the Demon', async () => {
    const checked: boolean[][] = [];
    const h = await harness([4, 1], [4, 1], [{ id: 'villager', team: 'townsfolk', hooks: {
      winCondition: async (ctx, event) => {
        if (event.trigger === 'death') checked.push([ctx.players.find(player => player.seat === 4)!.alive, ctx.players.find(player => player.seat === 1)!.alive]);
        return event.current;
      },
    } }]);
    expect(await h.judge()).toMatchObject({ ended: true, verdict: { winner: 'good', reason: 'all-demons-dead' } });
    expect(h.deaths()).toEqual([4, 1]);
    expect(checked.length).toBeGreaterThan(0);
    expect(checked.every(value => value[0] === false && value[1] === false)).toBe(true);
    expect(h.state.journal.revealed).toBe(true);
    expect(h.gateway.closed).toBe(true);
  });

  it('keeps a nonterminal night death private until dawn', async () => {
    const h = await harness([3]);
    await h.loop.endDay(); transitionPhase(h.state, 'enterNight');
    const result = await h.judge();
    expect(result.checkpoints).toEqual([{ trigger: 'death', deferred: false, verdict: null }]);
    expect(h.deaths()).toEqual([3]); expect(h.announced()).toEqual([]);
    await h.loop.enterDay(); expect(h.announced()).toEqual([3]);
  });

  it.each([mutant, cerenovus])('does not ask $id for an additional execution after today already had one', async plugin => {
    const h = await harness([], [2, 3], [plugin]);
    h.state.players[1]!.role = plugin.id;
    await h.factory.buildContext(h.state.players[1]!).update(draft => {
      draft.state.cerenovus = [{ target: 2, role: 'villager', startsDay: 1, untilDawn: 2 }];
    });
    h.state.dayState.pendingExecution = 5; await h.loop.execute();
    await h.judge();
    expect(h.deaths()).toEqual([5]);
    expect(h.state.players[1]!.alive).toBe(true);
  });

  it('runs an unknown plugin and guards execution responses independently of direct deaths', async () => {
    const flags: (boolean | undefined)[] = [];
    const custom: CharacterPlugin = { id: 'custom-madness-consequence', team: 'townsfolk', hooks: {
      onMadness: async (ctx, event) => {
        flags.push(event.executionAllowed);
        await ctx.kill({ seat: 6, alive: true });
        return { immediateExecution: { seat: 2, alive: true } };
      },
    } };
    const h = await harness([], [2, 3], [custom]);
    h.state.players[4]!.role = custom.id;
    h.state.dayState.pendingExecution = 3; await h.loop.execute();
    const result = await h.judge();
    expect(flags).toEqual([false]);
    expect(result.checkpoints.map(point => point.trigger)).toEqual(['death']);
    expect(h.deaths()).toEqual([3, 6]);
    expect(h.state.players[1]!.alive).toBe(true);
    expect(h.state.journal.entries.filter(entry => entry.event.type === 'execution.resolved')).toHaveLength(1);
  });

  it.each(['public','blind'] as const)('preserves spent and unspent ghost votes after an immediate execution cancels a %s ballot', async visibility => {
    const state = testState('day', 1, [
      testPlayer(1, { role: 'imp', alignment: 'evil' }), testPlayer(2, { role: 'custom-execution' }),
      testPlayer(3), testPlayer(4), testPlayer(5),
      testPlayer(6, { alive: false, votes: 1 }), testPlayer(7, { alive: false, votes: 1 }),
    ]);
    for (const seat of [6,7]) recordGameEvent(state, {audience: {kind:'public'}, event: {type:'life.announced', seat, alive:false}});
    state.dayState.acceptedNomination = { nominator: 4, nominee: 5, token: 'accepted' };
    const registry = makeRegistry([
      { id: 'imp', team: 'demon', hooks: {} },
      { id: 'custom-execution', team: 'townsfolk', hooks: { passive: {voteVisibility: () => visibility}, onMadness: async () => ({ immediateExecution: { seat: 3, alive: true } }) } },
    ]);
    const gateway = createDecisionGateway();
    const host = createTestHost(state, registry, gateway);
    const loop = createGameLoop({ state, registry, gateway, contexts: host.factory, deathResolver: host.deathResolver });
    const ballot = loop.startVote('accepted');
    try {
      await expect.poll(() => loop.canInterruptDay).toBe(true);
      gateway.answer(gateway.pending().find(value => value.ownerSeat === 6)!.id, 'inFavor');
      await expect.poll(() => state.players[5]!.votes).toBe(0);
      await loop.interruptMadness(2, '执行后停止旧投票', 'interrupt');
      await expect.poll(() => gateway.pending().length).toBe(0);
      await ballot;
      expect(state.players[5]!.votes).toBe(0); expect(state.players[6]!.votes).toBe(1);
      expect(state.dayState).toMatchObject({ pendingExecution: null, executedToday: true, nominations: [] });
      expect(state.dayState.acceptedNomination).toBeUndefined();
      expect(state.journal.entries.some(entry => entry.event.type === 'vote.cast')).toBe(false);
      const balances = () => projectGameView(state,{kind:'spectator'}).players.slice(5).map(p=>p.deadVoteAvailable);
      expect(balances()).toEqual([visibility === 'blind',true]);
      await loop.endDay();
      expect(balances()).toEqual([false,true]);
      await loop.enterNight();
      await host.factory.buildContext(state.players[1]!).revive({seat:6,alive:false});
      expect(balances()).toEqual([false,true]);
      expect(state.journal.entries.filter(entry => entry.event.type === 'execution.resolved')).toHaveLength(1);
    } finally { gateway.close(); await ballot.catch(() => {}); }
  });
});
