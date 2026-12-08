import { describe, expect, it } from 'vitest';
import type { CharacterPlugin } from '../src/plugin/character-plugin.js';
import type { GameId } from '../src/domain/ids.js';
import { createGameEngine } from '../src/engine/game-engine.js';
import { createDecisionGateway } from '../src/ports/decision-gateway.js';
import { validateGameSetup } from '../src/rules/game-setup.js';
import { randomSetupPresets } from '../src/rules/random-setup.js';
import { validateSetup } from '../src/rules/setup.js';
import { baseWinVerdict, evaluateWinCondition } from '../src/rules/win-condition.js';
import { abilityIdentityFor } from '../src/status/effect-runtime.js';
import { makeRegistry, testPlayer, testState } from './night-test-kit.js';
import { createTestHost } from './production-test-host.js';
import { validateCharacterContract } from '../src/plugin/contract.js';

const random = { next: () => 0, int: (min: number) => min, pick: <T>(items: readonly T[]) => items[0]!, shuffle: <T>(items: readonly T[]) => items };
const ordinary: CharacterPlugin[] = [
  ...['good-a', 'good-b', 'good-c', 'good-d'].map(id => ({id,team:'townsfolk' as const,hooks:{}})),
  {id:'minion-a',team:'minion',hooks:{}}, {id:'minion-b',team:'minion',hooks:{}},
];
const roles = ['good-a','good-b','good-c','minion-a','minion-b'];
const seats = roles.map((role,index) => ({seat:index+1,role}));
const virtual: CharacterPlugin = {id:'token-demon',team:'demon',setup:{virtual:true,noStartingDemon:true,minionDelta:1},hooks:{}};
const script = {roles:[...roles,virtual.id],minPlayers:5,maxPlayers:5};

