import {expect,it} from 'vitest';
import {createEffectRuntime,abilityIdentityFor} from '../src/status/effect-runtime.js';
import {testPlayer,testState,nightHarness} from './night-test-kit.js';
import {makeDayKit} from './day-test-kit.js';
import {createStubDecisionGateway} from '../src/testing/stub-decision-gateway.js';
import {runNight} from '../src/night/night-pipeline.js';
import type {PluginContext} from '../src/plugin/plugin-context.js';
import type {CharacterPlugin} from '../src/plugin/character-plugin.js';
it('rejects an invalid second effect before committing any journal, memory, effects or revision',async()=>{
 const game=testState('night',0,[testPlayer(1),testPlayer(2)]);
 const memory={ready:false};let notifications=0;
 const runtime=createEffectRuntime(game,async()=>{notifications++;});
 const source=abilityIdentityFor(game.players[0]!);
 await expect(runtime.update(source,memory,d=>{
   d.state.ready=true;
   d.effects.create({target:2,kind:'poisoned',key:'valid'});
   d.effects.create({target:1,kind:'drunk',key:'x'.repeat(4097)});
 })).rejects.toThrow();
 expect(memory).toEqual({ready:false});
 expect(game.players.map(p=>p.status.effects)).toEqual([[],[]]);
 expect(runtime.revision).toBe(0);expect(notifications).toBe(0);expect(game.journal.entries).toEqual([]);
 let nextId='';await runtime.update(source,memory,d=>{nextId=d.effects.create({target:2,kind:'poisoned'});});
 expect(nextId).toBe('effect:1');
});
it('retains committed state and all facts when a valid notification drain rejects',async()=>{
 const game=testState('night',0,[testPlayer(1),testPlayer(2)]);
 const memory={ready:false};
 const runtime=createEffectRuntime(game,async()=>{throw new Error('observer rejected');});
 await expect(runtime.update(abilityIdentityFor(game.players[0]!),memory,d=>{
  d.state.ready=true;d.effects.create({target:2,kind:'poisoned'});
 })).rejects.toThrow('observer rejected');
 expect(memory.ready).toBe(true);expect(runtime.revision).toBe(1);
 expect(game.players[1]!.status.effects).toHaveLength(1);
 expect(game.journal.entries.map(e=>e.event.type)).toEqual(['effect.changed','status.changed']);
});
const operation=async(ctx:PluginContext)=>ctx.action.run('test.action',async()=>{
 const target=await ctx.choose.player({prompt:'choose',candidates:[{seat:2,alive:true}]});
 await ctx.informPlayer(target,{type:'noMinions'});ctx.action.resolve({outcome:'effective'});
});
const plugin:CharacterPlugin={id:'actor',team:'townsfolk',firstNightOrder:1,hooks:{onFirstNight:operation,onPublicClaim:operation}};
for(const phase of ['day','night'] as const) it(`uses real scoped journal behavior in the shared ${phase} helper`,async()=>{
 const state=testState(phase,0,[testPlayer(1,{role:'actor'}),testPlayer(2)]);
 const gateway=createStubDecisionGateway([[2]]);
 if(phase==='day') {
  const kit=makeDayKit(state,[plugin],gateway);
  await kit.bus.emit({type:'publicClaim',player:{seat:1,alive:true},claim:{type:'statement',text:'test'}});
 } else {
  const kit=nightHarness(state,[plugin],gateway);
  await runNight(state,{registry:kit.registry,buildContext:kit.buildContext});
 }
 const facts=state.journal.entries.filter(e=>e.category==='ability');
 expect(facts.map(e=>e.event.type)).toEqual(['action.started','choice.made','information.received','action.resolved']);
 expect(facts[0]!.actionId).toBeTruthy();expect(new Set(facts.map(e=>e.actionId)).size).toBe(1);
 expect(facts[2]).toMatchObject({audience:{kind:'seat',seat:2},event:{recipientSeat:2,actualMessage:{type:'noMinions'}}});
});
