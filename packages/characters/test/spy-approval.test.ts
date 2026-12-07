import { expect, it } from 'vitest';
import { createDecisionGateway, type FreeformQuestion } from '@ticktale/core';
import { spy } from '../src/minions/spy.js';
import { createTestHost } from '../../core/test/production-test-host.js';
import { testState, testPlayer } from '../../core/test/night-test-kit.js';
import { createCharacterRegistry } from '../src/registry.js';
import { drunk, monk, soldier, imp } from '../src/index.js';

it('normalizes complete prepared rows and rejects missing votes or invalid Drunk disguises', async () => {
  const gateway = createDecisionGateway();
  const state = testState('night', 0, [testPlayer(1,{role:'spy',alignment:'evil'}),testPlayer(2,{role:'drunk'})]);
  const registry = createCharacterRegistry([spy, drunk, monk, soldier, imp]);
  const host = createTestHost(state,registry,gateway);
  await host.factory.buildContext(state.players[0]!).update(draft=>{draft.effects.create({target:1,kind:'drunk'});});
  const ctx = host.factory.buildNightContext({owner:state.players[0]!,role:'spy',nightNumber:1,
    night:{insert(){},suppress(){},suppressWake(){},awaken(){}}});
  const running = spy.hooks.onNight!(ctx);
  const pending = gateway.pending()[0]!;
  const question = pending.question as FreeformQuestion<unknown>;
  const parse = (value:unknown) => gateway.answer(pending.id,value);
  const rows=[{seat:1,role:'spy',perceivedRole:null,alignment:'evil',alive:true,drunk:true,poisoned:false,deadVoteAvailable:true},
    {seat:2,role:'drunk',perceivedRole:'soldier',alignment:'good',alive:false,drunk:true,poisoned:false,deadVoteAvailable:false}];
  expect(question.form).toMatchObject({perceivedRoles:expect.arrayContaining(['monk','soldier'])});
  for(const patch of [{perceivedRole:'imp'},{perceivedRole:'empath'},{perceivedRole:'unsupported'},{perceivedRole:null},{deadVoteAvailable:undefined},{deadVoteAvailable:0},{role:'monk'}]) {
    expect(()=>parse({confirmed:true,players:[rows[0],{...rows[1],...patch}]})).toThrow();
  }
  const answer={confirmed:true,players:rows.map(row=>({...row,unrelatedSecret:'discard'}))};
  parse(answer);await running;
  expect(gateway.pending()).toHaveLength(0);
});
