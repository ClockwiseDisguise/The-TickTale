import { expect, it } from 'vitest';
import { createInteractionRegistry } from '../src/index.js';
import type { CharacterPlugin, AbilityTriggeredEvent, PluginContext } from '../src/index.js';
import { makeRegistry, testPlayer, testState } from './night-test-kit.js';
import { createTestHost } from './production-test-host.js';

it('dispatches through actual primary, provided and selected granted bindings without a death', async () => {
  const calls: unknown[] = [];
  async function receive(ctx: PluginContext, event: AbilityTriggeredEvent) {
    calls.push([ctx.self.seat,ctx.ability.role,ctx.ability.rootInstanceId,event.role,event.source.seat]);
    ctx.awakenSelf();
    await ctx.interactions.emit({type:'reconcile'});
  }
  const base: CharacterPlugin = {id:'signal',team:'townsfolk',hooks:{onAbilityTriggered:receive}};
  const wrapper: CharacterPlugin = {id:'relay',team:'townsfolk',providedAbilities:()=>['signal'],hooks:{
    onAbilityTriggered: (ctx,event) => receive(ctx,event),
  }};
  const interactions = createInteractionRegistry([{id:'signal-relay',participants:['signal','relay'],revision:'one',
    source:{url:'https://example.org',checkedAt:'2026-12-08'},publicText:'Signal',support:'automatic',
    hooks:{onEvent:async (ctx,event) => {if (event.type==='reconcile') await ctx.announce('Signal', {key:'relay',seat:ctx.self.seat,value:[true]});},
      informationPrerequisite: (_ctx,kind) => kind==='ready' ? false : undefined},
  }],'one');
  const registry = {...makeRegistry([base,wrapper]),interactions};
  const state = testState('night',2,[testPlayer(1,{role:'signal'}),testPlayer(2,{role:'relay'})]);
  const {factory} = createTestHost(state,registry);
  const source = factory.buildContext(state.players[0]!);
  const relay = factory.buildContext(state.players[1]!);
  const first = await source.grantAbility!({seat:2,role:'signal',granter:null});
  const second = await source.grantAbility!({seat:2,role:'signal',granter:null});
  await source.grantAbility!({seat:2,role:'signal',mode:'simulated',granter:null});
  expect(first.sourceRole).toBe('signal');
  const event = {kind:'ready',source:source.self};
  await source.triggerAbility(source.self,'signal',event);
  await source.triggerAbility(relay.self,'signal',event,first.id);
  await source.simulate('signal',['demo']).triggerAbility(relay.self,'signal',event);
  await source.triggerAbility(relay.self,'signal',event);
  expect(calls).toEqual([[1,'signal',source.ability.rootInstanceId,'signal',1],
    [2,'signal',first.id,'signal',1],[2,'relay',relay.ability.rootInstanceId,'signal',1],
    [2,'signal',first.id,'signal',1],[2,'signal',second.id,'signal',1]]);
  expect(state.players.every(p => p.alive)).toBe(true);
  expect(state.nightAwakened).toEqual([1,2]);
  expect(state.journal.entries.filter(e=>e.event.type==='ability.announced').at(-1)?.event)
    .toMatchObject({fact:{key:'relay',seat:2,value:[true]}});
  expect(relay.interactions.informationPrerequisite('ready')).toBe(false);
  expect(relay.interactions.informationPrerequisite('other')).toBeUndefined();
  await source.update(draft => {draft.effects.create({target:2,kind:'drunk'});});
  const effects = source.effectsFor(relay.self);
  expect(effects.map(e=>e.kind)).toEqual(['drunk']);
  expect(Object.isFrozen(effects)).toBe(true);
  expect(Object.isFrozen(effects[0])).toBe(true);
});

it('preserves setup waits across a triggered grant and its interaction listener', async () => {
  const received: boolean[] = [];
  const interactions = createInteractionRegistry([{
    id:'starter-peer', participants:['starter','peer'], revision:'1', source:{url:'https://example.org',checkedAt:'2026-12-08'},
    publicText:'Read the peer', support:'automatic', hooks:{onEvent: async (ctx,event) => {
      if (event.type === 'reconcile') received.push((await ctx.changeRoles([{seat:2,nextRole:'peer'}])).has(2));
    }},
  }], 'test');
  const registry = {...makeRegistry([
    {id:'starter',team:'townsfolk',hooks:{onSetup:async ctx => {
      const grant = await ctx.grantAbility!({seat:3,role:'reader'});
      await ctx.triggerAbility(ctx.players[2]!,'reader',{kind:'query',source:ctx.self},grant.id);
    }}},
    {id:'reader',team:'townsfolk',hooks:{onAbilityTriggered:ctx => ctx.interactions.emit({type:'reconcile'})}},
    {id:'peer',team:'townsfolk',hooks:{onSetup:()=>({role:'known-peer',alignment:'good'})}},
  ]), interactions};
  const state = testState('day',1,[testPlayer(1),testPlayer(2),testPlayer(3)]);
  const {factory} = createTestHost(state,registry);
  const result = await factory.buildContext(state.players[0]!).changeRoles([{seat:1,nextRole:'starter'},{seat:2,nextRole:'peer'}]);
  expect(received).toEqual([false]);
  expect(result.get(2)?.role).toBe('known-peer');
},1000);
