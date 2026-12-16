import { describe, expect, it } from 'vitest';
import { createDecisionGateway, createGameEngine, type CharacterPlugin, type GameId } from '../src/index.js';
import { makeRegistry } from './night-test-kit.js';

const storyteller = { kind: 'storyteller' } as const;
const nominator = { kind: 'player', seat: 1 } as const;

async function setup(hooks: CharacterPlugin['hooks'], extraHooks: CharacterPlugin['hooks'] = {}) {
  const plugins: CharacterPlugin[] = [
    { id: 'caller', team: 'townsfolk', hooks },
    { id: 'subject', team: 'townsfolk', hooks: extraHooks },
    { id: 'witness', team: 'townsfolk', hooks: {} },
    { id: 'helper', team: 'minion', hooks: {} },
    { id: 'survivor', team: 'demon', hooks: {} },
  ];
  let ballots = 0;
  const gateway = createDecisionGateway({ onOpened: decision => queueMicrotask(() => {
    if (decision.kind === 'storyteller') gateway.answer(decision.id, { confirmed: true });
    else {
      if (decision.kind === 'vote') ballots++;
      gateway.abandon(decision.id);
    }
  }) });
  const engine = createGameEngine({ registry: makeRegistry(plugins), gateway,
    random: { next: () => 0, int: min => min, pick: items => items[0]!, shuffle: items => items } });
  const roles = plugins.map(plugin => plugin.id);
  await engine.start({ gameId: 'nomination-checkpoint' as GameId, script: { roles, minPlayers: 5, maxPlayers: 5 },
    seats: roles.map((role, index) => ({ seat: index + 1, role })), options: { spectatorVisibility: 'public' } });
  await engine.dispatch({ type: 'enterDay', actor: storyteller });
  return { engine, ballotCount: () => ballots, reduceToThree: async () => {
    for (const target of [3, 4]) await engine.dispatch({ type: 'storytellerKill', actor: storyteller, target });
  } };
}

const lethal: CharacterPlugin['hooks'] = { onNomination: async (ctx, event) => { await ctx.kill(event.nominee); } };

describe.each([false, true])('nomination with acceptOnly=%s', acceptOnly => {
  const command = { type: 'nominate', actor: nominator, nominee: 2, acceptOnly } as const;

  it('ends at two survivors before opening a single ballot', async () => {
    const h = await setup(lethal);
    await h.reduceToThree();
    const result = await h.engine.dispatch(command);
    expect(result).toMatchObject({ ended: true, verdict: { winner: 'evil' }, checkpoints: [{ trigger: 'death' }] });
    expect(h.ballotCount()).toBe(0);
    expect(h.engine.state.dayState.acceptedNomination).toBeUndefined();
    expect(h.engine.state.dayState.nominations).toEqual([]);
    expect(h.engine.state.journal.entries.filter(entry => entry.event.type === 'vote.settled')).toEqual([]);
  });

  it.each([true, false])('continues voting with enough survivors (lethal=%s)', async kills => {
    const h = await setup(kills ? lethal : {});
    const result = await h.engine.dispatch(command);
    expect(result.ended).toBe(false);
    expect(result.checkpoints.map(cp => cp.trigger)).toEqual(kills ? ['death'] : []);
    const announced = h.engine.state.journal.entries.filter(entry => entry.event.type === 'life.announced');
    expect(announced.map(entry => entry.event)).toEqual(kills ? [{ type: 'life.announced', seat: 2, alive: false, atDawn: false }] : []);
    if (acceptOnly) {
      expect(h.ballotCount()).toBe(0);
      await h.engine.dispatch({ type: 'startVote', actor: storyteller, token: h.engine.state.dayState.acceptedNomination!.token });
    }
    expect(h.ballotCount()).toBe(5);
    expect(h.engine.state.dayState.nominations).toHaveLength(1);
  });

  it('checks the completed death when a later nomination listener resumes on retry', async () => {
    const h = await setup({ onNomination: async (ctx, event) => {
      await ctx.kill(event.nominee);
      throw new Error('notification failed after death');
    } });
    await h.reduceToThree();
    await expect(h.engine.dispatch(command)).rejects.toThrow('notification failed after death');
    expect(h.engine.state.deathResolutionFailed).toBeUndefined();
    await expect(h.engine.dispatch(command)).resolves.toMatchObject({ ended: true, checkpoints: [{ trigger: 'death' }] });
    expect(h.ballotCount()).toBe(0);
  });

  it('ends before acting on an immediate execution request from the same nomination', async () => {
    const h = await setup({ onNomination: async (ctx, event) => {
      await ctx.kill(event.nominee);
      return { immediateExecution: event.nominator };
    } });
    await h.reduceToThree();
    await expect(h.engine.dispatch(command)).resolves.toMatchObject({ ended: true, checkpoints: [{ trigger: 'death' }] });
    expect(h.engine.state.players.find(player => player.seat === 1)?.alive).toBe(true);
    expect(h.engine.state.dayState.executedToday).toBe(false);
    expect(h.ballotCount()).toBe(0);
  });

  it('refuses to continue after a nomination listener catches an incomplete death pipeline', async () => {
    const h = await setup({ onNomination: async (ctx, event) => {
      await ctx.kill(event.nominee).catch(() => {});
    } }, { onDeath: async () => { throw new Error('incomplete death'); } });
    await h.reduceToThree();
    await expect(h.engine.dispatch(command)).rejects.toThrow(/death/i);
    expect(h.engine.state.deathResolutionFailed).toBe(true);
    expect(h.engine.state.verdict).toBeNull();
    expect(h.ballotCount()).toBe(0);
    const token = h.engine.state.dayState.acceptedNomination!.token;
    await expect(h.engine.dispatch({ type: 'startVote', actor: storyteller, token })).rejects.toThrow(/death/i);
    expect(h.ballotCount()).toBe(0);
  });
});
