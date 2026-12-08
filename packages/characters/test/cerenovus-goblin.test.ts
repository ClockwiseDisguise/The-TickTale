import { expect, it } from 'vitest';
import { emptyInteractionRegistry, type NightContext } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { createTestHost } from '../../core/test/production-test-host.js';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createOfficialRegistry } from '../src/registry.js';
import { cerenovus } from '../src/minions/cerenovus.js';

const noNight = { insert() {}, suppress() {}, suppressWake() {}, awaken() {} };
function harness(enabled = true, borrowed = false) {
  const base = createOfficialRegistry();
  const registry = {...base,interactions:enabled?base.interactions:emptyInteractionRegistry};
  if (!registry.has('goblin')) registry.register({id:'goblin',team:'minion',hooks:{}});
  const state = testState('night',1,[testPlayer(1,{role:borrowed?'philosopher':'cerenovus'}),testPlayer(2,{role:'soldier'}),testPlayer(3,{role:'imp'})]);
  const host = createTestHost(state,registry,createStubDecisionGateway([[2],'goblin'],{autoConfirm:true}));
  const ctx = host.factory.buildNightContext({owner:state.players[0]!,role:state.players[0]!.role,nightNumber:2,night:noNight});
  return {state,act:async ()=>{
    const bound = borrowed
      ? Object.assign(host.factory.buildGrantedContext!(await ctx.grantAbility!({role:'cerenovus',statePath:['testBorrow']})),{nightNumber:2,night:noNight}) as NightContext
      : ctx;
    return cerenovus.hooks.onNight!(bound);
  }};
}

it.each([false,true])('adds Goblin to Cerenovus choices through the registered jinx, borrowed=%s', async borrowed => {
  const h = harness(true,borrowed);
  await h.act();
  expect(h.state.journal.entries).toContainEqual(expect.objectContaining({audience:{kind:'seat',seat:2},event:expect.objectContaining({type:'information.received',actualMessage:expect.objectContaining({type:'madness',role:'goblin'})})}));
  expect(h.state.journal.entries).toContainEqual(expect.objectContaining({audience:{kind:'truth'},event:expect.objectContaining({type:'interaction.applied',ruleId:'cerenovus-goblin',stage:'characterCandidates'})}));
});

it('does not grant the extra choice when the jinx registry is removed', async () => {
  await expect(harness(false).act()).rejects.toMatchObject({cause:expect.objectContaining({message:expect.stringContaining('not among the candidates')})});
});
