import { describe, expect, it } from 'vitest';
import { gameInformationSchema, validateGameSetup, type DecisionGateway, type EffectId } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { createTestHost } from '../../core/test/production-test-host.js';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createCharacterRegistry, createOfficialRegistry } from '../src/registry.js';
import { characterSetupModifiers } from '../src/setup-modifiers.js';
import { recluse } from '../src/outsiders/recluse.js';

function harness(answers: unknown[], withRecluse = false) {
  const plugin = createOfficialRegistry().get('balloonist');
  expect(plugin, '气球驾驶员必须注册为完整角色').toBeDefined();
  const registry = createCharacterRegistry([plugin!,
    { id:'monk',team:'townsfolk',hooks:{} }, { id:'saint',team:'outsider',hooks:{} },
    { id:'poisoner',team:'minion',hooks:{} }, { id:'imp',team:'demon',hooks:{} }, recluse,
  ]);
  const state = testState('night',0,[testPlayer(1,{role:'balloonist'}),testPlayer(2,{role:'monk'}),
    testPlayer(3,{role:'imp',alignment:'evil'}),testPlayer(4,{role:'poisoner',alignment:'evil'}),testPlayer(5,{role:'saint',alive:false})]);
  if(withRecluse)state.players[1]!.role='recluse';
  const questions: unknown[] = [];
  const script = createStubDecisionGateway(answers);
  const gateway: DecisionGateway = { ...script, open(request) { questions.push(request.question); return script.open(request); } };
  const host = createTestHost(state,registry,gateway);
  const context = () => host.factory.buildNightContext({owner:state.players[0]!,role:'balloonist',nightNumber:state.dayNumber+1,
    night:{insert(){},suppress(){},suppressWake(){},awaken(){}}});
  const received = () => state.journal.entries.flatMap(entry=>entry.event.type==='information.received'?[entry.event.actualMessage]:[]);
  const run = async (ctx = context()) => { await (state.dayNumber===0?plugin!.hooks.onFirstNight!:plugin!.hooks.onNight!)(ctx);state.dayNumber++; };
  return {plugin:plugin!,registry,state,host,questions,context,received,run};
}

