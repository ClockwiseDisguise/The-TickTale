import { describe, expect, it } from 'vitest';
import { createContextFactory, createDeathResolver, runNight, statusOf, type ContextFactory, type EffectId, type GameState, type Player, type PluginState, type NightContext, type DecisionGateway } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { createCharacterRegistry, officialCharacters, poisoner, imp, monk, soldier, butler, saint, chef, ravenkeeper, undertaker, drunk, virgin, slayer, mayor, spy, scarletWoman } from '../src/index.js';
function harness(role: string, answers: readonly unknown[] = [], disguise = 'monk') {
  const registry = createCharacterRegistry([...officialCharacters, {
      id: 'controller', team: 'townsfolk', hooks: {}
    }]);
  const plugin = registry.get(role)!;
  const players: Player[] = [1, 2, 3, 4, 5].map(seat => ({
    seat, role: seat === 1 ? role : 'controller', alignment: seat === 1 && (plugin.team === 'minion' || plugin.team === 'demon') ? 'evil' : 'good', alive: true, votes: 99999, status: {
      effects: []
    }
  }));
  const state: GameState = {
    gameId: 'trusted-roles' as GameState['gameId'], players, setup: {
      spectatorVisibility: 'public', setupChoices: new Map([[1, {
            disguise
          }]])
    }, phase: 'night', dayNumber: 0, status: 'running', verdict: null, dayState: {
      nominations: [], pendingExecution: null, executedToday: false, dayEnded: false
    }, log: {
      entries: [], sealed: false
    }
  };
  const pluginStates = new Map<number, PluginState>(players.map(p => [p.seat, {}]));
  let contexts: ContextFactory;
  const death = createDeathResolver(state, {
    registry, buildContext: p => contexts.buildContext(p)
  });
  const stub = createStubDecisionGateway(answers, { autoConfirm: true });
  const questions: unknown[] = [];
  const gateway: DecisionGateway = {
    ...stub,
    open: request => {
      questions.push(request.question);
      return stub.open(request);
    },
  };
  contexts = createContextFactory({
    state, registry, pluginStates, deathResolver: death, gateway, random: {
      next: () => 0, int: min => min, pick: items => items[0]!, shuffle: items => items
    }
  });
  const owner = () => contexts.buildContext(players[0]!);
  const controller = () => contexts.buildContext(players[4]!);
  const night = (n = 2): NightContext => contexts.buildNightContext({
    owner: players[0]!, role, nightNumber: n, night: {
      insert() {
      }, suppress() {
      }, suppressWake() {
      }, awaken() {
      }
    }
  }, {
    tags: role === 'imp' ? ['demon-ability'] : []
  });
  async function afflict() {
    let id!: EffectId;
    await controller().update(d => {
      id = d.effects.create({
        target: 1, kind: 'drunk'
      });
    });
    return id;
  }
  const end = (id: EffectId) => controller().update(d => d.effects.end(id));
  return {
    players, state, owner, night, controller, afflict, end, gateway, registry, questions, contexts
  };
}
const attack = {
  target: {
    seat: 2, alive: true
  }, source: 'test' as never, sourceSeat: 5, tags: ['demon-ability'] as const
};
describe('trusted characters own impairment', () => {
  it('impaired Virgin consumes the first nomination permanently without requesting execution', async () => {
    const h = harness('virgin');
    const id = await h.afflict();
    const event = { nominator: { seat: 2, alive: true }, nominee: { seat: 1, alive: true } };
    const before = h.owner().state;
    await expect(virgin.hooks.onNomination!(h.owner(), event)).resolves.toBeUndefined();
    expect(before.usesRemaining).toBeUndefined();
    expect(h.owner().state.usesRemaining).toEqual({ virgin: 0 });
    await h.end(id);
    await expect(virgin.hooks.onNomination!(h.owner(), event)).resolves.toBeUndefined();
    expect(h.questions).toEqual([]);
  });

  it('impaired Slayer spends its shot without killing, including after recovery', async () => {
    const h = harness('slayer');
    h.players[1]!.role = 'imp';
    const id = await h.afflict();
    const event = { player: { seat: 1, alive: true }, claim: { type: 'roleGuess' as const, guesses: [{ target: { seat: 2, alive: true }, role: 'imp' }] } };
    await slayer.hooks.onPublicClaim!(h.owner(), event);
    expect(h.owner().state.usesRemaining).toEqual({ slayer: 0 });
    await h.end(id);
    await slayer.hooks.onPublicClaim!(h.owner(), event);
    expect(h.players[1]!.alive).toBe(true);
  });

  it('impaired Mayor neither redirects nor wins and still records executions transactionally', async () => {
    const h = harness('mayor');
    h.players[3]!.alive = false;
    h.players[4]!.alive = false;
    const id = await h.afflict();
    await expect(mayor.hooks.onWillDeath!(h.owner(), { ...attack, target: { seat: 1, alive: true } }, 'night')).resolves.toBe(false);
    await expect(mayor.hooks.winCondition!(h.owner(), { trigger: 'dusk', current: null })).resolves.toBeNull();
    await mayor.hooks.onExecution!(h.owner(), { player: { seat: 2, alive: true } });
    expect(h.owner().state.mayor).toEqual({ executedToday: true });
    await h.end(id);
    await expect(mayor.hooks.winCondition!(h.owner(), { trigger: 'dusk', current: null })).resolves.toBeNull();
    await mayor.hooks.onDawn!(h.owner(), {});
    await expect(mayor.hooks.winCondition!(h.owner(), { trigger: 'dusk', current: null })).resolves.toEqual({ winner: 'good', reason: 'mayor-three-alive' });
    expect(h.questions).toEqual([]);
  });

  it('impaired Spy explicitly requests a fake grimoire while keeping truthful player snapshots', async () => {
    const lie = { confirmed: true, players: [1,2,3,4,5].map(seat => ({ seat, role: 'controller', alignment: 'good', alive: true, drunk: false, poisoned: false, perceivedRole: null, deadVoteAvailable: true })) };
    const h = harness('spy', [lie]);
    await h.afflict();
    await spy.hooks.onNight!(h.night());
    expect(h.owner().players[0]).toMatchObject({ role: 'spy', team: 'minion', status: { drunk: true } });
    expect(h.state.log.entries.filter(entry => entry.type === 'learn')).toEqual([]);
    expect(h.questions[0]).toMatchObject({ type: 'freeform', form: { type: 'grimoire', editable: true } });
  });

  it.each(['spy', 'recluse'])('impaired %s answers both identity readings with truth without decisions', async role => {
    const h = harness(role);
    const id = await h.afflict();
    const ctx = h.controller();
    await expect(ctx.registration.identity(h.owner().self, 'role')).resolves.toMatchObject({ role, team: role === 'spy' ? 'minion' : 'outsider' });
    await expect(ctx.registration.identity(h.owner().self, 'alignment')).resolves.toMatchObject({ alignment: role === 'spy' ? 'evil' : 'good' });
    h.players[0]!.alive = false;
    await expect(ctx.registration.identity(h.owner().self, 'role')).resolves.toMatchObject({ role });
    await h.end(id);
    expect(h.questions).toEqual([]);
  });

  it('impaired Scarlet Woman cannot inherit a true Demon death after five players were alive', async () => {
    const h = harness('scarlet-woman');
    h.players[1]!.role = 'imp';
    h.players[1]!.alive = false;
    await h.afflict();
    await scarletWoman.hooks.onOtherDeath!(h.owner(), { player: { seat: 2, alive: false }, sourceSeat: null, tags: [], phase: 'night' });
    expect(h.owner().self.role).toBe('scarlet-woman');
  });

  it('Monk updates detached memory, then clears the ward at dawn', async () => {
    const h = harness('monk', [[2]]);
    const before = h.owner().state;
    await monk.hooks.onNight!(h.night());
    expect(before.monk).toBeUndefined();
    expect(h.owner().state.monk).toEqual({ target: { seat: 2, alive: true } });
    await monk.hooks.onDawn!(h.owner(), {});
    expect(h.owner().state.monk).toBeUndefined();
    expect(await monk.hooks.passive!.deathImmunity!(h.owner(), attack, h.state.phase)).toBe(false);
  });
  it('Butler retains the master through death and clears it on role loss', async () => {
    const h = harness('butler', [[2]]);
    await butler.hooks.onNight!(h.night());
    const selected = h.owner().state;
    expect(Object.isFrozen(selected.butler)).toBe(true);
    await butler.hooks.onAbilityLost!(h.owner(), { reason: 'death' });
    expect(h.owner().state.butler).toEqual({ master: { seat: 2, alive: true } });
    await butler.hooks.onAbilityLost!(h.owner(), { reason: 'roleChange' });
    expect(h.owner().state.butler).toBeUndefined();
    expect(selected.butler).toEqual({ master: { seat: 2, alive: true } });
  });

  it('impaired Imp chooses but submits no kill', async () => {
    const h = harness('imp', [[2]]);
    await h.afflict();
    await imp.hooks.onNight!(h.night());
    expect(h.players[1]!.alive).toBe(true);
  });
  it('impaired Poisoner choice never activates after recovery', async () => {
    const h = harness('poisoner', [[2]]);
    const id = await h.afflict();
    await poisoner.hooks.onFirstNight!(h.night(1));
    await h.end(id);
    expect(statusOf(h.players[1]!).poisoned).toBe(false);
    expect(h.owner().state.poison).toBeUndefined();
  });
  it('Poisoner suspends and restores the same effect; dusk ends it permanently', async () => {
    const h = harness('poisoner', [[2]]);
    await poisoner.hooks.onFirstNight!(h.night(1));
    const id = (h.owner().state.poison as {
      effectId: EffectId;
    }).effectId;
    expect(h.owner().effects.get(id)?.state).toBe('active');
    const external = await h.afflict();
    expect(h.owner().effects.get(id)?.state).toBe('suspended');
    expect(statusOf(h.players[1]!).poisoned).toBe(false);
    await h.end(external);
    expect(h.owner().effects.get(id)?.state).toBe('active');
    await h.afflict();
    await poisoner.hooks.onDusk!(h.owner(), {});
    expect(h.owner().effects.get(id)?.state).toBe('ended');
  });
  it('self-poison stays active without a suspension feedback loop', async () => {
    const h = harness('poisoner', [[1]]);
    await poisoner.hooks.onFirstNight!(h.night(1));
    expect(statusOf(h.players[0]!).poisoned).toBe(true);
  });
  it('impaired Monk choice cannot activate after recovery', async () => {
    const h = harness('monk', [[2]]);
    const id = await h.afflict();
    await monk.hooks.onNight!(h.night());
    await h.end(id);
    expect(await monk.hooks.passive!.deathImmunity!(h.owner(), attack, h.state.phase)).toBe(false);
  });
  it('sober Monk ward is suppressed while impaired', async () => {
    const h = harness('monk', [[2]]);
    await monk.hooks.onNight!(h.night());
    await h.afflict();
    expect(await monk.hooks.passive!.deathImmunity!(h.owner(), attack, h.state.phase)).toBe(false);
  });
  it('impaired Soldier supplies no immunity', async () => {
    const h = harness('soldier');
    await h.afflict();
    expect(await soldier.hooks.passive!.deathImmunity!(h.owner(), {
      ...attack, target: {
        seat: 1, alive: true
      }
    }, h.state.phase)).toBe(false);
  });
  it('impaired Butler selection cannot constrain votes after recovery', async () => {
    const h = harness('butler', [[2]]);
    const id = await h.afflict();
    await butler.hooks.onNight!(h.night());
    await h.end(id);
    const draft = {
      nominator: {
        seat: 2, alive: true
      }, nominee: {
        seat: 3, alive: true
      }, ballots: [{
          voter: {
            seat: 1, alive: true
          }, votes: 1
        }]
    };
    await butler.hooks.passive?.voteSettlement?.(h.owner(), draft);
    expect(draft.ballots[0]!.votes).toBe(1);
  });
  it('impaired Saint execution does not become a loss after recovery', async () => {
    const h = harness('saint');
    const id = await h.afflict();
    await saint.hooks.onDeath!(h.owner(), {
      player: {
        seat: 1, alive: false
      }, sourceSeat: null, tags: ['execution'], phase: 'day'
    });
    await h.end(id);
    expect(await saint.hooks.winCondition!(h.owner(), {
      trigger: 'execution', current: null
    })).toBeNull();
  });
  it('Chef explicitly requests misinformation with truthful context', async () => {
    const h = harness('chef', [{
        type: 'evilNeighborPairs', count: 4
      }]);
    await h.afflict();
    await chef.hooks.onFirstNight!(h.night(1));
    expect(h.owner().self.status.drunk).toBe(true);
    expect(h.state.log.entries.at(-1)?.data).toEqual({
      type: 'evilNeighborPairs', count: 4
    });
  });
  it('impaired Ravenkeeper still chooses and receives misinformation', async () => {
    const h = harness('ravenkeeper', [[2], {
        type: 'playerRole', player: {
          seat: 2, alive: true
        }, role: 'imp'
      }]);
    await h.afflict();
    await ravenkeeper.hooks.onDeath!(h.owner(), {
      player: {
        seat: 1, alive: false
      }, sourceSeat: 5, tags: ['demon-ability'], phase: 'night'
    });
    expect(h.state.log.entries.at(-1)?.data).toEqual({
      type: 'playerRole', player: {
        seat: 2, alive: true
      }, role: 'imp'
    });
  });
  it('Undertaker projects the learned player to public fields', async () => {
    const h = harness('undertaker');
    await undertaker.hooks.onOtherDeath!(h.owner(), {
      player: {
        seat: 2, alive: false
      }, sourceSeat: null, tags: ['execution'], phase: 'day'
    });
    await undertaker.hooks.onNight!(h.night());
    expect(h.state.log.entries.at(-1)?.data.player).toEqual({
      seat: 2, alive: true
    });
  });
  it('Drunk simulates Monk with isolated memory and no real protection', async () => {
    const h = harness('drunk', [[2]]);
    await drunk.hooks.onSetup!(h.owner());
    await drunk.hooks.onFirstNight!(h.night(1));
    const plans = drunk.hooks.onNightSchedule!({
      self: h.owner().self, players: h.owner().players, state: h.owner().state, ability: h.owner().ability, nightNumber: 2
    })!;
    await plans[0]!.action(h.night());
    expect(h.owner().state.monk).toBeUndefined();
    expect(statusOf(h.players[0]!).drunk).toBe(true);
    expect(h.gateway.pending()).toEqual([]);
    expect(h.questions).toHaveLength(2);
    expect(h.questions[0]).toMatchObject({ actorSeat: 1, roleId: 'monk' });
    expect(h.questions[1]).toMatchObject({ form: { type: 'confirmation' }, reference: { impaired: true } });
  });

  it('Drunk reentry runs through production role change and night scheduling without setup replay', async () => {
    const h = harness('drunk', [[2]]);
    await drunk.hooks.onSetup!(h.owner());
    await drunk.hooks.onFirstNight!(h.night(1));
    const oldEffect = (h.owner().state.drunk as { effectId: EffectId }).effectId;
    const plans = drunk.hooks.onNightSchedule!({
      self: h.owner().self, players: h.owner().players, state: h.owner().state, ability: h.owner().ability, nightNumber: 2,
    })!;
    await h.owner().changeRole({ seat: 1, alive: true }, 'controller');
    expect(statusOf(h.players[0]!).drunk).toBe(false);
    await h.owner().changeRole({ seat: 1, alive: true }, 'drunk');
    await plans[0]!.action(h.night());
    expect(h.questions).toEqual([]);
    h.state.dayNumber = 1;
    await runNight(h.state, { registry: h.registry, buildContext: request => h.contexts.buildNightContext(request) });
    expect(statusOf(h.players[0]!).drunk).toBe(true);
    expect(h.owner().effects.get(oldEffect)?.state).toBe('ended');
    expect(h.questions).toHaveLength(2);
    expect(h.questions[0]).toMatchObject({ actorSeat: 1, roleId: 'monk' });
    expect(h.questions[1]).toMatchObject({ form: { type: 'confirmation' }, reference: { impaired: true } });
  });
  it('a Drunk with a passive disguise restores identity drunkenness on reentry', async () => {
    const h = harness('drunk', [], 'soldier');
    await drunk.hooks.onSetup!(h.owner());
    await drunk.hooks.onFirstNight!(h.night(1));
    await h.owner().changeRole({ seat: 1, alive: true }, 'controller');
    await h.owner().changeRole({ seat: 1, alive: true }, 'drunk');
    h.state.dayNumber = 1;
    await runNight(h.state, { registry: h.registry, buildContext: request => h.contexts.buildNightContext(request) });
    expect(statusOf(h.players[0]!).drunk).toBe(true);
    expect(h.questions).toEqual([]);
  });
  it('Saint does not reuse an execution from an earlier life when impaired on the next death', async () => {
    const h = harness('saint');
    const event = {
      player: {
        seat: 1, alive: false
      }, sourceSeat: null, tags: ['execution'] as const, phase: 'day' as const
    };
    await saint.hooks.onDeath!(h.owner(), event);
    const id = await h.afflict();
    await saint.hooks.onDeath!(h.owner(), event);
    await h.end(id);
    expect(await saint.hooks.winCondition!(h.owner(), {
      trigger: 'execution', current: null
    })).toBeNull();
  });

  it('Drunk forwards death observations into simulated memory and consumes that memory at night', async () => {
    const lie = { type: 'executedRole', player: { seat: 2, alive: true }, role: 'imp' };
    const h = harness('drunk', [lie], 'undertaker');
    await drunk.hooks.onSetup!(h.owner());
    await drunk.hooks.onFirstNight!(h.night(1));
    await drunk.hooks.onOtherDeath!(h.owner(), {
      player: { seat: 2, alive: false }, tags: ['execution'], sourceSeat: null, phase: 'day',
    });
    expect(h.owner().state.undertaker).toBeUndefined();
    expect(h.owner().state.drunk).toMatchObject({ simulatedState: { undertaker: { seat: 2 } } });
    const plans = drunk.hooks.onNightSchedule!({
      self: h.owner().self, players: h.owner().players, state: h.owner().state, ability: h.owner().ability, nightNumber: 2,
    })!;
    await plans[0]!.action(h.night());
    expect(h.state.log.entries.at(-1)?.data).toEqual(lie);
    expect(h.owner().state.drunk).toMatchObject({ simulatedState: {} });
    expect(h.questions[0]).toMatchObject({ actorSeat: 1, roleId: 'undertaker' });
  });
});
