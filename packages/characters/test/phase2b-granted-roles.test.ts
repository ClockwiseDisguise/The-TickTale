import { describe, expect, it } from 'vitest';
import type { CharacterPlugin } from '@ticktale/core';
import { cannibal } from '../src/townsfolk/cannibal.js';
import { alchemist } from '../src/townsfolk/alchemist.js';
import { poisoner } from '../src/minions/poisoner.js';
import { princess } from '../src/townsfolk/princess.js';
import { spy } from '../src/minions/spy.js';
import { recluse } from '../src/outsiders/recluse.js';
import { grantedRolesFixture as fixture, idle, st } from './granted-roles-fixture.js';

describe('Cannibal execution-causality inheritance', () => {
  it('can eat the good Townsfolk identity registered by a dead Spy', async () => {
    const registrationOnly: CharacterPlugin = { id:'spy',team:'minion',hooks:{onIdentityRegistration:spy.hooks.onIdentityRegistration!} };
    const h = await fixture(cannibal,{ extras:[registrationOnly,idle('food')],seats:['cannibal','driver','villager','spy','demon'],
      decide:q=>q.type==='registerPlayer' ? q.allowed.find((r:any)=>r.role==='food'||r.alignment==='good') : undefined });
    await h.control().kill({seat:4,alive:true});
    await cannibal.hooks.onExecution!(h.owner(),{player:{seat:4,alive:false},died:true,deceasedIdentity:{role:'spy',team:'minion',alignment:'evil'}});
    expect(h.engine.state.grantedAbilities).toContainEqual(expect.objectContaining({role:'food',mode:'actual'}));
    expect(h.owner().self.status.poisoned).toBe(false);
  });

  it('is poisoned when a dead Recluse registers as evil, and simulates the chosen bluff', async () => {
    const h = await fixture(cannibal,{extras:[recluse,idle('food')],seats:['cannibal','driver','recluse','villager','minion','demon'],decide:q=>{
      if(q.type==='registerPlayer')return q.allowed.find((r:any)=>r.role==='minion'||r.alignment==='evil');
      if(q.type==='chooseRole')return q.candidates.find((r:any)=>r.id==='food');
    }});
    await h.control().kill({seat:3,alive:true});
    await cannibal.hooks.onExecution!(h.owner(),{player:{seat:3,alive:false},died:true,deceasedIdentity:{role:'recluse',team:'outsider',alignment:'good'}});
    expect(h.owner().self.status.poisoned).toBe(true);
    expect(h.engine.state.grantedAbilities).toContainEqual(expect.objectContaining({role:'food',mode:'simulated'}));
  });

  it('uses the causal snapshot when death reactions already changed the executee role', async () => {
    let reads=0;
    const before:CharacterPlugin={id:'before',team:'townsfolk',hooks:{onDeath:async ctx=>{await ctx.changeRole(ctx.self,'after');}}};
    const after:CharacterPlugin={id:'after',team:'townsfolk',hooks:{onIdentityRegistration:(_ctx,event)=>{reads++;return event.truth;}}};
    const h=await fixture(cannibal,{extras:[before,after],seats:['cannibal','driver','before','minion','demon']});
    await h.control().kill({seat:3,alive:true});
    await cannibal.hooks.onExecution!(h.owner(),{player:{seat:3,alive:false},died:true,deceasedIdentity:{role:'before',team:'townsfolk',alignment:'good'}});
    expect(reads).toBe(0);
    expect(h.engine.state.grantedAbilities).toContainEqual(expect.objectContaining({role:'before',mode:'actual'}));
  });
  it('ignores an executee who did not die, grants the original role after death, and keeps its own identity hidden', async () => {
    const h = await fixture(cannibal, { extras: [idle('food')] });
    // A real death listener changes the food's role before settled execution listeners run.
    const ctx = h.owner();
    await cannibal.hooks.onExecution!(ctx, { player: { seat: 3, alive: true }, died: false });
    expect(h.engine.state.grantedAbilities ?? []).toEqual([]);
    await cannibal.hooks.onExecution!(ctx, { player: { seat: 3, alive: false }, died: true, deceasedIdentity: { role: 'food', team: 'townsfolk', alignment: 'good' } });
    expect(h.engine.state.grantedAbilities).toContainEqual(expect.objectContaining({ seat: 1, role: 'food', hiddenFromOwner: true }));
    expect(h.engine.state.players[0]?.role).toBe('cannibal');
    expect(h.messages(1).filter(m => m.type === 'roleInPlay')).toEqual([]);
  });

  it('poisons on evil food, simulates a bluff, and ends only its own poison for the next good death', async () => {
    const h = await fixture(cannibal, { extras: [idle('food'), idle('bluff')], decide: q => q.type === 'chooseRole' ? q.candidates.find((r: any) => r.id === 'bluff') : undefined });
    const ctx = h.owner();
    await cannibal.hooks.onExecution!(ctx, { player: { seat: 4, alive: false }, died: true, deceasedIdentity: { role: 'minion', team: 'minion', alignment: 'evil' } });
    expect(h.engine.state.grantedAbilities).toContainEqual(expect.objectContaining({ seat: 1, role: 'bluff', mode: 'simulated', hiddenFromOwner: true }));
    expect(ctx.self.status.poisoned).toBe(true);
    await ctx.update(d => { d.effects.create({ target: 1, kind: 'poisoned', key: 'external' }); });
    await cannibal.hooks.onExecution!(ctx, { player: { seat: 3, alive: false }, died: true, deceasedIdentity: { role: 'food', team: 'townsfolk', alignment: 'good' } });
    expect(h.engine.state.grantedAbilities).toEqual([expect.objectContaining({ role: 'food', mode: 'actual' })]);
    expect(ctx.self.status.poisoned).toBe(true);
    expect(h.engine.state.players[0]!.status.effects.find(e => e.source.key === 'cannibal-poison')?.state).toBe('ended');
  });

  it('cleans the previous ability side effects and gives the replacement fresh once-per-game state', async () => {
    const seen: number[] = [];
    const food: CharacterPlugin = { id: 'food', team: 'townsfolk', firstNightOrder: 40, hooks: {
      onFirstNight: async ctx => { await ctx.update(d => { d.state.used = (d.state.used as number ?? 0) + 1; }); seen.push(ctx.state.used as number); },
    } };
    const h = await fixture(cannibal, { extras: [food] });
    const ctx = h.owner();
    const event = { player: { seat: 3, alive: false }, died: true, deceasedIdentity: { role: 'food', team: 'townsfolk' as const, alignment: 'good' as const } };
    await cannibal.hooks.onExecution!(ctx, event); await h.next();
    await cannibal.hooks.onExecution!(ctx, event); await h.next();
    expect(seen).toEqual([1, 1]);
  });

  it('preserves Princess nomination and execution facts when the Cannibal killed the Princess', async () => {
    const h = await fixture(cannibal, { extras: [princess], seats: ['cannibal', 'driver', 'princess', 'minion', 'demon'] });
    const ctx = h.owner();
    await h.engine.dispatch({ type: 'enterDay', actor: st });
    await cannibal.hooks.onExecution!(ctx, { player: { seat: 3, alive: false }, nominator: { seat: 1, alive: true }, died: true, deceasedIdentity: { role: 'princess', team: 'townsfolk', alignment: 'good' } });
    const grant = h.engine.state.grantedAbilities?.find(g => g.role === 'princess');
    expect(grant).toBeDefined();
    // The seeded ability preserves the nominator's execution, rather than starting an empty first day.
    expect(ctx.state.cannibalAbility).toMatchObject({ princess: { executed: true } });
  });
});

