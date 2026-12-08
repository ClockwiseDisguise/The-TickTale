import { expect, it } from 'vitest';
import { createContextFactory, createDeathResolver, createNightScheduler, runNight, recordGameEvent, type ContextFactory, type NightContext, type NightScheduler, type PluginState } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createOfficialRegistry } from '../src/registry.js';

function harness(roles: string[], answers: unknown[] = []) {
  const registry = createOfficialRegistry();
  for (const role of roles) expect(registry.has(role), `missing implemented ${role}`).toBe(true);
  const state = testState('night', 1, roles.map((role, i) => testPlayer(i + 1, {role,alignment:['minion','demon'].includes(registry.get(role)!.team)?'evil':'good'})));
  let contexts!: ContextFactory; let scheduler: NightScheduler | undefined;
  const death = createDeathResolver(state,{registry,buildContext:p=>contexts.buildContext(p),buildGrantedContext:g=>contexts.buildGrantedContext!(g)});
  contexts=createContextFactory({state,registry,deathResolver:death,pluginStates:new Map<number,PluginState>(state.players.map(p=>[p.seat,{}])),gateway:createStubDecisionGateway(answers,{autoConfirm:true}),
    random:{next:()=>0,int:min=>min,pick:values=>values[0]!,shuffle:values=>values},onRoleChanged:seat=>scheduler?.rescheduleAfterRoleChange(seat),
    onAbilityGranted:grant=>scheduler?.enqueueGranted?.(grant),activeNightControl:(seat,role,grant)=>scheduler?.controlFor(seat,role,grant)});
  const ctx=(seat=1)=>contexts.buildContext(state.players[seat-1]!);
  const night=():NightContext=>contexts.buildNightContext({owner:state.players[0]!,role:roles[0]!,nightNumber:state.dayNumber+1,night:scheduler?.controlFor(1,roles[0]!)??{insert(){},suppress(){},suppressWake(){},awaken(){}}});
  return {state,registry,ctx,night,death,run:async()=>{scheduler=createNightScheduler(state,registry);await runNight(state,{registry,scheduler,buildContext:r=>contexts.buildNightContext(r)});}};
}

it('哲学家获得士兵真实免疫并保留哲学家身份，选择已在场角色使其醉酒',async()=>{
  const h=harness(['philosopher','soldier','imp','mayor'],['soldier',[2]]);
  await h.registry.get('philosopher')!.hooks.onNight!(h.night());
  expect(h.ctx().self.role).toBe('philosopher'); expect(h.ctx(2).self.status.drunk).toBe(true);
  await h.death.submit({target:{seat:1,alive:true},source:'test:demon' as never,sourceSeat:3,tags:['demon-ability']});
  expect(h.state.players[0]!.alive).toBe(true);
});

it('哲学家醉毒会暂停对真实角色的醉酒，恢复后继续，死亡后解除',async()=>{
  const h=harness(['philosopher','soldier','imp','mayor'],['soldier',[2]]);
  await h.registry.get('philosopher')!.hooks.onNight!(h.night());
  let effect!: import('@ticktale/core').EffectId;
  await h.ctx(4).update(d=>{effect=d.effects.create({target:1,kind:'poisoned'});});
  expect(h.ctx(2).self.status.drunk).toBe(false);
  await h.ctx(4).update(d=>d.effects.end(effect)); expect(h.ctx(2).self.status.drunk).toBe(true);
  await h.ctx(3).kill({seat:1,alive:true}); expect(h.ctx(2).self.status.drunk).toBe(false);
});

it('醉毒时哲学家消耗机会但所选士兵能力不保护本人',async()=>{
  const h=harness(['philosopher','soldier','imp','mayor'],['soldier']);
  await h.ctx(3).update(d=>{d.effects.create({target:1,kind:'poisoned'});});
  await h.registry.get('philosopher')!.hooks.onNight!(h.night());
  expect(h.ctx(2).self.status.drunk).toBe(false);
  await h.death.submit({target:{seat:1,alive:true},source:'test:demon' as never,sourceSeat:3,tags:['demon-ability']});
  expect(h.state.players[0]!.alive).toBe(false);
});

it('呆瓜仅在公开得知死亡后接受一次活人选择，邪恶目标使自身阵营落败',async()=>{
  const h=harness(['klutz','soldier','imp','mayor']);
  await h.ctx(3).kill({seat:1,alive:true}); h.state.phase='day';h.state.dayNumber=2;
  const claim={type:'custom' as const,tag:'klutz',text:'3'};
  await h.registry.get('klutz')!.hooks.onPublicClaim!(h.ctx(),{player:{seat:1,alive:false},claim});
  expect(h.ctx().state.klutz).toBeUndefined();
  recordGameEvent(h.state,{audience:{kind:'public'},event:{type:'life.announced',seat:1,alive:false}});
  await h.registry.get('klutz')!.hooks.onPublicClaim!(h.ctx(),{player:{seat:1,alive:false},claim});
  const verdict=await h.registry.get('klutz')!.hooks.winClaim!(h.ctx(),{trigger:'publicClaim',current:null});
  expect(verdict).toMatchObject({winner:'evil'});
});

