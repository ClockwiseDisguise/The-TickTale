import { createDayBus, evaluateWinCondition, journalEntriesFor, revealJournal } from '@ticktale/core';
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
    }, journal: {
      entries: [], revealed: false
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
    const event = {
      nominator: {
        seat: 2, alive: true
      }, nominee: {
        seat: 1, alive: true
      }
    };
    const before = h.owner().state;
    await expect(virgin.hooks.onNomination!(h.owner(), event)).resolves.toBeUndefined();
    expect(before.usesRemaining).toBeUndefined();
    expect(h.owner().state.usesRemaining).toEqual({
      virgin: 0
    });
    await h.end(id);
    await expect(virgin.hooks.onNomination!(h.owner(), event)).resolves.toBeUndefined();
    expect(h.questions).toEqual([]);
  });
  it('impaired Slayer spends its shot without killing, including after recovery', async () => {
    const h = harness('slayer');
    h.players[1]!.role = 'imp';
    const id = await h.afflict();
    const event = {
      player: {
        seat: 1, alive: true
      }, claim: {
        type: 'slayer' as const, target: 2, intentId: 'shot'
      }
    };
    await slayer.hooks.onPublicClaim!(h.owner(), event);
    expect(h.owner().state.usesRemaining).toEqual({
      slayer: 0
    });
    await h.end(id);
    await slayer.hooks.onPublicClaim!(h.owner(), event);
    expect(h.players[1]!.alive).toBe(true);
  });
  it('impaired Mayor neither redirects nor wins and still records executions transactionally', async () => {
    const h = harness('mayor');
    h.players[3]!.alive = false;
    h.players[4]!.alive = false;
    const id = await h.afflict();
    await expect(mayor.hooks.onWillDeath!(h.owner(), {
      ...attack, target: {
        seat: 1, alive: true
      }
    }, 'night')).resolves.toBe(false);
    await expect(mayor.hooks.winClaim!(h.owner(), {
      trigger: 'dusk', current: null
    })).resolves.toBeNull();
    await mayor.hooks.onExecution!(h.owner(), {
      player: {
        seat: 2, alive: true
      }
    });
    expect(h.owner().state.mayor).toEqual({
      executedToday: true
    });
    await h.end(id);
    await expect(mayor.hooks.winClaim!(h.owner(), {
      trigger: 'dusk', current: null
    })).resolves.toBeNull();
    expect(h.questions).toEqual([]);
    await mayor.hooks.onDawn!(h.owner(), {});
    await expect(mayor.hooks.winClaim!(h.owner(), {
      trigger: 'dusk', current: null
    })).resolves.toEqual({
      winner: 'good', reason: 'mayor-three-alive'
    });
    expect(h.questions).toEqual([expect.objectContaining({ form: { type: 'confirmation' }, reference: expect.objectContaining({ action: 'mayor-victory' }) })]);
  });
  it('impaired Spy explicitly requests a fake grimoire while keeping truthful player snapshots', async () => {
    const lie = { confirmed: true, players: [1,2,3,4,5].map(seat => ({ seat, role: 'controller', alignment: 'good', alive: true, drunk: false, poisoned: false, perceivedRole: null, deadVoteAvailable: true })) };
    const h = harness('spy', [lie]);
    await h.afflict();
    await spy.hooks.onNight!(h.night());
    expect(h.owner().players[0]).toMatchObject({ role: 'spy', team: 'minion', status: { drunk: true } });
    expect(h.state.journal.entries.filter(entry => entry.event.type === 'information.received')).toEqual([]);
    expect(h.questions[0]).toMatchObject({ type: 'freeform', form: { type: 'grimoire', editable: true } });
  });
  it.each(['spy', 'recluse'])('impaired %s answers both identity readings with truth without decisions', async (role) => {
    const h = harness(role);
    const id = await h.afflict();
    const ctx = h.controller();
    await expect(ctx.registration.identity(h.owner().self, 'role')).resolves.toMatchObject({
      role, team: role === 'spy' ? 'minion' : 'outsider'
    });
    await expect(ctx.registration.identity(h.owner().self, 'alignment')).resolves.toMatchObject({
      alignment: role === 'spy' ? 'evil' : 'good'
    });
    h.players[0]!.alive = false;
    await expect(ctx.registration.identity(h.owner().self, 'role')).resolves.toMatchObject({
      role
    });
    await h.end(id);
    expect(h.questions).toEqual([]);
  });
  it('impaired Scarlet Woman cannot inherit a true Demon death after five players were alive', async () => {
    const h = harness('scarlet-woman');
    h.players[1]!.role = 'imp';
    h.players[1]!.alive = false;
    await h.afflict();
    await scarletWoman.hooks.onOtherDeath!(h.owner(), {
      player: {
        seat: 2, alive: false
      }, sourceSeat: null, tags: [], phase: 'night'
    });
    expect(h.owner().self.role).toBe('scarlet-woman');
  });
  it.each(['dawn', 'death', 'roleChange'] as const)('Monk keeps detached memory and clears the ward at %s', async boundary => {
    const h = harness('monk', [[2]]);
    const before = h.owner().state;
    await monk.hooks.onNight!(h.night());
    expect(h.questions).toContainEqual(expect.objectContaining({
      type: 'choosePlayer', candidates: h.players.slice(1).map(({ seat, alive }) => ({ seat, alive })),
    }));
    const shield = monk.hooks.passive!.deathImmunity!;
    expect(await shield(h.owner(), attack, 'night')).toBe(true);
    expect(await shield(h.owner(), { ...attack, target: { seat: 3, alive: true } }, 'night')).toBe(false);
    for (const tags of [['execution'], ['pierce']] as const) {
      expect(await shield(h.owner(), { ...attack, tags }, 'day')).toBe(false);
    }
    expect(before.monk).toBeUndefined();
    expect(h.owner().state.monk).toEqual({
      target: {
        seat: 2, alive: true
      }
    });
    if (boundary === 'dawn') await monk.hooks.onDawn!(h.owner(), {});
    else await monk.hooks.onAbilityLost!(h.owner(), { reason: boundary });
    expect(h.owner().state.monk).toBeUndefined();
    expect(await monk.hooks.passive!.deathImmunity!(h.owner(), attack, h.state.phase)).toBe(false);
  });
  it('Butler retains the master through death and clears it on role loss', async () => {
    const h = harness('butler', [[2]]);
    await butler.hooks.onNight!(h.night());
    const selected = h.owner().state;
    expect(Object.isFrozen(selected.butler)).toBe(true);
    await butler.hooks.onAbilityLost!(h.owner(), {
      reason: 'death'
    });
    expect(h.owner().state.butler).toEqual({
      master: {
        seat: 2, alive: true
      }
    });
    await butler.hooks.onAbilityLost!(h.owner(), {
      reason: 'roleChange'
    });
    expect(h.owner().state.butler).toBeUndefined();
    expect(selected.butler).toEqual({
      master: {
        seat: 2, alive: true
      }
    });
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
    expect(await saint.hooks.winClaim!(h.owner(), {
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
    expect(h.state.journal.entries.flatMap(e => e.event.type === 'information.received' ? [e.event.actualMessage] : []).at(-1)).toEqual({
      type: 'evilNeighborPairs', count: 4
    });
  });
  it('impaired Ravenkeeper still chooses and receives misinformation', async () => {
    const h = harness('ravenkeeper', [[2], {
        type: 'playerRole', player: {
          seat: 2
        }, role: 'imp'
      }]);
    await h.afflict();
    await ravenkeeper.hooks.onDeath!(h.owner(), {
      player: {
        seat: 1, alive: false
      }, sourceSeat: 5, tags: ['demon-ability'], phase: 'night'
    });
    expect(h.state.journal.entries.flatMap(e => e.event.type === 'information.received' ? [e.event.actualMessage] : []).at(-1)).toEqual({
      type: 'playerRole', player: {
        seat: 2
      }, role: 'imp'
    });
  });
  it('Undertaker learns the registered executed role with public player fields and consumes the record', async () => {
    const h = harness('undertaker');
    h.players[1]!.role = 'poisoner';
    h.players[1]!.alive = false;
    await undertaker.hooks.onOtherDeath!(h.owner(), {
      player: {
        seat: 2, alive: false
      }, sourceSeat: null, tags: ['execution'], phase: 'day'
    });
    await undertaker.hooks.onNight!(h.night());
    expect(h.state.journal.entries.flatMap(e => e.event.type === 'information.received' ? [e.event.actualMessage] : []).at(-1)).toEqual({
      type: 'executedRole', player: { seat: 2 }, role: 'poisoner'
    });
    expect(h.owner().state.undertaker).toBeUndefined();
  });
  it('Undertaker ignores non-execution deaths and reports no execution', async () => {
    const h = harness('undertaker');
    for (const tags of [['demon-ability'], ['pierce']] as const) {
      await undertaker.hooks.onOtherDeath!(h.owner(), {
        player: { seat: 2, alive: false }, sourceSeat: null, tags, phase: tags[0] === 'demon-ability' ? 'night' : 'day'
      });
    }
    expect(h.owner().state.undertaker).toBeUndefined();
    await undertaker.hooks.onNight!(h.night());
    expect(h.state.journal.entries.flatMap(e => e.event.type === 'information.received' ? [e.event.actualMessage] : []).at(-1)).toEqual({ type: 'noExecutionToday' });
  });
  it('Undertaker clears an unconsumed record at dawn or on ability loss', async () => {
    const h = harness('undertaker');
    for (const reason of ['dawn', 'death', 'roleChange'] as const) {
      await undertaker.hooks.onOtherDeath!(h.owner(), { player: { seat: 2, alive: false }, sourceSeat: null, tags: ['execution'], phase: 'day' });
      expect(h.owner().state.undertaker).toEqual({ seat: 2 });
      if (reason === 'dawn') await undertaker.hooks.onDawn!(h.owner(), {});
      else await undertaker.hooks.onAbilityLost!(h.owner(), { reason });
      expect(h.owner().state.undertaker).toBeUndefined();
    }
  });
  it('Drunk simulates Monk with isolated memory and no real protection', async () => {
    const h = harness('drunk', [[2]]);
    await drunk.hooks.onSetup!(h.owner());
    await drunk.hooks.onFirstNight!(h.night(1));
    const plans = drunk.hooks.onNightSchedule!({
      character: h.owner().character, self: h.owner().self, players: h.owner().players, state: h.owner().state, ability: h.owner().ability, nightNumber: 2
    })!;
    await plans[0]!.action(h.night());
    expect(h.owner().state.monk).toBeUndefined();
    expect(statusOf(h.players[0]!).drunk).toBe(true);
    expect(h.gateway.pending()).toEqual([]);
    expect(h.questions).toHaveLength(2);
    expect(h.questions[0]).toMatchObject({
      actorSeat: 1, roleId: 'monk'
    });
  });
  it('Drunk reentry runs through production role change and night scheduling without setup replay', async () => {
    const h = harness('drunk', [[2]]);
    await drunk.hooks.onSetup!(h.owner());
    await drunk.hooks.onFirstNight!(h.night(1));
    const oldEffect = (h.owner().state.drunk as {
      effectId: EffectId;
    }).effectId;
    const plans = drunk.hooks.onNightSchedule!({
      character: h.owner().character, self: h.owner().self, players: h.owner().players, state: h.owner().state, ability: h.owner().ability, nightNumber: 2,
    })!;
    await h.owner().changeRole({
      seat: 1, alive: true
    }, 'controller');
    expect(statusOf(h.players[0]!).drunk).toBe(false);
    await h.owner().changeRole({
      seat: 1, alive: true
    }, 'drunk');
    await plans[0]!.action(h.night());
    expect(h.questions).toEqual([]);
    h.state.dayNumber = 1;
    await runNight(h.state, {
      registry: h.registry, buildContext: request => h.contexts.buildNightContext(request)
    });
    expect(statusOf(h.players[0]!).drunk).toBe(true);
    expect(h.owner().effects.get(oldEffect)?.state).toBe('ended');
    expect(h.questions).toHaveLength(2);
    expect(h.questions[0]).toMatchObject({
      actorSeat: 1, roleId: 'monk'
    });
  });
  it('a Drunk with a passive disguise restores identity drunkenness on reentry', async () => {
    const h = harness('drunk', [], 'soldier');
    await drunk.hooks.onSetup!(h.owner());
    await drunk.hooks.onFirstNight!(h.night(1));
    await h.owner().changeRole({
      seat: 1, alive: true
    }, 'controller');
    await h.owner().changeRole({
      seat: 1, alive: true
    }, 'drunk');
    h.state.dayNumber = 1;
    await runNight(h.state, {
      registry: h.registry, buildContext: request => h.contexts.buildNightContext(request)
    });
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
    expect(await saint.hooks.winClaim!(h.owner(), {
      trigger: 'execution', current: null
    })).toBeNull();
  });
  it('Drunk forwards death observations into simulated memory and consumes that memory at night', async () => {
    const lie = {
      type: 'executedRole', player: {
        seat: 2
      }, role: 'imp'
    };
    const h = harness('drunk', [lie], 'undertaker');
    await drunk.hooks.onSetup!(h.owner());
    await drunk.hooks.onFirstNight!(h.night(1));
    await drunk.hooks.onOtherDeath!(h.owner(), {
      player: {
        seat: 2, alive: false
      }, tags: ['execution'], sourceSeat: null, phase: 'day',
    });
    expect(h.owner().state.undertaker).toBeUndefined();
    expect(h.owner().state.drunk).toMatchObject({
      simulatedState: {
        undertaker: {
          seat: 2
        }
      }
    });
    const plans = drunk.hooks.onNightSchedule!({
      character: h.owner().character, self: h.owner().self, players: h.owner().players, state: h.owner().state, ability: h.owner().ability, nightNumber: 2,
    })!;
    await plans[0]!.action(h.night());
    expect(h.state.journal.entries.flatMap(e => e.event.type === 'information.received' ? [e.event.actualMessage] : []).at(-1)).toEqual(lie);
    expect(h.owner().state.drunk).toMatchObject({
      simulatedState: {}
    });
    expect(h.questions[0]).toMatchObject({
      actorSeat: 1, roleId: 'undertaker'
    });
  });
});
describe('canonical character journal', () => {
  it('Chef records zero truth evidence and a private exact receipt in one action', async () => {
    const h = harness('chef');
    await chef.hooks.onFirstNight!(h.night(1));
    const entries = h.state.journal.entries;
    expect(entries.find(e => e.event.type === 'action.started')?.event).toMatchObject({
      type: 'action.started', abilityKey: 'information', role: 'chef', mode: 'actual'
    });
    expect(entries.find(e => e.event.type === 'action.resolved')?.event).toMatchObject({
      type: 'action.resolved', outcome: 'effective', referenceMessage: {
        type: 'evilNeighborPairs', count: 0
      }
    });
    expect(entries.find(e => e.event.type === 'information.received')).toMatchObject({
      audience: {
        kind: 'seat', seat: 1
      }, event: {
        type: 'information.received', displayRole: 'chef', actualMessage: {
          type: 'evilNeighborPairs', count: 0
        }
      }
    });
  });
});
describe('canonical private mechanics', () => {
  it.each([['monk', 'protection'], ['butler', 'master']] as const)('%s records actual private state lifecycle', async (role, key) => {
    const h = harness(role, [[2]]);
    await (role === 'monk' ? monk : butler).hooks.onNight!(h.night());
    expect(h.state.journal.entries.find(e => e.event.type === 'privateState.changed')).toMatchObject({
      audience: {
        kind: 'truth'
      }, event: {
        type: 'privateState.changed', key, targetSeat: 2, state: 'active'
      }
    });
  });
  it('impaired Poisoner records accepted choice without pretending to produce an effect', async () => {
    const h = harness('poisoner', [[2]]);
    await h.afflict();
    await poisoner.hooks.onFirstNight!(h.night(1));
    expect(h.state.journal.entries.find(e => e.event.type === 'action.resolved')?.event).toMatchObject({
      outcome: 'ineffective', reason: 'impaired', targetSeat: 2
    });
  });
});
describe('journal lifecycle regressions', () => {
  it('Monk ends its private ward once and stays silent on repeated dawn', async () => {
    const h = harness('monk', [[2]]);
    await monk.hooks.onNight!(h.night());
    await monk.hooks.onDawn!(h.owner(), {});
    const count = h.state.journal.entries.length;
    await monk.hooks.onDawn!(h.owner(), {});
    expect(h.state.journal.entries.length).toBe(count);
    expect(h.state.journal.entries.filter(e => e.event.type === 'privateState.changed').map(e => e.event)).toMatchObject([{
        state: 'active'
      }, {
        state: 'ended'
      }]);
  });
  it('daytime Ravenkeeper death observation is silent', async () => {
    const h = harness('ravenkeeper');
    await ravenkeeper.hooks.onDeath!(h.owner(), {
      player: {
        seat: 1, alive: false
      }, sourceSeat: null, tags: [], phase: 'day'
    });
    expect(h.state.journal.entries).toEqual([]);
  });
  it('healthy Poisoner has one committed effective resolution', async () => {
    const h = harness('poisoner', [[2]]);
    await poisoner.hooks.onNight!(h.night());
    expect(h.state.journal.entries.filter(e => e.event.type === 'action.resolved').map(e => e.event)).toMatchObject([{
        abilityKey: 'poison', outcome: 'effective', targetSeat: 2
      }]);
  });
});
describe('actual death journal privacy', () => {
  it.each(['soldier', 'monk'])('%s preserves bypassed positive prevention only in truth', async (role) => {
    const h = harness(role, role === 'monk' ? [[2]] : []);
    const target = role === 'monk' ? 2 : 1;
    if (role === 'monk')
      await monk.hooks.onNight!(h.night());
    await h.controller().kill({
      seat: target, alive: true
    }, {
      tags: ['demon-ability', 'pierce']
    });
    expect(h.state.journal.entries.find(e => e.event.type === 'death.resolved' && e.event.seat === target)?.event).toMatchObject({
      outcome: 'killed', bypassedPreventions: [{
          seat: 1, role
        }]
    });
    expect(h.state.journal.entries.filter(e => e.audience.kind === 'seat').every(e => e.event.type === 'choice.made')).toBe(true);
  });
});
describe('canonical role histories through the real host', () => {
  it('Ravenkeeper death information inherits the actual attack cause and keeps hidden life private', async () => {
    const h = harness('ravenkeeper', [[2]]);
    const publicCandidates = h.players.map(({ seat, alive }) => ({ seat, alive }));
    let attackId: string | undefined;
    await h.controller().action.run('attack', async () => {
      attackId = h.controller().action.id;
      await h.controller().kill({
        seat: 1, alive: true
      }, {
        tags: ['demon-ability']
      });
    });
    expect(h.players[0]!.alive).toBe(false);
    expect(h.questions).toContainEqual(expect.objectContaining({
      type: 'choosePlayer', actorSeat: 1, roleId: 'ravenkeeper', candidates: publicCandidates,
    }));
    const started = h.state.journal.entries.find(e => e.event.type === 'action.started' && e.event.role === 'ravenkeeper');
    expect(started?.event).toMatchObject({
      parentActionId: attackId
    });
    const own = journalEntriesFor(h.state.journal, {
      kind: 'player', seat: 1
    });
    expect(own.map(e => e.event)).toEqual([expect.objectContaining({
        type: 'choice.made'
      }), expect.objectContaining({
        type: 'information.received', actualMessage: {
          type: 'playerRole', player: {
            seat: 2
          }, role: 'controller'
        }
      })]);
    expect(journalEntriesFor(h.state.journal, {
      kind: 'player', seat: 3
    })).toEqual([]);
    expect(journalEntriesFor(h.state.journal, {
      kind: 'storyteller'
    })).toHaveLength(h.state.journal.entries.length);
  });
  it('Scarlet takeover delivers the actual new identity only to the successor', async () => {
    const h = harness('scarlet-woman');
    h.players[1]!.role = 'imp';
    await h.controller().action.run('attack', async () => {
      await h.controller().kill({
        seat: 2, alive: true
      });
    });
    expect(h.players[0]!.role).toBe('imp');
    const own = journalEntriesFor(h.state.journal, {
      kind: 'player', seat: 1
    });
    expect(own.map(e => e.event)).toEqual([{
        type: 'information.received', recipientSeat: 1, displayRole: 'scarlet-woman', channel: 'setup', actualMessage: {
          type: 'identity', role: 'imp', alignment: 'evil'
        }
      }]);
    expect(journalEntriesFor(h.state.journal, {
      kind: 'player', seat: 3
    })).toEqual([]);
  });
  it('Imp suicide succession notifies the minion and correlates the role change', async () => {
    const h = harness('imp', [[1], [2]]);
    h.players[1]!.role = 'poisoner';
    h.players[1]!.alignment = 'evil';
    await imp.hooks.onNight!(h.night());
    expect(h.players[1]!.role).toBe('imp');
    const receipt = h.state.journal.entries.find(e => e.event.type === 'information.received' && e.event.recipientSeat === 2);
    expect(receipt?.event).toEqual({
      type: 'information.received', recipientSeat: 2, channel: 'setup',
      actualMessage: {
        type: 'identity', role: 'imp', alignment: 'evil'
      }
    });
    expect(receipt).toMatchObject({ audience: { kind: 'seat', seat: 2 } });
    expect(receipt).not.toHaveProperty('actorSeat');
    expect(journalEntriesFor(h.state.journal, { kind: 'player', seat: 2 }).map(entry => entry.event)).toEqual([receipt!.event]);
    expect(journalEntriesFor(h.state.journal, { kind: 'player', seat: 3 })).toEqual([]);
    expect(receipt?.actionId).toBe(h.state.journal.entries.find(e => e.event.type === 'identity.changed')?.actionId);
  });
  it('Baron setup is applied once and passive queries remain quiet', async () => {
    const h = harness('baron');
    const plugin = h.registry.get('baron')!;
    await plugin.hooks.onSetup!(h.owner());
    const count = h.state.journal.entries.length;
    await plugin.hooks.onSetup!(h.owner());
    expect(h.state.journal.entries.length).toBe(count);
    expect(h.state.journal.entries.find(e => e.event.type === 'setup.applied')?.event).toMatchObject({
      abilityKey: 'setup', rule: 'outsiderDelta', countDelta: 2
    });
    expect(journalEntriesFor(h.state.journal, {
      kind: 'player', seat: 1
    })).toEqual([]);
  });
  it('Spy preparation includes true private state but never leaves it in revealed history', async () => {
    const h = harness('spy', [{ confirmed: true }]);
    await h.controller().update(d => {
      d.effects.create({
        target: 2, kind: 'poisoned'
      });
    });
    await spy.hooks.onNight!(h.night());
    const own = journalEntriesFor(h.state.journal, {
      kind: 'player', seat: 1
    });
    expect(own).toEqual([]);
    expect(h.questions[0]).toMatchObject({ form: { type: 'grimoire', players: [expect.anything(), expect.objectContaining({ seat: 2, role: 'controller', poisoned: true }), expect.anything(), expect.anything(), expect.anything()] } });
    expect(JSON.stringify(h.state.journal.entries)).not.toContain('"players"');
    expect(journalEntriesFor(h.state.journal, {
      kind: 'player', seat: 2
    })).toEqual([]);
    revealJournal(h.state.journal);
    expect(journalEntriesFor(h.state.journal, {
      kind: 'player', seat: 2
    })).toHaveLength(h.state.journal.entries.length);
  });
});
describe('setup and failed decisions', () => {
  it('Drunk setup and permanent effect have meaningful actions without repeating setup', async () => {
    const h = harness('drunk');
    await drunk.hooks.onSetup!(h.owner());
    await drunk.hooks.onSetup!(h.owner());
    await drunk.hooks.onFirstNight!(h.night(1));
    expect(h.state.journal.entries.filter(e => e.event.type === 'action.started').map(e => e.event)).toMatchObject([{
        abilityKey: 'setup', role: 'drunk'
      }, {
        abilityKey: 'identityEffect', role: 'drunk'
      }]);
    expect(h.state.journal.entries.filter(e => e.event.type === 'setup.applied')).toHaveLength(1);
  });
  it.each([{
      answers: []
    }, {
      answers: [[1]]
    }])('failed Monk choice records neither a pass nor an invented ineffective outcome (%j)', async ({ answers }) => {
    const h = harness('monk', answers);
    await expect(monk.hooks.onNight!(h.night())).rejects.toThrow();
    expect(h.state.journal.entries.map(e => e.event.type)).toEqual(['action.started']);
  });
});
describe('passive rules record adoption through the real host', () => {
  it.each(['saint', 'mayor'])('%s records the adopted win ruling, with silent no-op checks', async (role) => {
    const h = harness(role);
    const deps = {
      registry: h.registry, buildContext: (player: Player) => h.contexts.buildContext(player)
    };
    await evaluateWinCondition(h.state, deps, {
      trigger: 'death'
    });
    expect(h.state.journal.entries).toEqual([]);
    if (role === 'saint')
      await h.controller().kill({
        seat: 1, alive: true
      }, {
        tags: ['execution']
      });
    else {
      h.players[3]!.alive = false;
      h.players[4]!.alive = false;
    }
    await evaluateWinCondition(h.state, deps, {
      trigger: role === 'saint' ? 'execution' : 'dusk'
    });
    expect(h.state.journal.entries.find(e => e.event.type === 'rule.applied')?.event).toMatchObject({
      abilityKey: 'winClaim', role, rule: role === 'saint' ? 'saint-executed' : 'mayor-three-alive', winner: role === 'saint' ? 'evil' : 'good'
    });
    expect(journalEntriesFor(h.state.journal, {
      kind: 'player', seat: 1
    })).toEqual([]);
  });
  it('Butler settlement preserves a ballot authorized by the room latch without hidden rewriting', async () => {
    const h = harness('butler', [[2]]);
    await butler.hooks.onNight!(h.night());
    const bus = createDayBus(h.state, {
      registry: h.registry, buildContext: p => h.contexts.buildContext(p)
    });
    const draft = {
      nominator: {
        seat: 3, alive: true
      }, nominee: {
        seat: 4, alive: true
      }, ballots: [{
          voter: {
            seat: 1, alive: true
          }, votes: 1
        }]
    };
    await bus.settleVotes(draft);
    expect(draft.ballots[0]!.votes).toBe(1);
    expect(h.state.journal.entries.filter(e => e.event.type === 'rule.applied')).toEqual([]);
    const before = h.state.journal.entries.length;
    await bus.settleVotes({
      ...draft, ballots: [{
          voter: {
            seat: 1, alive: true
          }, votes: 1
        }, {
          voter: {
            seat: 2, alive: true
          }, votes: 0
        }]
    });
    expect(h.state.journal.entries.length).toBe(before);
    expect(journalEntriesFor(h.state.journal, {
      kind: 'player', seat: 1
    }).map(e => e.event.type)).toEqual(['choice.made']);
  });
  it.each(['recluse', 'spy'])('%s records adopted registration only once per cached reading', async (role) => {
    const h = harness(role, [role === 'recluse' ? {
        role: 'imp'
      } : {
        role: 'chef'
      }]);
    const asker = h.controller();
    await asker.registration.identity(h.owner().self, 'role');
    const before = h.state.journal.entries.length;
    await asker.registration.identity(h.owner().self, 'role');
    expect(h.state.journal.entries.length).toBe(before);
    expect(h.state.journal.entries.filter(e => e.event.type === 'registration.resolved').map(e => e.event)).toMatchObject([{
        seat: 1, askerSeat: 5, reading: 'role', after: {
          role: role === 'recluse' ? 'imp' : 'chef'
        }
      }]);
    expect(journalEntriesFor(h.state.journal, {
      kind: 'player', seat: 1
    })).toEqual([]);
  });
  it('Virgin adopted nomination records consumption and execution without a private identity receipt', async () => {
    const h = harness('virgin');
    h.state.phase = 'day';
    const bus = createDayBus(h.state, {
      registry: h.registry, buildContext: p => h.contexts.buildContext(p)
    });
    expect(await bus.emit({
      type: 'nomination', nominator: {
        seat: 2, alive: true
      }, nominee: {
        seat: 1, alive: true
      }
    })).toMatchObject({
      immediateExecution: {
        seat: 2
      }
    });
    expect(h.state.journal.entries.filter(e => e.event.type === 'rule.applied').map(e => e.event)).toMatchObject([{
        abilityKey: 'nomination', rule: 'abilityConsumed'
      }, {
        abilityKey: 'nomination', rule: 'immediateExecution', targetSeat: 2
      }]);
    expect(journalEntriesFor(h.state.journal, {
      kind: 'player', seat: 3
    }).map(e => e.event.type)).toEqual(['nomination.made']);
  });
  it('Slayer public claim leaves ability identity in truth while actual death is journaled', async () => {
    const h = harness('slayer');
    h.state.phase = 'day';
    h.players[1]!.role = 'imp';
    const bus = createDayBus(h.state, {
      registry: h.registry, buildContext: p => h.contexts.buildContext(p)
    });
    await bus.emit({
      type: 'publicClaim', player: {
        seat: 1, alive: true
      }, claim: {
        type: 'slayer' as const, target: 2, intentId: 'shot'
      }
    });
    expect(h.state.journal.entries.find(e => e.event.type === 'action.resolved')?.event).toMatchObject({
      abilityKey: 'shot', role: 'slayer', outcome: 'effective', targetSeat: 2
    });
    const visible = journalEntriesFor(h.state.journal, {
      kind: 'player', seat: 3
    });
    expect(visible.map(e => e.event.type)).toEqual(['public.claim']);
    expect(visible[0]?.event).toMatchObject({type:'public.claim',claim:{type:'slayer',target:2}});
    expect(JSON.stringify(visible)).not.toContain('sourceRole');
    const before = h.state.journal.entries.length;
    await slayer.hooks.onPublicClaim!(h.owner(), {
      player: {
        seat: 1, alive: true
      }, claim: {
        type: 'roleGuess', guesses: [{
            target: {
              seat: 3, alive: true
            }, role: 'imp'
          }]
      }
    });
    expect(h.state.journal.entries.length).toBe(before);
  });
  it('Mayor only records a redirect after a replacement is selected', async () => {
    const h = harness('mayor', [[2]]);
    await h.controller().kill({
      seat: 1, alive: true
    }, {
      tags: ['demon-ability']
    });
    expect(h.players[0]!.alive).toBe(true);
    expect(h.players[1]!.alive).toBe(false);
    expect(h.state.journal.entries.find(e => e.event.type === 'action.resolved')?.event).toMatchObject({
      abilityKey: 'redirect', outcome: 'effective', targetSeat: 2
    });
    expect(journalEntriesFor(h.state.journal, {
      kind: 'player', seat: 1
    })).toEqual([]);
  });
});
