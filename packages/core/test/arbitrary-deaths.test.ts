import {expect, it} from 'vitest';
import {runNight} from '../src/night/night-pipeline.js';
import {makeRegistry, testPlayer, testState} from './night-test-kit.js';
import {createTestHost} from './production-test-host.js';

function table() {
  const registry = makeRegistry([
    {id: 'summoner', team: 'minion', hooks: {}},
    {id: 'pithag', team: 'minion', hooks: {}},
    {id: 'demon', team: 'demon', hooks: {}},
  ]);
  const state = testState('night', 2, ['summoner', 'pithag', 'demon', 'plain']
    .map((role, index) => testPlayer(index + 1, {role})));
  const {factory, gateway} = createTestHost(state, registry);
  return {state, registry, factory, gateway, ctx: (seat: number) => factory.buildContext(state.players[seat - 1]!)};
}

it('同一夜只开一个额外死亡选择，空选后不再询问，下一夜可由新来源重新触发', async () => {
  const {state, gateway, ctx} = table();
  await ctx(1).nightDeathPolicy.activate();
  const pending = ctx(3).nightDeathPolicy.resolve();
  const repeated = ctx(2).nightDeathPolicy.resolve();
  expect(gateway.pending()).toHaveLength(1);
  const first = gateway.pending()[0]!;
  expect(first).toMatchObject({kind:'storyteller', question:{type:'choosePlayer', actorSeat:1, roleId:'summoner'}});
  expect((first.question as {prompt:string}).prompt).not.toContain('麻脸巫婆');
  expect(() => gateway.answer(first.id, [4,4])).toThrow();
  gateway.answer(first.id, []);
  await Promise.all([pending, repeated]);
  await ctx(2).nightDeathPolicy.activate();
  await ctx(3).nightDeathPolicy.resolve();
  expect(gateway.pending()).toHaveLength(0);
  state.dayNumber++;
  await ctx(3).nightDeathPolicy.resolve();
  await ctx(2).nightDeathPolicy.activate();
  const next = ctx(3).nightDeathPolicy.resolve();
  const second = gateway.pending()[0]!;
  expect(second.question).toMatchObject({actorSeat:2, roleId:'pithag'});
  gateway.answer(second.id, [4]);
  await next;
  expect(state.journal.entries.find(({event}) => event.type === 'death.resolved')?.event)
    .toMatchObject({seat:4, sourceSeat:2, tags:[], outcome:'killed'});
});

it.each([false, true])('没有恶魔夜醒时仍结算说书人接管的召唤，临时能力已收回 %s', async revoked => {
  const {state, registry, factory, gateway, ctx} = table();
  const grant = await ctx(1).grantAbility!({seat:0, role:'summoner', granter:null, impairmentMode:'none'});
  await factory.buildGrantedContext!(grant).nightDeathPolicy.activate();
  if (revoked) await ctx(1).revokeAbility!(grant.id);
  const night = runNight(state, {registry, buildContext: request => factory.buildNightContext(request)});
  await expect.poll(() => gateway.pending().length).toBe(1);
  const decision = gateway.pending()[0]!;
  expect(decision.question).toMatchObject({type:'choosePlayer', roleId:'summoner'});
  expect(decision.question).not.toHaveProperty('actorSeat');
  gateway.answer(decision.id, [4]);
  await night;
  expect(state.journal.entries.find(({event}) => event.type === 'death.resolved')?.event)
    .toMatchObject({seat:4, sourceSeat:null, tags:[], outcome:'killed'});

  const demon = await ctx(1).grantAbility!({seat:0, role:'demon', granter:null, impairmentMode:'none'});
  const attack = factory.buildGrantedContext!(demon).kill({seat:2,alive:true}, {tags:['demon-ability']});
  await expect.poll(() => gateway.pending().length).toBe(1);
  const ruling = gateway.pending()[0]!;
  expect(ruling.question).toMatchObject({roleId:'demon', form:{type:'booleanRuling'}});
  expect(ruling.question).not.toHaveProperty('actorSeat');
  gateway.answer(ruling.id, false);
  await attack;
  expect(state.journal.entries.at(-1)?.event).toMatchObject({
    type:'death.resolved', seat:2, outcome:'prevented', sourceSeat:null, preventedBy:[{seat:null, role:'summoner'}],
  });
});