it('镜像双子私密互认，并在二者存活时阻止善良获胜',async()=>{
  const h=harness(['eviltwin','soldier','imp','mayor'],[[2]]);
  await h.registry.get('eviltwin')!.hooks.onSetup!(h.ctx());
  await h.registry.get('eviltwin')!.hooks.onFirstNight!(h.night());
  expect(h.state.journal.entries.filter(e=>e.event.type==='information.received')).toHaveLength(2);
  expect(h.ctx().nightAwakened).toContain(1);
  expect(h.ctx().nightAwakened).not.toContain(2);
  expect(await h.registry.get('eviltwin')!.hooks.winCondition!(h.ctx(),{trigger:'death',current:{winner:'good',reason:'all-demons-dead'}})).toBe('defer');
  expect(await h.registry.get('eviltwin')!.hooks.winCondition!(h.ctx(),{trigger:'death',current:{winner:'evil',reason:'two-players-left'}})).toBeNull();
});

it('善良双子被处决即邪恶获胜，即使处决目标未死亡',async()=>{
  const h=harness(['eviltwin','soldier','imp','mayor'],[[2]]);
  await h.registry.get('eviltwin')!.hooks.onSetup!(h.ctx());
  h.state.phase='day'; await h.registry.get('eviltwin')!.hooks.onExecution!(h.ctx(),{player:{seat:2,alive:true}});
  expect(await h.registry.get('eviltwin')!.hooks.winClaim!(h.ctx(),{trigger:'execution',current:null})).toMatchObject({winner:'evil'});
});

it('麻脸巫婆创造的邪恶莽夫不能因自身能力转为善良，换角后旧限制清理',async()=>{
  const h=harness(['pithag','assassin','monk','imp'],[[2],'goon',[2],[2]]);
  await h.registry.get('pithag')!.hooks.onNight!(h.night());
  await h.ctx(3).choose.player({prompt:'选择保护目标',candidates:[{seat:2,alive:true}]});
  expect(h.ctx(2).self.alignment).toBe('evil');
  expect(h.ctx(3).self.status.drunk).toBe(true);
  await h.ctx(4).changeRole({seat:2,alive:true},'assassin');
  await h.ctx(4).changeRole({seat:2,alive:true},'goon');
  h.state.dayNumber=2;
  await h.ctx(3).choose.player({prompt:'选择保护目标',candidates:[{seat:2,alive:true}]});
  expect(h.ctx(2).self.alignment).toBe('good');
});

it('镜像双子初次唤醒中毒而未获互认，恢复后获知伙伴，伙伴换角时更新信息',async()=>{
  const h=harness(['eviltwin','soldier','imp','mayor'],[[2]]);
  await h.registry.get('eviltwin')!.hooks.onSetup!(h.ctx());
  let poison!:import('@ticktale/core').EffectId;
  await h.ctx(4).update(d=>{poison=d.effects.create({target:1,kind:'poisoned'});});
  await h.registry.get('eviltwin')!.hooks.onFirstNight!(h.night());
  expect(h.state.journal.entries.filter(e=>e.event.type==='information.received')).toHaveLength(0);
  await h.ctx(4).update(d=>d.effects.end(poison));
  expect(h.state.journal.entries.filter(e=>e.event.type==='information.received')).toHaveLength(2);
  await h.ctx(4).changeRole({seat:2,alive:true},'mayor');
  const message=h.state.journal.entries.filter(e=>e.event.type==='information.received'&&e.event.recipientSeat===1).at(-1)?.event;
  expect(message).toMatchObject({actualMessage:{type:'playerRole',player:{seat:2},role:'mayor'}});
});

it('获得酒鬼能力的哲学家复活后清理旧能力醉酒，恢复新的哲学家周期',async()=>{
  const h=harness(['philosopher','soldier','imp','mayor'],['drunk','tealady',[2]]);
  await h.run();
  const acquired = h.state.grantedAbilities!.find(grant => grant.role === 'drunk')!;
  expect(acquired).toBeDefined();
  expect(h.ctx().self.status.drunk).toBe(true);
  expect(h.ctx().abilityIsEffective({seat: 1, alive: true}, 'drunk')).toBe(false);
  expect(h.state.players[0]!.status.effects).toContainEqual(expect.objectContaining({kind: 'drunk', state: 'active', source: expect.objectContaining({instanceId: acquired.id})}));
  await h.ctx(3).kill({seat:1,alive:true});
  await h.ctx(4).revive({seat:1,alive:false});
  expect(h.ctx().self.status.drunk).toBe(false);
  expect(h.ctx().state.philosopher).toBeUndefined();
  expect(h.state.grantedAbilities).not.toContainEqual(expect.objectContaining({id: acquired.id}));
  expect(h.state.players[0]!.status.effects).not.toContainEqual(expect.objectContaining({kind: 'drunk', state: 'active', source: expect.objectContaining({instanceId: acquired.id})}));
});

it('新镜像双子从创建到首次行动一直中毒，恢复后仍建立配对并补互认',async()=>{
  const h=harness(['eviltwin','soldier','imp','mayor'],[[2]]);
  let poison!:import('@ticktale/core').EffectId;
  await h.ctx(4).update(d=>{poison=d.effects.create({target:1,kind:'poisoned'});});
  await h.registry.get('eviltwin')!.hooks.onSetup!(h.ctx());
  await h.registry.get('eviltwin')!.hooks.onFirstNight!(h.night());
  expect(h.ctx().state.evilTwin).toBeUndefined();
  await h.ctx(4).update(d=>d.effects.end(poison));
  expect(h.state.journal.entries.filter(e=>e.event.type==='information.received')).toHaveLength(2);
});
