import { expect, it } from 'vitest';
import { createDecisionGateway, type FreeformQuestion, type NightContext } from '@ticktale/core';
import { spy } from '../src/minions/spy.js';
import { fixtureJournal, fixturePlayer } from './effect-fixture.js';

it('normalizes complete prepared rows and rejects missing votes or invalid Drunk disguises', async () => {
  const gateway = createDecisionGateway();
  const ctx = {
    ...fixtureJournal({seat:1,role:'spy',mode:'actual'}),
    self: fixturePlayer({seat:1,role:'spy',status:{alive:true,drunk:true,poisoned:false}}),
    players: [fixturePlayer({seat:1,role:'spy'}),fixturePlayer({seat:2,role:'drunk'})],
    scriptRoles: [{id:'spy',team:'minion'},{id:'drunk',team:'outsider'},{id:'monk',team:'townsfolk'},{id:'soldier',team:'townsfolk'},{id:'imp',team:'demon'}],
    storyteller: { decide: (question: FreeformQuestion<unknown>) => gateway.open({id:'prepare' as never,kind:'storyteller',question,parse:question.schema.parse}) },
  } as unknown as NightContext;
  const running = spy.hooks.onNight!(ctx);
  const question = gateway.pending()[0]!.question as FreeformQuestion<unknown>;
  const rows=[{seat:1,role:'spy',perceivedRole:null,alignment:'evil',alive:true,drunk:true,poisoned:false,deadVoteAvailable:true},
    {seat:2,role:'drunk',perceivedRole:'soldier',alignment:'good',alive:false,drunk:true,poisoned:false,deadVoteAvailable:false}];
  expect(question.form).toMatchObject({perceivedRoles:expect.arrayContaining(['monk','soldier'])});
  for(const patch of [{perceivedRole:'imp'},{perceivedRole:'empath'},{perceivedRole:'unsupported'},{perceivedRole:null},{deadVoteAvailable:undefined},{deadVoteAvailable:0},{role:'monk'}]) {
    expect(()=>question.schema.parse({confirmed:true,players:[rows[0],{...rows[1],...patch}]})).toThrow();
  }
  const answer={confirmed:true,players:rows.map(row=>({...row,unrelatedSecret:'discard'}))};
  expect(question.schema.parse(answer)).toEqual({confirmed:true,players:rows});
  gateway.answer('prepare' as never,answer);await running;
});
