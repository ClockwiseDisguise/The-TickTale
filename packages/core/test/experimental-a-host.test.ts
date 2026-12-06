import { expect, it } from 'vitest';
import { createTestHost } from './production-test-host.js';
import { makeRegistry, testPlayer, testState } from './night-test-kit.js';
import { createDayBus } from '../src/day/day-bus.js';
import { settleExecution } from '../src/day/execution.js';
import { assertCommand } from '../src/engine/command.js';

it('delivers third-party ability information privately without marking the recipient as self-awakened', async () => {
  const state = testState('night', 1, [testPlayer(1), testPlayer(2)]);
  const host = createTestHost(state, makeRegistry([{id:'washerwoman',team:'townsfolk',hooks:{}}]));
  await host.factory.buildContext(state.players[0]!).informAbilityPlayer({seat:2,alive:true}, {type:'nightwatchmanKnown',player:{seat:1}});
  const entry = state.journal.entries.at(-1)!;
  expect(entry.audience).toEqual({kind:'seat',seat:2});
  expect(entry.event).toMatchObject({type:'information.received',channel:'ability',actualMessage:{type:'nightwatchmanKnown',player:{seat:1}}});
  expect(state.nightAwakened ?? []).not.toContain(2);
});

it('publishes an opaque ability announcement without exposing its owner', async () => {
  const state = testState('night', 1, [testPlayer(1)]);
  const host = createTestHost(state, makeRegistry([{id:'washerwoman',team:'townsfolk',hooks:{}}]));
  await host.factory.buildContext(state.players[0]!).announce('恐惧之灵选择了新的目标');
  expect(state.journal.entries.at(-1)).toMatchObject({audience:{kind:'public'},event:{type:'ability.announced',text:'恐惧之灵选择了新的目标'}});
  expect(state.journal.entries.at(-1)).not.toHaveProperty('actorSeat');
  expect(state.journal.entries.at(-1)).not.toHaveProperty('actionId');
});

it('freezes the initial outsider count before subsequent character changes', () => {
  const state = testState('night', 0, [testPlayer(1),testPlayer(2,{role:'saint'})]);
  const host = createTestHost(state, makeRegistry([{id:'washerwoman',team:'townsfolk',hooks:{}},{id:'saint',team:'outsider',hooks:{}}]));
  state.players[1]!.role='washerwoman';
  expect(host.factory.buildContext(state.players[0]!).setup.initialOutsiderCount).toBe(1);
});

it('passes the winning nomination through execution even when the executee survives', async () => {
  let nominator: number | undefined;
  const state = testState('day',1,[testPlayer(1),testPlayer(2,{role:'protected'})]);
  state.dayState.nominations.push({nominator:1,nominee:2,votes:2,result:'passed'});
  state.dayState.pendingExecution=2;
  const registry=makeRegistry([{id:'washerwoman',team:'townsfolk',hooks:{onExecution:async (_ctx,event)=>{nominator=event.nominator?.seat;}}},{id:'protected',team:'townsfolk',hooks:{passive:{deathImmunity:()=>true}}}]);
  const host=createTestHost(state,registry);
  const bus=createDayBus(state,{registry,buildContext:p=>host.factory.buildContext(p)});
  expect((await settleExecution(state,{bus,deathResolver:host.deathResolver}))?.died).toBe(false);
  expect(nominator).toBe(1);
});

it('accepts the fisherman private visit command', () => {
  const state=testState('day',1,[testPlayer(1)]);
  expect(()=>assertCommand(state,{type:'privateVisit',actor:{kind:'player',seat:1},request:{type:'fisherman'},intentId:'fish-1'})).not.toThrow();
});
