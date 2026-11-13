import { describe, expect, it } from 'vitest';
import {
  createContextFactory, createDeathResolver, statusOf,
  type ContextFactory, type EffectId, type GameState, type Player, type PluginState,
} from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { createCharacterRegistry } from '../src/registry.js';
import { pukka } from '../src/demons/pukka.js';
import { monk } from '../src/townsfolk/monk.js';
import { soldier } from '../src/townsfolk/soldier.js';
import { poisoner } from '../src/minions/poisoner.js';

function harness(answers: readonly number[]) {
  const roles = ['pukka', 'soldier', 'monk', 'ward', 'poisoner', 'controller'];
  const players: Player[] = roles.map((role, index) => ({
    seat: index + 1, role, alignment: index === 0 || index === 4 ? 'evil' : 'good',
    alive: true, votes: 1, status: { effects: [] },
  }));
  const state: GameState = {
    gameId: 'demon-immunity' as GameState['gameId'], players,
    setup: { spectatorVisibility: 'public' }, phase: 'night', dayNumber: 1,
    status: 'running', verdict: null,
    dayState: { nominations: [], pendingExecution: null, executedToday: false, dayEnded: false },
    log: { entries: [], sealed: false },
  };
  const registry = createCharacterRegistry([pukka, monk, soldier, poisoner,
    { id: 'ward', team: 'townsfolk', hooks: {} },
    { id: 'controller', team: 'townsfolk', hooks: {} },
  ]);
  let contexts: ContextFactory;
  const deathResolver = createDeathResolver(state, { registry, buildContext: player => contexts.buildContext(player) });
  contexts = createContextFactory({
    state, registry, deathResolver,
    pluginStates: new Map<number, PluginState>(players.map(player => [player.seat, {}])),
    gateway: createStubDecisionGateway(answers.map(seat => [seat])),
    random: { next: () => 0, int: min => min, pick: items => items[0]!, shuffle: items => items },
  });
  const ctx = (seat: number) => contexts.buildContext(players[seat - 1]!);
  const nightCtx = (seat = 1, nightNumber = 2) => contexts.buildNightContext({
    owner: players[seat - 1]!, role: roles[seat - 1]!, nightNumber,
    night: { insert() {}, suppress() {}, suppressWake() {}, awaken() {} },
  });
  async function act(seat: number, nightNumber = 2) {
    const context = nightCtx(seat, nightNumber);
    await registry.get(context.ability.role)!.hooks.onNight!(context);
    return context;
  }
  async function afflict(seat: number, kind: 'drunk' | 'poisoned' = 'drunk') {
    let id!: EffectId;
    await ctx(6).update(draft => { id = draft.effects.create({ target: seat, kind }); });
    return id;
  }
  const end = (id: EffectId) => ctx(6).update(draft => draft.effects.end(id));
  const poisoned = (seat: number) => statusOf(players[seat - 1]!).poisoned;
  return { players, ctx, nightCtx, act, afflict, end, poisoned };
}

describe('harmful demon effect protection through real contexts', () => {
  it('healthy Soldier rejects Pukka poison without scheduling a future death', async () => {
    const h = harness([2]);
    await h.act(1);
    expect(h.poisoned(2)).toBe(false);
    expect(h.players[1]!.status.effects[0]?.state).toBe('ended');
    expect(h.ctx(1).state.pukka).toEqual({ poisonings: [] });
  });

  it('healthy Monk ward rejects Pukka poison while Poisoner still poisons it', async () => {
    const h = harness([4, 4, 4]);
    await h.act(3);
    await h.act(1);
    expect(h.poisoned(4)).toBe(false);
    await h.act(5);
    expect(h.poisoned(4)).toBe(true);
  });

  it('Poisoner can poison a healthy Soldier', async () => {
    const h = harness([2]);
    await h.act(5);
    expect(h.poisoned(2)).toBe(true);
  });

  it.each([pukka, poisoner])('simulated $id collects a choice without applying poison', async plugin => {
    const h = harness([4]);
    const simulated = Object.assign(h.nightCtx(6).simulate(plugin.id, ['simulation']), { nightNumber: 2 });
    await plugin.hooks.onNight!(simulated);
    expect(h.poisoned(4)).toBe(false);
    expect(h.players[3]!.status.effects).toEqual([]);
  });

  it.each(['drunk', 'poisoned'] as const)('%s protectors allow Pukka poison', async kind => {
    for (const seat of [2, 3]) {
      const h = harness(seat === 3 ? [4, 4] : [2]);
      if (seat === 3) await h.act(3);
      await h.afflict(seat, kind);
      await h.act(1);
      expect(h.poisoned(seat === 3 ? 4 : 2)).toBe(true);
    }
  });

  it('rechecks immunity on source restoration and never revives a blocked poison', async () => {
    const h = harness([2]);
    const impairment = await h.afflict(2);
    await h.act(1);
    const poison = h.players[1]!.status.effects.find(effect => effect.kind === 'poisoned')!.id;
    const sourceImpairment = await h.afflict(1);
    expect(h.ctx(1).effects.get(poison)?.state).toBe('suspended');
    await h.end(impairment);
    await h.end(sourceImpairment);
    expect(h.poisoned(2)).toBe(false);
    expect(h.ctx(1).effects.get(poison)?.state).toBe('ended');
    await pukka.hooks.onNightResolve!(h.nightCtx(1, 3), { nightNumber: 3, wake: 'suppressed' });
    expect(h.players[1]!.alive).toBe(true);
    expect(h.ctx(1).state.pukka).toEqual({ poisonings: [] });
  });

  it('restoring a poisoned Monk ends existing demon poison without a reaction cycle', async () => {
    const h = harness([4, 4]);
    await h.act(3);
    const impairment = await h.afflict(3, 'poisoned');
    await h.act(1);
    expect(h.poisoned(4)).toBe(true);
    await h.end(impairment);
    expect(h.poisoned(3)).toBe(false);
    expect(h.poisoned(4)).toBe(false);
    expect(h.players[3]!.status.effects[0]?.state).toBe('ended');
  });

  it('new Monk protection clears only the demon source and prevents old-target death', async () => {
    const h = harness([4, 4, 4]);
    await h.act(1);
    await h.act(5);
    const other = h.players[3]!.status.effects.find(effect => effect.source.role === 'poisoner')!.id;
    await h.act(3);
    expect(h.poisoned(4)).toBe(true);
    expect(h.players[3]!.status.effects.find(effect => effect.source.role === 'pukka')?.state).toBe('ended');
    expect(h.ctx(5).effects.get(other)?.state).toBe('active');
    await monk.hooks.onDawn!(h.ctx(3), {});
    expect(h.players[3]!.status.effects.find(effect => effect.source.role === 'pukka')?.state).toBe('ended');
    await pukka.hooks.onNightResolve!(h.nightCtx(1, 3), { nightNumber: 3, wake: 'suppressed' });
    expect(h.players[3]!.alive).toBe(true);
    expect(h.poisoned(4)).toBe(true);
    expect(h.ctx(1).state.pukka).toEqual({ poisonings: [] });
  });
});
