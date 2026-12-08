import { describe, expect, it } from 'vitest';
import { makeRegistry, testPlayer, testState } from './night-test-kit.js';
import { createTestHost } from './production-test-host.js';
import { spy } from '../../characters/src/minions/spy.js';
import { recluse } from '../../characters/src/outsiders/recluse.js';

function fixture(alignment: 'good'|'evil' = 'evil') {
  const registry = makeRegistry([spy, recluse,
    {id:'observer',team:'townsfolk',hooks:{}}, {id:'carrier',team:'townsfolk',hooks:{}},
    {id:'silencer',team:'townsfolk',hooks:{}}, {id:'imp',team:'demon',hooks:{}},
  ]);
  const state = testState('night',0,[testPlayer(1,{role:'observer'}),testPlayer(2,{role:'carrier',alignment}),testPlayer(3,{role:'silencer'})]);
  const host = createTestHost(state,registry);
  const observer = host.factory.buildContext(state.players[0]!);
  const prepare = () => observer.registration.prepare([{player:{seat:2,alive:true},reading:'role'}]);
  return {registry,state,host,observer,prepare};
}
describe('pure registration plans for granted responders',()=>{
  it('enumerates granted Spy identities without decisions or journal/private state changes',async()=>{
    const h=fixture(); await h.observer.grantAbility!({seat:2,role:'spy'});
    const journal=JSON.stringify(h.state.journal), memories=JSON.stringify([...h.host.pluginStates]);
    const plan=await h.prepare();
    expect(plan.queries[0]!.candidates).toContainEqual({seat:2,role:'observer',team:'townsfolk',alignment:'evil'});
    expect(JSON.stringify(h.state.journal)).toBe(journal);
    expect(JSON.stringify([...h.host.pluginStates])).toBe(memories);
    expect(h.host.gateway.pending()).toEqual([]);
  });
  it('chains Spy then Recluse candidates against each preceding identity',async()=>{
    const h=fixture(); await h.observer.grantAbility!({seat:2,role:'spy'});await h.observer.grantAbility!({seat:2,role:'recluse'});
    const plan=await h.prepare();
    expect(plan.queries[0]!.candidates).toContainEqual({seat:2,role:'imp',team:'demon',alignment:'evil'});
    expect(plan.queries[0]!.candidates).toContainEqual({seat:2,role:'observer',team:'townsfolk',alignment:'evil'});
  });
  it('uses the grant impairment policy instead of the poisoned carrier status',async()=>{
    const h=fixture(); await h.observer.grantAbility!({seat:2,role:'spy',impairmentMode:'granter'});
    await h.observer.update(d=>{d.effects.create({target:2,kind:'poisoned'});});
    expect((await h.prepare()).queries[0]!.candidates.some(c=>c.role==='observer')).toBe(true);
    await h.observer.update(d=>{d.effects.create({target:1,kind:'poisoned'});});
    expect((await h.prepare()).queries[0]!.candidates).toEqual([{seat:2,role:'carrier',team:'townsfolk',alignment:'evil'}]);
  });
  it('silencing the granted Minion removes its candidates and invalidates already prepared authority',async()=>{
    const h=fixture(); await h.observer.grantAbility!({seat:2,role:'spy'});
    const before=await h.prepare();
    expect(before.queries[0]!.candidates.some(c=>c.role==='observer')).toBe(true);
    await h.host.factory.buildContext(h.state.players[2]!).silenceAbility({seat:2,alive:true},{teams:['minion']});
    await expect(h.observer.registration.commit(before,[{queryId:before.queries[0]!.id,identity:before.queries[0]!.actual}])).rejects.toThrow('stale');
    expect((await h.prepare()).queries[0]!.candidates).toEqual([{seat:2,role:'carrier',team:'townsfolk',alignment:'evil'}]);
  });
});
