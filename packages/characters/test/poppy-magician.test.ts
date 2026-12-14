import { expect, it } from 'vitest';
import { createCharacterRegistry, createOfficialRegistry } from '../src/registry.js';
import { createTestHost } from '../../core/test/production-test-host.js';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { projectGameView } from '@ticktale/core';

it('keeps Legion groups separate in history and respects a borrowed Poppy Grower until silenced', async () => {
  const registry = createOfficialRegistry();
  const state = testState('night', 0, ['legion', 'legion', 'legion', 'magician', 'monk']
    .map((role, index) => testPlayer(index + 1, { role, alignment: index < 3 ? 'evil' : 'good' })));
  const host = createTestHost(state, registry, createStubDecisionGateway([[1], [2, 3]]));
  const ctx = (seat: number) => host.factory.buildContext(state.players[seat - 1]!);
  const recognize = () => registry.get('legion')!.hooks.onFirstNight!(Object.assign(ctx(1), { nightNumber: 1 }));
  const receipts = (seat?: number) => projectGameView(state, seat ? { kind: 'player', seat } : { kind: 'spectator' }).journal
    .flatMap(entry => entry.event.type === 'information.received' ? [entry.event] : []);
  await ctx(5).grantAbility!({ role: 'poppygrower' });
  await recognize();
  expect(receipts(2)).toEqual([]);
  await ctx(1).silenceAbility(ctx(5).self);
  await recognize();
  await recognize();
  for (const seat of [1, 2, 3]) {
    expect(receipts(seat)).toMatchObject([
      { displayRole: 'legion', actualMessage: { type: 'teamRecognition', demons: seat === 1 ? [{ seat: 1 }] : [{ seat: 2 }, { seat: 3 }] } },
      { actualMessage: { type: 'alignmentPlayers', players: [{ seat: 5 }] } },
    ]);
  }
  expect(receipts(4)).toEqual([]);
  expect(receipts()).toEqual([]);
});

it('registers Poppy Grower and Magician as passive Townsfolk', () => {
  for (const id of ['poppygrower', 'magician']) {
    expect(createOfficialRegistry().get(id)).toMatchObject({ id, team: 'townsfolk' });
  }
});

it('projects multiple Demon candidates while preserving actual recipients', () => {
  const registry = createOfficialRegistry();
  const state = testState('night', 0, ['magician','imp','poisoner','monk','chef','soldier','mayor'].map((role,i)=>testPlayer(i+1,{role})));
  const host = createTestHost(state, registry);
  const plan = host.factory.systemView();
  expect(plan.players).toHaveLength(7);
  const projected = host.factory.runSystemAction;
  expect(projected).toBeTypeOf('function');
  const modifier = registry.get('magician')?.recognition;
  expect(modifier?.project(host.factory.buildContext(state.players[0]!), {
    audience:'minions',recipientSeats:[3],demons:[2],minions:[3],nightNumber:1,
  })).toMatchObject({recipientSeats:[3],demons:expect.arrayContaining([1,2]),minions:[3]});
});

it('a healthy Poppy Grower death requests recognition for the current night', async () => {
  const registry = createCharacterRegistry(createOfficialRegistry().all());
  const state = testState('night', 1, ['poppygrower','imp','poisoner','monk','chef','soldier','mayor'].map((role,i)=>testPlayer(i+1,{role})));
  const host = createTestHost(state, registry, createStubDecisionGateway([], {autoConfirm:true}));
  await host.deathResolver.submit({target:{seat:1,alive:true},source:'test:death' as never,sourceSeat:2,tags:[]});
  expect(state.systemRequests).toContainEqual(expect.objectContaining({systemId:'system-evil-information',key:'recognition',night:2}));
});

it.each(['drunk','poisoned'] as const)('does not request recognition when Poppy dies %s',async kind=>{
 const registry=createOfficialRegistry();const state=testState('night',1,['poppygrower','imp','monk'].map((role,index)=>testPlayer(index+1,{role})));
 const host=createTestHost(state,registry);
 await host.factory.buildContext(state.players[2]!).update(d=>{d.effects.create({target:1,kind});});
 await host.deathResolver.submit({target:{seat:1,alive:true},source:'test:death' as never,sourceSeat:2,tags:[]});
 expect(state.systemRequests??[]).toEqual([]);
});
it('simulated Poppy and Magician abilities do not alter recognition or request real delivery',async()=>{
 const registry=createOfficialRegistry();const state=testState('night',1,['philosopher','imp','monk'].map((role,index)=>testPlayer(index+1,{role})));
 const host=createTestHost(state,registry);const ctx=host.factory.buildContext(state.players[0]!);
 const plan={audience:'minions' as const,recipientSeats:[3],demons:[2],minions:[3],nightNumber:2};
 for(const role of ['magician','poppygrower']){
 const simulated=ctx.simulate(role,['simulated']);
 expect(registry.get(role)!.recognition!.project(simulated,plan)).toEqual(plan);
 await registry.get(role)!.hooks.onDeath?.(simulated,{seat:1} as never);
 }
 expect(state.systemRequests??[]).toEqual([]);
});

it('delayed recognition identifies the living successor instead of a dead former Demon', async () => {
  const registry = createOfficialRegistry();
  const state = testState('night', 1, ['imp', 'poppygrower', 'poisoner', 'imp', 'monk', 'chef', 'soldier']
    .map((role, index) => testPlayer(index + 1, { role, ...(index === 0 ? { alive: false } : {}) })));
  const host = createTestHost(state, registry, createStubDecisionGateway([true], { autoConfirm: true }));
  await host.deathResolver.submit({ target: { seat: 2, alive: true }, source: 'test:death' as never, sourceSeat: 4, tags: [] });
  const system = registry.systemAbilities!.find(value => value.id === 'system-evil-information')!;
  const plan = system.plan(host.factory.systemView()).find(value => value.setup?.kind === 'minionRecognition')!;
  await host.factory.runSystemAction(system.id, plan, 'successor-recognition');
  const receipt = state.journal.entries.find(entry => entry.event.type === 'information.received'
    && entry.event.actualMessage.type === 'teamRecognition');
  expect(receipt?.event).toMatchObject({ recipientSeat: 3, actualMessage: { demons: [{ seat: 4 }] } });
});

it.each(['summoner', 'lil-monsta'])('sends Minion recognition without a seated Demon in a %s game', async role => {
  const registry = createOfficialRegistry();
  const state = testState('night', 0, [role === 'summoner' ? 'summoner' : 'poisoner', 'baron', 'monk', 'chef', 'soldier', 'mayor', 'saint']
    .map((role, index) => testPlayer(index + 1, { role })));
  const host = createTestHost(state, registry, createStubDecisionGateway([true]));
  const system = registry.systemAbilities!.find(value => value.id === 'system-evil-information')!;
  const plans = system.plan(host.factory.systemView());
  expect(plans).toHaveLength(1);
  expect(plans[0]?.setup).toEqual({ kind: 'minionRecognition', recipientSeats: [1, 2] });
  await host.factory.runSystemAction(system.id, plans[0]!, 'minions-without-demon');
  const receipts = state.journal.entries.flatMap(entry => entry.event.type === 'information.received' ? [entry.event] : []);
  expect(receipts).toEqual([1, 2].map(recipientSeat => expect.objectContaining({ recipientSeat,
    actualMessage: { type: 'teamRecognition', audience: 'minions', demons: [], minions: [{ seat: 1 }, { seat: 2 }] } })));
});
