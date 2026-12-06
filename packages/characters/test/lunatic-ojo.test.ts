import {expect,it} from 'vitest';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import {createTestHost} from '../../core/test/production-test-host.js';
import {testPlayer,testState} from '../../core/test/night-test-kit.js';
import {createCharacterRegistry} from '../src/registry.js';
import {lunatic} from '../src/outsiders/lunatic.js';
import {ojo} from '../src/demons/ojo.js';
it('preserves a simulated Ojo character choice and privately informs the true Demon',async()=>{
  const state={...testState('night',1,[testPlayer(1,{role:'lunatic'}),testPlayer(2,{role:'imp',alignment:'evil'}),testPlayer(3,{role:'chef'})]),setup:{spectatorVisibility:'public' as const,setupChoices:new Map([[1,{disguise:'ojo'}]])}};
  const registry=createCharacterRegistry([lunatic,ojo,{id:'imp',team:'demon',hooks:{}},{id:'chef',team:'townsfolk',hooks:{}}]);
  const host=createTestHost(state,registry,createStubDecisionGateway(['chef'],{autoConfirm:true}));
  await lunatic.hooks.onSetup!(host.factory.buildContext(state.players[0]!));
  await lunatic.hooks.onNight!(host.factory.buildNightContext({owner:state.players[0]!,role:'lunatic',nightNumber:2,night:{insert(){},awaken(){},suppress(){},suppressWake(){}}}));
  expect(state.players.every(player=>player.alive)).toBe(true);
  const receipt=state.journal.entries.find(e=>e.event.type==='information.received'&&e.event.recipientSeat===2&&e.event.actualMessage.type==='lunaticChoice');
  expect(receipt?.event).toMatchObject({actualMessage:{type:'lunaticChoice',targets:[],roles:['chef']}});
  expect(receipt?.audience).toEqual({kind:'seat',seat:2});
});
