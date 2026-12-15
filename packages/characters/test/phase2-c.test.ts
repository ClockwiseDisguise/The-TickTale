import { describe, expect, it } from 'vitest';
import type { Command } from '@ticktale/core';
import { mezepheles } from '../src/minions/mezepheles.js';
import { yaggababble } from '../src/demons/yaggababble.js';
import { exorcist } from '../src/townsfolk/exorcist.js';
import { visitRolesFixture } from './visit-roles-fixture.js';
import { forcedFalseInformation } from '../src/ability/ability.js';
import { vortox } from '../src/demons/vortox.js';
import { drunk } from '../src/outsiders/drunk.js';

const wordKey = (h: ReturnType<typeof visitRolesFixture>) => 'mezepheles.word:' + h.context().ability.instanceId;
const yaggKey = (h: ReturnType<typeof visitRolesFixture>) => 'yaggababble.phrase:' + h.context().ability.instanceId;
const actor = { kind: 'storyteller' } as const;
const phrase = (seat: number, phraseKey: string, intentId: string, channel: 'public'|'private' = 'public', count = 1): Extract<Command,{type:'recordPhraseTrigger'}> => ({ type:'recordPhraseTrigger', actor, seat, phraseKey, channel, count, intentId });
const kill = (targets: number[], intentId: string): Extract<Command,{type:'useStorytellerAbility'}> => ({ type:'useStorytellerAbility', actor, seat:1, abilityId:'yaggababble.kill', targets, intentId });