describe('special demon forms through production setup and contexts', () => {
  it('accepts a seated no-demon promise and fills the released demon slot with good', () => {
    const promise: CharacterPlugin = {id:'promise',team:'minion',setup:{noStartingDemon:true},hooks:{}};
    const registry=makeRegistry([...ordinary,promise]);
    const players=[...['good-a','good-b','good-c','good-d'].map((role,index)=>({seat:index+1,role,alignment:'good' as const})),{seat:5,role:'promise',alignment:'evil' as const}];
    expect(validateGameSetup({players,scriptRoles:players.map(player=>player.role)},registry).ok).toBe(true);
  });

  it('draws a legal virtual-ability bag without assigning its role to a player', () => {
    const registry=makeRegistry([...ordinary,virtual]);
    const drawn=randomSetupPresets(script,5,registry,random);
    expect(drawn).not.toBeNull();
    expect(drawn!.some(player=>player.role===virtual.id)).toBe(false);
    expect(validateSetup({script,seats:drawn!},{registry}).ok).toBe(true);
  });

  it('initializes a virtual seat-zero ability before first night and preserves the holder ability', async () => {
    const visits: number[]=[];
    let recognized: unknown='never';
    const base=makeRegistry([...ordinary.map(plugin=>plugin.id==='minion-a'?{...plugin,firstNightOrder:10,hooks:{onFirstNight:async()=>{visits.push(4);}}}:plugin),
      {...virtual,recognition:{project:()=>undefined},firstNightOrder:5,hooks:{onSetup:async ctx=>{ctx.setDemonHolder(4);},onFirstNight:async ctx=>{visits.push(ctx.self.seat);}}}]);
    const registry={...base,systemAbilities:[{id:'recognition-test',plan:()=>[{actorSeat:4,key:'recognition',order:1,run:async (ctx: import('../src/system/system-ability.js').SystemContext)=>{
      recognized=ctx.recognition({audience:'minions',recipientSeats:[4,5],demons:[],minions:[4,5],nightNumber:1});
    }}]}]};
    const engine=createGameEngine({registry,gateway:createDecisionGateway(),random});
    await engine.start({gameId:'forms' as GameId,script,seats,options:{spectatorVisibility:'public'}});
    expect(visits).toEqual([0,4]);
    expect(recognized).toBeUndefined();
    expect(engine.state.demonHolderSeat).toBe(4);
    expect(engine.state.players[3]).toMatchObject({role:'minion-a',alignment:'evil'});
    expect(engine.state.grantedAbilities).toMatchObject([{seat:0,role:'token-demon',impairmentMode:'none'}]);
  });

  it('reads a token holder as demon in direct and planned registration without replacing its identity', async () => {
    const registry=makeRegistry(ordinary);
    const state=testState('night',0,roles.map((role,index)=>testPlayer(index+1,{role})));
    state.demonHolderSeat=4;
    const host=createTestHost(state,registry);
    const ctx=host.factory.buildContext(state.players[0]!);
    expect(await ctx.registration.identity({seat:4,alive:true},'team')).toMatchObject({role:'minion-a',team:'demon',alignment:'good'});
    const plan=await ctx.registration.prepare([{player:{seat:4,alive:true},reading:'role'}]);
    expect(plan.queries[0]!.candidates).toEqual([{seat:4,role:'minion-a',team:'demon',alignment:'good'}]);
    expect(ctx.demons().map(player=>player.seat)).toEqual([4]);
  });

  it('counts the union of actual demons and token holder for demon extinction', () => {
    const registry=makeRegistry([...ordinary,{id:'real-demon',team:'demon',hooks:{}}]);
    const state=testState('day',1,[...roles.map((role,index)=>testPlayer(index+1,{role})),testPlayer(6,{role:'real-demon',alive:false})]);
    state.demonHolderSeat=4;
    expect(baseWinVerdict(state,registry)).toBeNull();
    state.players[3]!.alive=false;
    expect(baseWinVerdict(state,registry)).toEqual({winner:'good',reason:'all-demons-dead'});
  });

  it('requires explicit composite-category declarations for role plans and leaves actual team unchanged', async () => {
    const composite: CharacterPlugin={id:'composite',team:'demon',registrationTeams:['minion'],hooks:{
      onIdentityRegistration:(_ctx,event)=>({...event.truth,team:'minion'}),
      onIdentityRegistrationOptions:(_ctx,event)=>[event.truth,{...event.truth,team:'minion'}],
    }};
    const registry=makeRegistry([...ordinary,composite]);
    const state=testState('night',0,[testPlayer(1,{role:'composite'})]);
    const host=createTestHost(state,registry);
    const plan=await host.factory.buildContext(state.players[0]!).registration.prepare([{player:{seat:1,alive:true},reading:'role'}]);
    expect(plan.queries[0]!.candidates.map(identity=>identity.team)).toEqual(['demon','minion']);
    expect(registry.get('composite')!.team).toBe('demon');
    registry.register({...composite,registrationTeams:undefined});
    await expect(host.factory.buildContext(state.players[0]!).registration.prepare([{player:{seat:1,alive:true},reading:'role'}])).rejects.toThrow('invalid pure registration candidate');
  });

  it('rejects malformed composite-category contracts', () => {
    expect(validateCharacterContract({...virtual,registrationTeams:['unknown']}).ok).toBe(false);
  });

  it('asks explicitly declared inactive win constraints without restoring their claims', async () => {
    const promise: CharacterPlugin={id:'promise',team:'minion',winConditionWhileInactive:true,setup:{noStartingDemon:true},hooks:{
      winClaim:()=>({winner:'evil',reason:'must-stay-silenced'}),
      winCondition:()=>({winner:'good',reason:'promise-lost'}),
    }};
    const registry=makeRegistry([...ordinary,promise]);
    const state=testState('night',0,[testPlayer(1,{role:'promise'}),testPlayer(2,{role:'minion-a'}),testPlayer(3,{role:'good-a'})]);
    const source=abilityIdentityFor(state.players[1]!);
    state.silencedAbilities=[{sourceSeat:2,sourceInstance:source.instanceId,targetSeat:1}];
    const host=createTestHost(state,registry);
    expect(await evaluateWinCondition(state,{registry,...host.factory},{trigger:'death',base:baseWinVerdict(state,registry)})).toEqual({deferred:false,verdict:{winner:'good',reason:'promise-lost'}});
    expect(state.journal.entries.some(entry=>entry.event.type==='rule.applied' && entry.event.abilityKey==='winClaim')).toBe(false);
  });

  it.each([0,3])('preserves inactive actual granted win constraints at carrier %s', async seat => {
    const registry=makeRegistry([...ordinary,{id:'promise',team:'minion',winConditionWhileInactive:true,hooks:{
      winCondition:()=>({winner:'good',reason:'granted-promise-lost'}),
      winClaim:()=>({winner:'evil',reason:'inactive-claim'}),
    }}]);
    const state=testState('night',0,[testPlayer(1,{role:'good-a'}),testPlayer(2,{role:'minion-a'}),testPlayer(3,{role:'good-b'})]);
    const host=createTestHost(state,registry);
    await host.factory.buildContext(state.players[1]!).grantAbility!({seat,role:'promise',granter:null});
    const source=abilityIdentityFor(state.players[1]!);
    state.silencedAbilities=[{sourceSeat:2,sourceInstance:source.instanceId,targetSeat:seat}];
    expect(await evaluateWinCondition(state,{registry,...host.factory},{trigger:'death'})).toEqual({deferred:false,verdict:{winner:'good',reason:'granted-promise-lost'}});
    expect(state.journal.entries.some(entry=>entry.event.type==='rule.applied' && entry.event.abilityKey==='winClaim')).toBe(false);
  });

  it('requires a strict repeated-role majority and good remaining categories', () => {
    const majority: CharacterPlugin={id:'majority',team:'demon',setup:{rules:['majority-self']},hooks:{}};
    const registry=makeRegistry([...ordinary,majority]);
    const validate=(selected:string[])=>validateGameSetup({scriptRoles:[...roles,'majority'],players:selected.map((role,index)=>({seat:index+1,role,alignment:registry.get(role)!.team==='demon'||registry.get(role)!.team==='minion'?'evil':'good'}))},registry);
    expect(validate(['majority','majority','majority','good-a','good-b','good-c']).ok).toBe(false);
    expect(validate(['majority','majority','majority','majority','minion-a','good-a']).ok).toBe(false);
    expect(validate(['majority','majority','majority','majority','good-a','good-b']).ok).toBe(true);
    const drawn=randomSetupPresets({roles:['majority','good-a','good-b'],minPlayers:5,maxPlayers:5},5,registry,random);
    expect(drawn).not.toBeNull();
    expect(drawn!.filter(player=>player.role==='majority').length).toBeGreaterThan(2);
  });

  it('rejects ambiguous virtual plans and never activates a virtual ability alongside an actual demon', async () => {
    const other={...virtual,id:'other-token'};
    const registry=makeRegistry([...ordinary,virtual,other,{id:'real-demon',team:'demon' as const,hooks:{}}]);
    expect(validateSetup({script:{...script,roles:[...script.roles,other.id]},seats},{registry}).ok).toBe(false);
    const engine=createGameEngine({registry,gateway:createDecisionGateway(),random});
    await engine.start({gameId:'forms' as GameId,script:{...script,roles:[...script.roles,'real-demon']},seats:[...seats.slice(0,4),{seat:5,role:'real-demon'}],options:{spectatorVisibility:'public'}});
    expect(engine.state.grantedAbilities ?? []).toEqual([]);
  });
});