describe('Balloonist current rules',()=>{
  it('learns alternating registered types beyond four nights without revealing either type',async()=>{
    const h=harness([[2],[3],[4],[5],[2],[5]]);
    for(let i=0;i<6;i++)await h.run();
    expect(h.received()).toEqual([2,3,4,5,2,5].map(seat=>({type:'balloonistPlayer',player:{seat}})));
    expect(h.state.journal.entries.filter(e=>e.event.type==='information.received').every(e=>e.audience.kind==='seat'&&e.audience.seat===1)).toBe(true);
  });
  it.each([1,5])('may show self or a dead player on the first night (%s)',async seat=>{
    const h=harness([[seat]]);await h.run();expect(h.received()).toEqual([{type:'balloonistPlayer',player:{seat}}]);
  });
  it('rejects an unchanged type on the following healthy night',async()=>{
    const h=harness([[2],[1]]);await h.run();await expect(h.run()).rejects.toThrow();
    expect(h.received()).toHaveLength(1);
  });
  it('uses the previous player’s current type after a role change',async()=>{
    const h=harness([[2],[1]]);await h.run();h.state.players[1]!.role='saint';await h.run();
    expect(h.received().at(-1)).toEqual({type:'balloonistPlayer',player:{seat:1}});
  });
  it('remembers a poisoned notification and resumes relative to that player on recovery',async()=>{
    const h=harness([[2],[1],[3]]);await h.run();
    let poison!: EffectId;await h.host.factory.buildContext(h.state.players[0]!).update(d=>{poison=d.effects.create({target:1,kind:'poisoned'});});
    await h.run();await h.host.factory.buildContext(h.state.players[0]!).update(d=>{d.effects.end(poison);});
    await h.run();expect(h.received()).toHaveLength(3);
    expect(h.state.journal.entries.filter(e=>e.event.type==='action.resolved').map(e=>e.event.type==='action.resolved'?e.event.outcome:'')).toEqual(['effective','ineffective','effective']);
  });
  it('uses registration results for the shown player rather than its true role',async()=>{
    const h=harness([[2],[1]]);
    const ctx=h.context(),identity=ctx.registration.identity;
    await h.run({...ctx,registration:{...ctx.registration,identity:async(player,reading,purpose)=>{
      const seen=await identity(player,reading,purpose);return player.seat===2?{...seen,role:'poisoner',team:'minion'}:seen;
    }}});
    const next=h.context(),nextIdentity=next.registration.identity;
    await h.run({...next,registration:{...next.registration,identity:async(player,reading,purpose)=>{
      const seen=await nextIdentity(player,reading,purpose);return player.seat===2?{...seen,role:'poisoner',team:'minion'}:seen;
    }}});
    expect(h.received()).toHaveLength(2);
  });
  it('Vortox permits the first notification and then requires the same type, even while poisoned',async()=>{
    const h=harness([[2],[1]]);
    await h.run({...h.context(),informationPolicy:{falseTownsfolk:true}});
    await h.host.factory.buildContext(h.state.players[0]!).update(d=>{d.effects.create({target:1,kind:'poisoned'});});
    await h.run({...h.context(),informationPolicy:{falseTownsfolk:true}});
    expect(h.received()).toHaveLength(2);
  });
  it('does not grant an extra wake to a dead or inactive owner',async()=>{
    const h=harness([]);h.state.players[0]!.alive=false;await h.run();expect(h.questions).toEqual([]);
    h.state.players[0]!.alive=true;const ctx=h.context();await h.run({...ctx,ability:{...ctx.ability,active:false}});expect(h.questions).toEqual([]);
  });
  it('clears the previous notification when the ability is lost',async()=>{
    const h=harness([[2],[1]]);await h.run();await h.plugin.hooks.onAbilityLost!(h.host.factory.buildContext(h.state.players[0]!),{reason:'death'});
    await h.run();expect(h.received()).toHaveLength(2);
  });
  it('permits consecutive notifications of the same Recluse using separate real registration decisions',async()=>{
    const h=harness([[2],{role:'recluse',team:'outsider'},{role:'imp',team:'demon'},[2]],true);
    await h.run();await h.run();
    expect(h.received()).toEqual([{type:'balloonistPlayer',player:{seat:2}},{type:'balloonistPlayer',player:{seat:2}}]);
    expect(h.questions.filter(q=>(q as {type:string}).type==='registerPlayer')).toHaveLength(2);
    const prompts=h.questions.filter(q=>(q as {type:string}).type==='registerPlayer').map(q=>(q as {prompt:string}).prompt);
    expect(prompts[0]).toContain('上次告知');expect(prompts[1]).toContain('本次候选');
  });
  it('can repeat the same Recluse under Vortox using the previous player’s approved registration',async()=>{
    const h=harness([[2],{role:'imp',team:'demon'},[2]],true);
    await h.run({...h.context(),informationPolicy:{falseTownsfolk:true}});
    await h.run({...h.context(),informationPolicy:{falseTownsfolk:true}});
    expect(h.received()).toEqual([{type:'balloonistPlayer',player:{seat:2}},{type:'balloonistPlayer',player:{seat:2}}]);
    expect(h.questions.filter(q=>(q as {type:string}).type==='registerPlayer')).toHaveLength(1);
  });
  it.each(['poison','vortox'])('records a truthful alternative when %s delivers a definite type violation',async cause=>{
    const h=harness([[2],[2]]);await h.run();
    if(cause==='poison')await h.host.factory.buildContext(h.state.players[0]!).update(d=>{d.effects.create({target:1,kind:'poisoned'});});
    await h.run(cause==='vortox'?{...h.context(),informationPolicy:{falseTownsfolk:true}}:h.context());
    const resolution=h.host.factory.buildContext(h.state.players[0]!).history.resolutions.at(-1)!;
    expect(resolution.referenceMessage).toEqual({type:'balloonistPlayer',player:{seat:3}});
    expect(resolution.actualMessage).toEqual({type:'balloonistPlayer',player:{seat:2}});
  });
  it('accepts only seat information in the private receipt',()=>{
    expect(gameInformationSchema.safeParse({type:'balloonistPlayer',player:{seat:2}}).success).toBe(true);
    expect(gameInformationSchema.safeParse({type:'balloonistPlayer',player:{seat:2},team:'demon'}).success).toBe(false);
  });
});

it.each([0,1])('supports the explicitly selected +%s Outsider setup',choice=>{
  const registry=createCharacterRegistry([{id:'balloonist',team:'townsfolk',hooks:{},setup:characterSetupModifiers.balloonist},
    ...Array.from({length:4},(_,i)=>({id:'town'+i,team:'townsfolk' as const,hooks:{}})),
    {id:'saint',team:'outsider',hooks:{}},{id:'poisoner',team:'minion',hooks:{}},{id:'imp',team:'demon',hooks:{}}]);
  const roles=['balloonist',...Array.from({length:4-choice},(_,i)=>'town'+i),...(choice?['saint']:[]),'poisoner','imp'];
  const result=validateGameSetup({players:roles.map((role,i)=>({seat:i+1,role,alignment:i<5?'good' as const:'evil' as const})),scriptRoles:registry.all().map(r=>r.id),outsiderChoices:new Map([[1,choice]])},registry);
  expect(result.issues).toEqual([]);
});