describe('Alchemist real Minion ability', () => {
  it('can duplicate an in-play Minion without changing identity or joining evil recognition', async () => {
    const h = await fixture(alchemist, { extras: [poisoner], seats: ['alchemist', 'driver', 'villager', 'poisoner', 'demon'],
      decide: q => q.type === 'chooseRole' ? q.candidates.find((r: any) => r.id === 'poisoner') : q.type === 'choosePlayer' ? [{ seat: 3, alive: true }] : undefined });
    expect(h.engine.state.grantedAbilities).toContainEqual(expect.objectContaining({ seat: 1, role: 'poisoner', allowStorytellerOverrideChoice: true }));
    expect(h.engine.state.players[0]).toMatchObject({ role: 'alchemist', alignment: 'good' });
    expect(h.messages(1)).toContainEqual({ type: 'roleInPlay', role: 'poisoner' });
    expect(h.engine.state.journal.entries.find(entry => entry.event.type === 'information.received'
      && entry.event.actualMessage.type === 'roleInPlay' && entry.event.displayRole === 'alchemist')?.actorSeat).toBe(1);
    expect(h.messages(1).some(m => m.type === 'teamRecognition')).toBe(false);
  });

  it('loses the borrowed ability and clears its poison on Alchemist role loss', async () => {
    const h = await fixture(alchemist, { extras: [poisoner], decide: q => q.type === 'chooseRole' ? q.candidates.find((r: any) => r.id === 'poisoner') : q.type === 'choosePlayer' ? [{ seat: 3, alive: true }] : undefined });
    await h.control().changeRole({ seat: 1, alive: true }, 'villager');
    expect(h.engine.state.grantedAbilities ?? []).toEqual([]);
    expect(h.engine.state.players[2]!.status.effects.filter(e => e.state === 'active')).toEqual([]);
  });

  it('Alchemist-Mastermind has no Mastermind ability and requires Mastermind to be absent', async () => {
    const h = await fixture(alchemist, { extras: [idle('mastermind', 'minion')], decide: q => q.type === 'chooseRole' ? q.candidates.find((r: any) => r.id === 'mastermind') : undefined });
    expect(h.engine.state.grantedAbilities ?? []).toEqual([]);
    expect(h.messages(1)).toContainEqual({ type: 'roleInPlay', role: 'mastermind' });
  });
});
