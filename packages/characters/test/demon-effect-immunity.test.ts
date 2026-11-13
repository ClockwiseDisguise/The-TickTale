import { butler, imp } from '../src/index.js';
import { describe, expect, it } from 'vitest';
import {
  createContextFactory, createDeathResolver, createDecisionGateway, statusOf, type DecisionGateway,
  type ContextFactory, type EffectId, type GameState, type Player, type PluginState,
} from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { createCharacterRegistry } from '../src/registry.js';
import { pukka } from '../src/demons/pukka.js';
import { monk } from '../src/townsfolk/monk.js';
import { soldier } from '../src/townsfolk/soldier.js';
import { poisoner } from '../src/minions/poisoner.js';

function harness(answers: readonly number[], gateway?: DecisionGateway) {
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
    journal: { entries: [], revealed: false },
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
    gateway: gateway ?? createStubDecisionGateway(answers.map(seat => [seat]), { autoConfirm: true }),
    random: { next: () => 0, int: min => min, pick: items => items[0]!, shuffle: items => items },
  });
  const ctx = (seat: number) => contexts.buildContext(players[seat - 1]!);
  const nightCtx = (seat = 1, nightNumber = 2) => contexts.buildNightContext({
    owner: players[seat - 1]!, role: players[seat - 1]!.role, nightNumber,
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
  return { state, players, ctx, nightCtx, act, afflict, end, poisoned, registry };
}

describe('harmful demon effect protection through real contexts', () => {
  it('healthy Soldier rejects Pukka poison without scheduling a future death', async () => {
    const h = harness([2]);
    await h.act(1);
    expect(h.poisoned(2)).toBe(false);
    expect(h.players[1]!.status.effects[0]?.state).toBe('ended');
    expect(h.ctx(1).state.pukka).toEqual({ poisonings: [] });
    expect(h.state.journal.entries.find(entry=>entry.event.type==='action.resolved' && entry.event.abilityKey==='poison')?.event).toMatchObject({outcome:'noChange',targetSeat:2});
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

it('preview uses trusted demon provenance and reassesses protection without applying effects', async () => {
 const h = harness([]); const target = {seat:2,alive:true};
 expect(h.ctx(1).preview.effect(target, 'poisoned')).toEqual({protected:true});
 expect(h.ctx(5).preview.effect(target, 'poisoned')).toEqual({protected:false});
 expect(h.players[1]!.status.effects).toEqual([]);
 await h.ctx(1).update(draft=>{draft.effects.create({target,kind:'poisoned'});});
 expect(h.poisoned(2)).toBe(false);
 expect(h.players[1]!.status.effects[0]).toMatchObject({state:'ended',tags:['demon-ability'],source:{role:'pukka',seat:1}});
 await h.afflict(2);
 expect(h.ctx(1).preview.effect(target, 'poisoned')).toEqual({protected:false});
 await h.ctx(1).update(draft=>{draft.effects.create({target,kind:'poisoned'});});
 expect(h.poisoned(2)).toBe(true);
});
it('death preview reports passive protection, honors pierce and leaves resolution untouched', async () => {
 const h=harness([]); const target={seat:2,alive:true};
 const ctx=h.nightCtx();
 expect(await ctx.preview.death(target,{tags:['demon-ability']})).toEqual({protected:true});
 expect(await ctx.preview.death(target,{tags:['demon-ability','pierce']})).toEqual({protected:false});
 expect(h.players[1]!.alive).toBe(true);
 await ctx.kill(target,{tags:['demon-ability']});expect(h.players[1]!.alive).toBe(true);
});

it.each([1,3,5])('seat %s choice does not apply an effect until the storyteller confirms', async seat => {
 const gateway=createDecisionGateway();const h=harness([],gateway);const running=h.act(seat);
 gateway.answer(gateway.pending()[0]!.id,[4]);
 await expect.poll(()=>gateway.pending()[0]?.kind).toBe('storyteller');
 expect(h.poisoned(4)).toBe(false);expect(h.ctx(3).state.monk).toBeUndefined();
 expect(gateway.pending()[0]!.question).toMatchObject({form:{type:'confirmation'},reference:{targets:[4],impaired:false}});
 gateway.answer(gateway.pending()[0]!.id,{confirmed:true});await running;
 if(seat===3)expect(h.ctx(3).state.monk).toMatchObject({target:{seat:4}});else expect(h.poisoned(4)).toBe(true);
});
it('Pukka confirmation previews protection then revalidates it at execution', async()=>{
 const gateway=createDecisionGateway();const h=harness([],gateway);const running=h.act(1);
 gateway.answer(gateway.pending()[0]!.id,[2]);await expect.poll(()=>gateway.pending()[0]?.kind).toBe('storyteller');
 expect(gateway.pending()[0]!.question).toMatchObject({reference:{protected:true}});
 await h.afflict(2);gateway.answer(gateway.pending()[0]!.id,{confirmed:true});await running;
 expect(h.poisoned(2)).toBe(true);
});

it('Pukka old-target settlement waits with poison intact, then kills and ends only that poison',async()=>{
 const gateway=createDecisionGateway();const h=harness([],gateway);
 const first=h.act(1,2);gateway.answer(gateway.pending()[0]!.id,[4]);await expect.poll(()=>gateway.pending()[0]?.kind).toBe('storyteller');gateway.answer(gateway.pending()[0]!.id,{confirmed:true});await first;
 const next=h.act(1,3);gateway.answer(gateway.pending()[0]!.id,[5]);await expect.poll(()=>gateway.pending()[0]?.kind).toBe('storyteller');gateway.answer(gateway.pending()[0]!.id,{confirmed:true});await next;
 const settlement=pukka.hooks.onNightResolve!(h.nightCtx(1,3),{nightNumber:3,wake:'completed'});
 await expect.poll(()=>gateway.pending()[0]?.kind).toBe('storyteller');
 expect(gateway.pending()[0]!.question).toMatchObject({form:{type:'confirmation'},reference:{action:'settle-poison',targets:[4]}});
 expect(h.poisoned(4)).toBe(true);expect(h.players[3]!.alive).toBe(true);
 gateway.answer(gateway.pending()[0]!.id,{confirmed:true});await settlement;
 expect(h.players[3]!.alive).toBe(false);expect(h.poisoned(4)).toBe(false);expect(h.poisoned(5)).toBe(true);
});
it('death preview awaits async immunity and never invokes redirect hooks',async()=>{
 const h=harness([]);let redirects=0;
 h.registry.register({id:'ward',team:'townsfolk',hooks:{passive:{deathImmunity:async(_ctx,intent,phase)=>intent.sourceSeat===1 && intent.tags.includes('demon-ability') && phase==='night'},onWillDeath:async()=>{redirects++;return false;}}});
 expect(await h.ctx(1).preview.death({seat:4,alive:true},{tags:['demon-ability']})).toEqual({protected:true});
 expect(redirects).toBe(0);expect(h.players[3]!.alive).toBe(true);
});

it('protection preview re-reads stale target references and rejects nonexistent seats',async()=>{
 const h=harness([]);h.players[3]!.alive=false;
 h.registry.register({id:'controller',team:'townsfolk',hooks:{passive:{effectImmunity:(_ctx,intent)=>!intent.target.alive}}});
 expect(h.ctx(1).preview.effect({seat:4,alive:true},'poisoned')).toEqual({protected:true});
 expect(()=>h.ctx(1).preview.effect({seat:99,alive:true},'poisoned')).toThrow();
 await expect(h.ctx(1).preview.death({seat:99,alive:true})).rejects.toThrow();
});

it.each([butler,imp])('$id requires a storyteller acknowledgment after the player choice',async plugin=>{
 const gateway=createDecisionGateway();const h=harness([],gateway);h.registry.register(plugin);h.players[5]!.role=plugin.id;
 const running=h.act(6);gateway.answer(gateway.pending()[0]!.id,[4]);await expect.poll(()=>gateway.pending()[0]?.kind).toBe('storyteller');
 expect(h.players[3]!.alive).toBe(true);expect(h.ctx(6).state.butler).toBeUndefined();
 gateway.answer(gateway.pending()[0]!.id,{confirmed:true});await running;
 if(plugin.id==='butler')expect(h.ctx(6).state.butler).toMatchObject({master:{seat:4}});else expect(h.players[3]!.alive).toBe(false);
});
it('source impairment arriving during a confirmation prevents the effect at execution',async()=>{
 const gateway=createDecisionGateway();const h=harness([],gateway);const running=h.act(1);
 gateway.answer(gateway.pending()[0]!.id,[4]);await expect.poll(()=>gateway.pending()[0]?.kind).toBe('storyteller');
 await h.afflict(1);gateway.answer(gateway.pending()[0]!.id,{confirmed:true});await running;
 expect(h.poisoned(4)).toBe(false);expect(h.ctx(1).state.pukka).toBeUndefined();
});
