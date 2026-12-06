import { expect, it } from 'vitest';
import { createDayBus, evaluateWinCondition } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { createTestHost } from '../../core/test/production-test-host.js';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { acceptNomination, voteAcceptedNomination } from '../../core/src/day/nomination.js';
import { settleExecution } from '../../core/src/day/execution.js';
import { submitPublicClaim } from '../../core/src/day/public-claim.js';
import { createCharacterRegistry } from '../src/registry.js';
import { goblin } from '../src/minions/goblin.js';
import { fearmonger } from '../src/minions/fearmonger.js';
import { evilTwin } from '../src/minions/evil-twin.js';
import { minstrel } from '../src/townsfolk/minstrel.js';

it.each([{swapped:false,withMinstrel:false},{swapped:true,withMinstrel:false},{swapped:false,withMinstrel:true},{swapped:true,withMinstrel:true}])('resolves simultaneous Goblin/Fearmonger victories before death reactions: %j', async ({swapped,withMinstrel}) => {
  const roles = swapped ? ['goblin','fearmonger','imp','villager','villager'] : ['fearmonger','goblin','imp','villager','villager'];
  if(withMinstrel) roles[4]='minstrel';
  const registry = createCharacterRegistry([goblin,fearmonger,minstrel,{id:'imp',team:'demon',hooks:{}},{id:'villager',team:'townsfolk',hooks:{}}]);
  const state = testState('night',1,roles.map((role,index)=>testPlayer(index+1,{role,alignment:role==='villager'?'good':'evil'})));
  const source = state.players.find(player=>player.role==='fearmonger')!;
  const target = state.players.find(player=>player.role==='goblin')!;
  const host = createTestHost(state,registry,createStubDecisionGateway([[target.seat],...Array.from({length:5},()=>'inFavor')],{autoConfirm:true}));
  await fearmonger.hooks.onNight!(host.factory.buildNightContext({owner:source,role:source.role,nightNumber:2,night:{insert(){},suppress(){},suppressWake(){},awaken(){}}}));
  state.phase='day';
  const bus = createDayBus(state,{registry,buildContext:player=>host.factory.buildContext(player)});
  await acceptNomination(state,{nominator:source.seat,nominee:target.seat},{bus,gateway:host.gateway});
  await submitPublicClaim(state,{player:target.seat,claim:{type:'custom',tag:'goblin'}},{bus,registry});
  await voteAcceptedNomination(state,state.dayState.acceptedNomination!.token,{bus,gateway:host.gateway});
  await settleExecution(state,{bus,deathResolver:host.deathResolver});
  expect(await evaluateWinCondition(state,{registry,buildContext:player=>host.factory.buildContext(player)},{trigger:'execution',base:null}))
    .toEqual({deferred:false,verdict:{winner:'good',reason:'fearmonger-executed'}});
});

it.each([false,true])('applies the living-twin victory restriction after simultaneous claims, execution protected=%s', async protectedExecution => {
  const registry=createCharacterRegistry([goblin,evilTwin,{id:'imp',team:'demon',hooks:{}},{id:'villager',team:'townsfolk',hooks:{}},
    {id:'protector',team:'townsfolk',hooks:{passive:{deathImmunity:()=>protectedExecution}}}]);
  const roles=['goblin','eviltwin','imp','protector','villager'];
  const state=testState('day',1,roles.map((role,index)=>testPlayer(index+1,{role,alignment:role==='imp'||role==='eviltwin'?'evil':'good'})));
  const host=createTestHost(state,registry,createStubDecisionGateway([[1],...Array.from({length:5},()=>'inFavor')],{autoConfirm:true}));
  await evilTwin.hooks.onSetup!(host.factory.buildContext(state.players[1]!));
  const bus=createDayBus(state,{registry,buildContext:player=>host.factory.buildContext(player)});
  await acceptNomination(state,{nominator:5,nominee:1},{bus,gateway:host.gateway});
  await submitPublicClaim(state,{player:1,claim:{type:'custom',tag:'goblin'}},{bus,registry});
  await voteAcceptedNomination(state,state.dayState.acceptedNomination!.token,{bus,gateway:host.gateway});
  await settleExecution(state,{bus,deathResolver:host.deathResolver});
  expect(await evaluateWinCondition(state,{registry,buildContext:player=>host.factory.buildContext(player)},{trigger:'execution',base:null}))
    .toEqual({deferred:false,verdict:protectedExecution?{winner:'evil',reason:'good-twin-executed'}:{winner:'good',reason:'goblin-executed'}});
});
