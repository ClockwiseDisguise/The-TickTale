import { expect, it } from 'vitest';
import { createTestHost } from './production-test-host.js';
import { makeRegistry,testPlayer,testState } from './night-test-kit.js';
import { createStubDecisionGateway } from '../src/testing/stub-decision-gateway.js';

it('reveals a third-party ability source only when the plugin explicitly declares it',async()=>{
  const registry=makeRegistry([{id:'provider',team:'townsfolk',hooks:{}},{id:'recipient',team:'townsfolk',hooks:{}}]);
  const state=testState('night',1,[testPlayer(1,{role:'provider'}),testPlayer(2,{role:'recipient'})]);
  const host=createTestHost(state,registry,createStubDecisionGateway([]));
  const context=host.factory.buildContext(state.players[0]!);
  await context.informAbilityPlayer({seat:2,alive:true},{type:'kingKnown',player:{seat:1}});
  await context.informAbilityPlayer({seat:2,alive:true},{type:'madnessAlignment',player:{seat:1},alignment:'evil'},{revealSource:true});
  const events=state.journal.entries.filter(entry=>entry.event.type==='information.received').map(entry=>entry.event);
  expect(events[0]).not.toHaveProperty('displayRole');
  expect(events[1]).toMatchObject({recipientSeat:2,displayRole:'provider',channel:'ability'});
  expect(context.nightAwakened).not.toContain(2);
});