describe('Phase 2C confirmed phrase evidence', () => {
  it('Mezepheles receives a secret word once and converts the first good private speaker at night', async () => {
    const h = visitRolesFixture(mezepheles, ['猩红之钟']);
    await h.run();
    expect(h.received()).toContainEqual({type:'secretWord',word:'猩红之钟'});
    h.state.phase='day';
    await h.loop.recordPhraseTrigger(phrase(2,wordKey(h),'word-a','private'));
    await h.loop.recordPhraseTrigger(phrase(5,wordKey(h),'word-b'));
    expect(h.state.players[1]!.alignment).toBe('good');
    h.state.phase='night';
    await h.run();
    expect(h.state.players[1]!.alignment).toBe('evil');
    expect(h.received()).toContainEqual({type:'alignment',alignment:'evil'});
    expect(h.receipts().filter(r=>r.audience.kind==='seat'&&r.audience.seat===1)).toHaveLength(1);
  });
  it('daytime impairment still records the word; nighttime impairment consumes a failed conversion', async () => {
    const h = visitRolesFixture(mezepheles, ['猩红之钟']);
    await h.run(); h.state.phase='day';
    await h.afflict(1,'poisoned');
    await h.loop.recordPhraseTrigger(phrase(2,wordKey(h),'poison-day'));
    h.state.phase='night'; await h.run();
    expect(h.state.players[1]!.alignment).toBe('good');
    await h.context().update(d=>{d.effects.purify(1);});
    h.state.phase='day'; await h.loop.recordPhraseTrigger(phrase(2,wordKey(h),'later-day'));
    h.state.phase='night'; await h.run();
    expect(h.state.players[1]!.alignment).toBe('good');
    expect((h.context().state.mezepheles as {spent:boolean}).spent).toBe(true);
  });
  it('recovering before night makes the previously poisoned word trigger effective', async () => {
    const h = visitRolesFixture(mezepheles,['猩红之钟']); await h.run(); h.state.phase='day';
    await h.afflict(1,'poisoned'); await h.loop.recordPhraseTrigger(phrase(2,wordKey(h),'recovery'));
    await h.context().update(d=>{d.effects.purify(1);}); h.state.phase='night'; await h.run();
    expect(h.state.players[1]!.alignment).toBe('evil');
  });
  it('allows direct adjudication of zero or multiple living targets without a trigger, with replay protection', async () => {
    const h = visitRolesFixture(yaggababble, ['今天天气真好']);
    await h.run(); h.state.phase = 'day';
    await h.loop.useStorytellerAbility(kill([], 'skip'));
    expect(h.state.players[1]!.alive).toBe(true);
    const command = kill([2, 4], 'direct');
    await h.loop.useStorytellerAbility(command);
    await h.loop.useStorytellerAbility(command);
    expect([h.state.players[1]!.alive, h.state.players[3]!.alive]).toEqual([false, false]);
  });
  it('Yaggababble only earns allowance from its own confirmed public daytime phrase, with intent replay safe', async () => {
    const h = visitRolesFixture(yaggababble,['这也太巧了']); await h.run(); h.state.phase='day';
    await h.loop.recordPhraseTrigger(phrase(2,yaggKey(h),'someone-else'));
    await h.loop.recordPhraseTrigger(phrase(1,yaggKey(h),'private','private'));
    const request=phrase(1,yaggKey(h),'public','public',2);
    await h.loop.recordPhraseTrigger(request); await h.loop.recordPhraseTrigger(request);
    expect((h.context().state.yaggababble as {deathAllowance:number}).deathAllowance).toBe(2);
    await h.loop.useStorytellerAbility(kill([2],'kill-a'));
    expect(h.state.players[1]!.alive).toBe(false);
    await h.loop.useStorytellerAbility(kill([2],'kill-a'));
    expect((h.context().state.yaggababble as {deathAllowance:number}).deathAllowance).toBe(1);
    await expect(h.loop.useStorytellerAbility(kill([4,5],'too-many'))).rejects.toThrow();
    expect(h.state.players[3]!.alive).toBe(true);
  });
  it('Yaggababble keeps allowance while poisoned, can kill after recovery, and loses unused allowance at dawn', async () => {
    const h=visitRolesFixture(yaggababble,['这也太巧了']); await h.run(); h.state.phase='day';
    await h.afflict(1,'poisoned'); await h.loop.recordPhraseTrigger(phrase(1,yaggKey(h),'poisoned-phrase','public',2));
    await h.loop.useStorytellerAbility(kill([2],'poisoned-kill')); expect(h.state.players[1]!.alive).toBe(true);
    await h.context().update(d=>{d.effects.purify(1);}); await h.loop.useStorytellerAbility(kill([2],'recovered-kill'));
    expect(h.state.players[1]!.alive).toBe(false);
    h.state.phase='night'; await h.loop.enterDay();
    expect((h.context().state.yaggababble as {deathAllowance:number}).deathAllowance).toBe(0);
  });
  it('Exorcist blocks a Storyteller kill before the Yaggababble night slot, then expires next day', async () => {
    const h=visitRolesFixture(yaggababble,['这也太巧了',[1]]); await h.run(); h.state.phase='day';
    await h.loop.recordPhraseTrigger(phrase(1,yaggKey(h),'before-exorcist'));
    h.registry.register(exorcist); h.state.players[1]!.role='exorcist';
    let suppressedAt150=false;
    h.registry.register({id:'early-st-kill',team:'townsfolk',order:150,hooks:{onNight:async()=>{suppressedAt150=!!h.context().ability.nightWakeSuppressed;await h.loop.useStorytellerAbility(kill([4],'between-slots'));}}});
    h.state.players[4]!.role='early-st-kill'; h.state.phase='night';
    await h.run();
    expect(h.state.players[3]!.alive).toBe(true);
    expect(suppressedAt150).toBe(true);
    await h.loop.enterDay(); expect(h.context().ability.nightWakeSuppressed).toBe(false);
    await h.loop.recordPhraseTrigger(phrase(1,yaggKey(h),'next-day'));
    await h.loop.useStorytellerAbility(kill([4],'next-day-kill'));
    expect(h.state.players[3]!.alive).toBe(false);
  });
  it('simulated speech abilities never change third-party alignment or kill', async () => {
    const h=visitRolesFixture(mezepheles,['猩红之钟']); h.registry.register(yaggababble);
    const fake=Object.assign(h.context().simulate('mezepheles',['fake']),{nightNumber:1});
    await mezepheles.hooks.onFirstNight?.(fake);
    await mezepheles.hooks.onPhraseTriggered?.(fake,{player:{seat:2,alive:true},phraseKey:(fake.state.mezepheles as {phraseKey:string}).phraseKey,channel:'public',count:1,intentId:'fake-word'});
    await mezepheles.hooks.onNight?.(fake);
    expect(h.state.players[1]!.alignment).toBe('good');
    const fakeYagg=h.context().simulate('yaggababble',['fakeYagg']);
    await fakeYagg.update(d=>{d.state.yaggababble={phrase:'fake',deathAllowance:1,allowanceDay:h.state.dayNumber};});
    await yaggababble.hooks.onStorytellerAction?.(fakeYagg,{abilityId:'yaggababble.kill',targets:[{seat:2,alive:true}],intentId:'fake-kill'});
    expect(h.state.players[1]!.alive).toBe(true);
  });
  it('granted speech abilities use separate secret keys and cannot react to another instance word', async () => {
    const h=visitRolesFixture(mezepheles,['第一秘密','第二秘密']);
    await h.run();
    const grant=await h.host.factory.buildContext(h.state.players[1]!).grantAbility!({role:'mezepheles'});
    const granted=Object.assign(h.host.factory.buildGrantedContext!(grant),{nightNumber:2});
    await mezepheles.hooks.onFirstNight?.(granted);
    const grantKey=(granted.state.mezepheles as {phraseKey:string}).phraseKey;
    expect(grantKey).not.toBe(wordKey(h));
    h.state.phase='day'; await h.loop.recordPhraseTrigger(phrase(2,wordKey(h),'root-only'));
    expect((granted.state.mezepheles as {pendingConvertSeat?:number}).pendingConvertSeat).toBeUndefined();
    expect((h.context().state.mezepheles as {pendingConvertSeat:number}).pendingConvertSeat).toBe(2);
  });
  it('death cancels a pending Mezepheles conversion and role change clears its private word', async () => {
    const h=visitRolesFixture(mezepheles,['猩红之钟']); await h.run(); h.state.phase='day';
    await h.loop.recordPhraseTrigger(phrase(2,wordKey(h),'before-death'));
    await h.host.factory.buildContext(h.state.players[1]!).kill({seat:1,alive:true});
    h.state.phase='night'; await h.run();
    expect(h.state.players[1]!.alignment).toBe('good');
    await h.host.factory.buildContext(h.state.players[1]!).changeRole({seat:1,alive:false},'monk');
    expect(h.context().state.mezepheles).toBeUndefined();
  });
  it('rejects an oversized secret word before storing or delivering it',async()=>{
    const h=visitRolesFixture(mezepheles,['字'.repeat(201)]);
    await expect(h.run()).rejects.toThrow();
    expect(h.context().state.mezepheles).toBeUndefined();expect(h.received()).toEqual([]);
  });
  it('Vortox constrains actual Townsfolk grants on a Demon but keeps Drunk simulated information unrestricted',async()=>{
    const h=visitRolesFixture(drunk,[]);h.registry.register(vortox);h.state.players[2]!.role='vortox';
    const grant=await h.host.factory.buildContext(h.state.players[2]!).grantAbility!({role:'chef'});
    expect(forcedFalseInformation(h.host.factory.buildGrantedContext!(grant))).toBe(true);
    expect(forcedFalseInformation(h.context().simulate('chef',['fakeChef']))).toBe(false);
  });
});
