import {expect, it} from 'vitest';
import {createContextFactory,createDeathResolver,createDayBus,createInteractionRegistry,createNightScheduler,runNight,evaluateWinCondition,baseWinVerdict,journalEntriesFor,type CharacterPlugin,type PluginState,type GrantedAbility,type InteractionRule} from '@ticktale/core';
import {createStubDecisionGateway} from '@ticktale/core/testing';
import {makeRegistry,testPlayer,testState} from '../../core/test/night-test-kit.js';
import {executeSeat} from '../../core/src/day/execution.js';
import {poppyGrower} from '../src/townsfolk/poppy-grower.js';

async function role(kind:'legion'|'lil-monsta'|'summoner'): Promise<CharacterPlugin> {
  const mod=await import(kind==='summoner'?'../src/minions/summoner.js':kind==='legion'?'../src/demons/legion.js':'../src/demons/lil-monsta.js').catch(()=>undefined);
  const plugin=mod?.[kind==='lil-monsta'?'lilMonsta':kind];
  expect(plugin).toBeDefined(); return plugin!;
}
function fixture(plugins:CharacterPlugin[], selected:string[], answers:unknown[]=[], day=1, interactions:readonly InteractionRule[]=[]) {
  const registry=Object.assign(makeRegistry([...['good-a','good-b','good-c'].map(id=>({id,team:'townsfolk' as const,hooks:{}})),{id:'minion-a',team:'minion' as const,hooks:{}},{id:'minion-b',team:'minion' as const,hooks:{}},...plugins]),{interactions:createInteractionRegistry(interactions,'phase4c')});
  const state=testState('night',day,selected.map((id,index)=>testPlayer(index+1,{role:id,alignment:registry.get(id)?.team==='demon'||registry.get(id)?.team==='minion'?'evil':'good'})));
  let factory!:ReturnType<typeof createContextFactory>;
  let scheduler:ReturnType<typeof createNightScheduler>|undefined;
  const resolver=createDeathResolver(state,{registry,buildContext:player=>factory.buildContext(player),buildGrantedContext:grant=>factory.buildGrantedContext!(grant)});
  factory=createContextFactory({state,registry,gateway:createStubDecisionGateway(answers,{autoConfirm:true}),deathResolver:resolver,pluginStates:new Map<number,PluginState>(state.players.map(player=>[player.seat,{}])),random:{next:()=>0,int:min=>min,pick:items=>items[0]!,shuffle:items=>items},scriptRoles:registry.all().map(plugin=>plugin.id),activeNightControl:(seat,id,grant)=>scheduler?.controlFor(seat,id,grant)});
  const night=async()=>{scheduler=createNightScheduler(state,registry);await runNight(state,{registry,scheduler,buildContext:req=>factory.buildNightContext(req)});};
  const bound=(seat=1)=>{scheduler??=createNightScheduler(state,registry);const owner=state.players[seat-1]!;return factory.buildNightContext({owner,role:owner.role,nightNumber:day+1,night:scheduler.controlFor(owner.seat,owner.role)});};
  const virtual=(plugin:CharacterPlugin)=>{const grant:GrantedAbility={id:'virtual' as never,seat:0,role:plugin.id,mode:'actual',statePath:['virtual'],impairmentMode:'none'};state.grantedAbilities=[grant];return Object.assign(factory.buildGrantedContext!(grant),{nightNumber:day+1});};
  return {registry,state,factory,resolver,night,bound,virtual,ctx:(seat=1)=>factory.buildContext(state.players[seat-1]!)};
}

it('Legion shares one real nighttime death decision across all copies',async()=>{
  const legion=await role('legion');
  const f=fixture([legion],['legion','legion','legion','good-a','good-b'],[[4]]);
  await f.night();
  expect(f.state.players.filter(player=>!player.alive).map(player=>player.seat)).toEqual([4]);
  expect(f.state.journal.entries.filter(entry=>entry.event.type==='action.started'&&entry.event.role==='legion'&&entry.event.abilityKey==='kill')).toHaveLength(1);
});
it('Legion invalidates pure evil positive ballots but accepts a real good vote',async()=>{
  const f=fixture([await role('legion')],['legion','legion','legion','good-a','good-b']);
  const bus=createDayBus(f.state,{registry:f.registry,...f.factory});
  const draft={nominator:{seat:4,alive:true},nominee:{seat:1,alive:true},ballots:[{voter:{seat:1,alive:true},votes:1},{voter:{seat:2,alive:true},votes:1}],threshold:3};
  expect(await bus.settleVotes(draft)).toBe(true);
  expect(await bus.settleVotes({...draft,ballots:[...draft.ballots,{voter:{seat:4,alive:true},votes:1}]})).toBe(false);
});
it('Lil Monsta includes dead Minions in the shared choice and leaves the holder role intact',async()=>{
  const plugin=await role('lil-monsta');
  const f=fixture([plugin],['good-a','good-b','good-c','minion-a','minion-b'],[[2],[2]],0);
  f.state.players[4]!.alive=false;
  const grant:GrantedAbility={id:'virtual' as never,seat:0,role:plugin.id,mode:'actual',statePath:['virtual'],impairmentMode:'none'};
  f.state.grantedAbilities=[grant];
  await plugin.hooks.onFirstNight!(Object.assign(f.factory.buildGrantedContext!(grant),{nightNumber:1}));
  expect(f.state.demonHolderSeat).toBe(2);
  expect(f.state.players[1]).toMatchObject({role:'good-b',alignment:'good'});
  const participants=f.state.journal.entries.flatMap(entry=>entry.event.type==='group-choice.resolved'?[entry.event.seat]:[]);
  expect(participants).toEqual([4,5]);
  f.state.players[1]!.alive=false;
  expect(baseWinVerdict(f.state,f.registry)).toEqual({winner:'good',reason:'all-demons-dead'});
});
it('召唤师在小剧本中只获得一次剩余的单个伪装',async()=>{
  const summoner=await role('summoner');
  const f=fixture([summoner,{id:'spare',team:'townsfolk',hooks:{}}],['summoner','good-a','good-b','good-c','minion-a'],[['spare']],0);
  await summoner.hooks.onFirstNight!(f.bound());
  await summoner.hooks.onFirstNight!(f.bound());
  const messages=f.state.journal.entries.flatMap(entry=>entry.event.type==='information.received'?[entry.event.actualMessage]:[]);
  expect(messages).toEqual([{type:'demonBluffs',bluffs:['spare']}]);
});
it('Summoner creates an evil Demon on night three and its new role acts that night',async()=>{
  const summoner=await role('summoner');
  const demon:CharacterPlugin={id:'test-demon',team:'demon',order:170,hooks:{onNight:async ctx=>{await ctx.kill({seat:3,alive:true});}}};
  const f=fixture([summoner,demon],['summoner','good-a','good-b','good-c','minion-a'],[{seats:[2],role:'test-demon'}],2);
  await f.night();
  expect(f.state.players[1]).toMatchObject({role:'test-demon',alignment:'evil'});
  expect(f.state.players[2]!.alive).toBe(false);
  expect((await evaluateWinCondition(f.state,{registry:f.registry,...f.factory},{trigger:'dawn',base:baseWinVerdict(f.state,f.registry)})).verdict).toBeNull();
});
it('Summoner death before summoning produces a plugin-owned good verdict',async()=>{
  const f=fixture([await role('summoner')],['summoner','good-a','good-b','good-c','minion-a'],[],0);
  await f.resolver.submit({target:{seat:1,alive:true},source:'test' as never,sourceSeat:null,tags:[]});
  expect((await evaluateWinCondition(f.state,{registry:f.registry,...f.factory},{trigger:'death',base:baseWinVerdict(f.state,f.registry)})).verdict).toEqual({winner:'good',reason:'summoner-failed'});
});

it('Poppy Grower asks Minions privately one at a time and stops when one agrees',async()=>{
  const plugin=await role('lil-monsta');const {lilMonstaPoppyGrower}=await import('../src/interactions/lil-monsta/poppy-grower.js');
  const f=fixture([plugin,poppyGrower],['poppygrower','good-a','good-b','minion-a','minion-b'],['no','yes'],0,[lilMonstaPoppyGrower]);
  await plugin.hooks.onFirstNight!(f.virtual(plugin));
  expect(f.state.demonHolderSeat).toBe(5);
  expect(f.state.journal.entries.flatMap(entry=>entry.event.type==='group-choice.resolved'?[entry.event.seat]:[])).toEqual([4,5]);
});
it('Scarlet Woman permanently takes the token at five living players',async()=>{
  const plugin=await role('lil-monsta');const {lilMonstaScarletWoman}=await import('../src/interactions/lil-monsta/succession.js').catch(()=>({lilMonstaScarletWoman:undefined}));
  const {scarletWoman}=await import('../src/minions/scarlet-woman.js');
  expect(lilMonstaScarletWoman).toBeDefined();
  const f=fixture([plugin,scarletWoman],['good-a','good-b','good-c','scarlet-woman','minion-a'],[],0,[lilMonstaScarletWoman!]);
  f.virtual(plugin);f.state.demonHolderSeat=1;
  await f.resolver.submit({target:{seat:1,alive:true},source:'test' as never,sourceSeat:null,tags:[]});
  expect(f.state.demonHolderSeat).toBe(4);
  expect(f.state.players[3]!.role).toBe('scarlet-woman');
  await plugin.hooks.onFirstNight!(Object.assign(f.factory.buildGrantedContext!(f.state.grantedAbilities![0]!),{nightNumber:1}));
  expect(f.state.demonHolderSeat).toBe(4);
});
it('Engineer creation converts every evil player into Legion',async()=>{
  const {engineerInteractions}=await import('../src/interactions/engineer/index.js');
  const legion=await role('legion');
  const f=fixture([legion,{id:'engineer',team:'townsfolk',hooks:{}},{id:'test-demon',team:'demon',hooks:{}}],['engineer','minion-a','test-demon','good-a','good-b'],[],1,engineerInteractions);
  await f.ctx().changeRole({seat:3,alive:true},'legion');
  expect(f.state.players.slice(1,3).map(player=>player.role)).toEqual(['legion','legion']);
});
it('Summoner offers Pukka on the second night',async()=>{
  const {summonerPukka}=await import('../src/interactions/summoner/ability-policy.js');
  const summoner=await role('summoner');const f=fixture([summoner,{id:'pukka',team:'demon',hooks:{}}],['summoner','good-a','good-b','good-c','minion-a'],['pukka',[2]],1,[summonerPukka]);
  await summoner.hooks.onNight!(f.bound());
  expect(f.state.players[1]).toMatchObject({role:'pukka',alignment:'evil'});
});
it('Courtier incapacity transfers Summoner to a persistent storyteller ability',async()=>{
  const {summonerCourtier}=await import('../src/interactions/summoner/ability-policy.js');
  const f=fixture([await role('summoner'),{id:'courtier',team:'townsfolk',hooks:{}},{id:'test-demon',team:'demon',hooks:{}}],['summoner','good-a','good-b','courtier','minion-a'],[[2],'test-demon'],0,[summonerCourtier]);
  await f.ctx(4).update(draft=>{draft.effects.create({target:1,kind:'drunk'});});
  expect((await evaluateWinCondition(f.state,{registry:f.registry,...f.factory},{trigger:'dawn'})).verdict).toBeNull();
  expect(f.state.grantedAbilities).toMatchObject([{seat:0,role:'summoner',impairmentMode:'none'}]);
  f.state.dayNumber=2;await f.night();
  expect(f.state.players[1]).toMatchObject({role:'test-demon',alignment:'evil'});
});
it('dead Zombuul summons are alive internally but already spent their first death',async()=>{
  const {summonerZombuul}=await import('../src/interactions/summoner/ability-policy.js');const {zombuul}=await import('../src/demons/zombuul.js');
  const f=fixture([await role('summoner'),zombuul],['summoner','good-a','good-b','good-c','minion-a'],[],2,[summonerZombuul]);f.state.players[1]!.alive=false;
  await f.ctx().changeRole({seat:2,alive:false},'zombuul');
  expect(f.state.players[1]!.alive).toBe(true);
  expect(f.ctx(2).state.usesRemaining?.zombuul).toBe(0);
  expect(f.ctx().players.find(player=>player.seat===2)).toMatchObject({actualAlive:true,alive:false});
  await f.ctx().kill({seat:2,alive:false});
  expect(f.state.players[1]!.alive).toBe(false);
});

it('Magician makes Legion recognize in separate groups without revealing the Magician',async()=>{
  const legion=await role('legion');const {magicianLegion}=await import('../src/interactions/magician/legion.js');
  const f=fixture([legion,{id:'magician',team:'townsfolk',hooks:{}}],['legion','legion','legion','magician','good-a'],[[1],[2,3]],0,[magicianLegion]);
  await f.night();
  const messages=f.state.journal.entries.flatMap(entry=>entry.event.type==='information.received'?[entry.event.actualMessage]:[]);
  expect(messages.filter(message=>message.type==='alignmentPlayers')).toEqual(Array.from({length:3},()=>({type:'alignmentPlayers',alignment:'good',players:[{seat:5}]})));
  expect(messages.filter(message=>message.type==='teamRecognition')).toEqual([
    {type:'teamRecognition',groupRole:'legion',audience:'demon',demons:[{seat:1}],minions:[]},
    {type:'teamRecognition',groupRole:'legion',audience:'demon',demons:[{seat:2},{seat:3}],minions:[]},
    {type:'teamRecognition',groupRole:'legion',audience:'demon',demons:[{seat:2},{seat:3}],minions:[]},
  ]);
});
it('starting Legion disables Engineer and Hatter and privately tells Engineer',async()=>{
  const legion=await role('legion');const {engineerInteractions}=await import('../src/interactions/engineer/index.js');const {hatterInteractions}=await import('../src/interactions/hatter/index.js');
  const f=fixture([legion,{id:'engineer',team:'townsfolk',hooks:{}},{id:'hatter',team:'outsider',hooks:{}}],['legion','legion','legion','legion','engineer','hatter','good-a'],[],0,[...engineerInteractions,...hatterInteractions]);
  await legion.hooks.onSetup!(f.ctx());
  expect(f.ctx(5).ability.active).toBe(false);expect(f.ctx(6).ability.active).toBe(false);
  expect(f.state.journal.entries.filter(entry=>entry.event.type==='information.received'&&entry.event.recipientSeat===5).map(entry=>entry.event)).toMatchObject([{actualMessage:{type:'roleInPlay',role:'legion'}}]);
});
it('executed Legion keeps its living copies sober through the Minstrel drunkenness',async()=>{
  const legion=await role('legion');const {minstrel}=await import('../src/townsfolk/minstrel.js');const {legionMinstrel}=await import('../src/interactions/legion/shared-policy.js');
  const f=fixture([legion,minstrel],['legion','legion','minstrel','good-a','good-b'],[false,{team:'minion'}],1,[legionMinstrel]);f.state.phase='day';
  await f.resolver.submit({target:{seat:1,alive:true},source:'test' as never,sourceSeat:null,tags:['execution']});
  expect(f.ctx(2).self.status.drunk).toBe(false);expect(f.ctx(4).self.status.drunk).toBe(true);
});
it('Preacher cannot silence Legion and may receive its identity',async()=>{
  const legion=await role('legion');const {preacher}=await import('../src/townsfolk/preacher.js');const {preacherInteractions}=await import('../src/interactions/preacher/index.js');
  const f=fixture([legion,preacher],['legion','legion','legion','preacher','good-a'],[[1],true],1,preacherInteractions);
  await preacher.hooks.onNight!(f.bound(4));
  expect(f.ctx().ability.active).toBe(true);
  expect(f.state.journal.entries.filter(entry=>entry.event.type==='information.received'&&entry.event.recipientSeat===4).map(entry=>entry.event)).toMatchObject([{actualMessage:{type:'playerRole',player:{seat:1},role:'legion'}}]);
});
it('Politician can register evil to Legion without changing actual alignment',async()=>{
  const legion=await role('legion');const {politician}=await import('../src/outsiders/politician.js');const {politicianInteractions}=await import('../src/interactions/politician/index.js');
  const f=fixture([legion,politician],['legion','politician','good-a','good-b','good-c'],[],1,politicianInteractions);
  const plan=await f.ctx().registration.prepare([{player:{seat:2,alive:true},reading:'alignment'}]);
  expect(plan.queries[0]!.candidates.map(identity=>identity.alignment)).toEqual(['good','evil']);expect(f.state.players[1]!.alignment).toBe('good');
});
it('Hatter choosing Lil Monsta becomes a Minion while a seat-zero ability holds the token',async()=>{
  const {hatterInteractions}=await import('../src/interactions/hatter/index.js');
  const f=fixture([await role('lil-monsta'),{id:'hatter',team:'outsider',hooks:{}},{id:'test-demon',team:'demon',hooks:{}}],['hatter','test-demon','good-a','good-b','minion-a'],['minion-b'],1,hatterInteractions);
  await f.ctx().changeRole({seat:2,alive:true},'lil-monsta');
  expect(f.state.players[1]!.role).toBe('minion-b');expect(f.state.demonHolderSeat).toBe(2);expect(f.state.grantedAbilities).toMatchObject([{seat:0,role:'lil-monsta'}]);
});
it('Summoner registers as Demon to Clockmaker without changing its actual category',async()=>{
  const {summonerClockmaker}=await import('../src/interactions/summoner/ability-policy.js');
  const f=fixture([await role('summoner'),{id:'clockmaker',team:'townsfolk',hooks:{}}],['summoner','clockmaker','good-a','good-b','minion-a'],[],0,[summonerClockmaker]);
  const plan=await f.ctx(2).registration.prepare([{player:{seat:1,alive:true},reading:'role'}]);
  expect(plan.queries[0]!.candidates).toMatchObject([{role:'summoner',team:'demon'}]);expect(f.registry.get('summoner')!.team).toBe('minion');
});
it('summoned Lord of Typhon converts the other neighbor into an evil Minion',async()=>{
  const {lordOfTyphonInteractions}=await import('../src/interactions/lord-of-typhon/index.js');
  const f=fixture([await role('summoner'),{id:'lordoftyphon',team:'demon',hooks:{}}],['summoner','good-a','good-b','good-c','minion-a'],['minion-b'],2,lordOfTyphonInteractions);
  await f.ctx().changeRole({seat:2,alive:true},'lordoftyphon');
  expect(f.state.players[2]).toMatchObject({role:'minion-b',alignment:'evil'});
});
it('Alchemist Summoner receives no bluffs and its early death makes evil win',async()=>{
  const summoner=await role('summoner');const {alchemistGrantInteractions}=await import('../src/interactions/alchemist/rules.js');
  const f=fixture([summoner,{id:'alchemist',team:'townsfolk',hooks:{}}],['alchemist','good-a','good-b','good-c','minion-a'],[],0,alchemistGrantInteractions);
  const grant=await f.ctx().grantAbility!({role:'summoner',persistAfterGranterDeath:true});
  await summoner.hooks.onFirstNight!(Object.assign(f.factory.buildGrantedContext!(grant),{nightNumber:1}));
  expect(f.state.journal.entries.some(entry=>entry.event.type==='information.received'&&entry.event.actualMessage.type==='demonBluffs')).toBe(false);
  await f.resolver.submit({target:{seat:1,alive:true},source:'test' as never,sourceSeat:null,tags:[]});
  expect((await evaluateWinCondition(f.state,{registry:f.registry,...f.factory},{trigger:'death'})).verdict).toEqual({winner:'evil',reason:'summoner-failed'});
});
it.each(['hatter','kazali','pithag'])('Summoner activates arbitrary deaths when %s is on the script and it creates a second living Demon',async partner=>{
  const {hatterInteractions}=await import('../src/interactions/hatter/index.js');const {kazaliInteractions}=await import('../src/interactions/kazali/index.js');const {summonerPitHag}=await import('../src/interactions/summoner/ability-policy.js');
  const f=fixture([await role('summoner'),{id:'old-demon',team:'demon',hooks:{}},{id:'new-demon',team:'demon',hooks:{}},{id:partner,team:partner==='hatter'?'outsider':'minion',hooks:{}}],['summoner','old-demon','good-a','good-b',partner],[[3],'new-demon'],2,[...hatterInteractions,...kazaliInteractions,summonerPitHag]);
  await f.registry.get('summoner')!.hooks.onNight!(f.bound());expect(f.state.arbitraryDeathNight).toBe(3);
});

it('同夜召唤和麻脸巫婆造魔只选一次额外死亡，两个恶魔各自的击杀仍可分别裁定', async () => {
  const {summonerPitHag} = await import('../src/interactions/summoner/ability-policy.js');
  const {pitHag} = await import('../src/minions/pit-hag.js');
  const demon = (id: string, order: number, seat: number): CharacterPlugin => ({
    id, team: 'demon', order, hooks: {onNight: async ctx => {
      await ctx.kill({seat, alive:true}, {tags:['demon-ability']});
    }},
  });
  const f = fixture([await role('summoner'), pitHag, demon('old', 160, 6), demon('new', 170, 7),
    {id:'third',team:'demon',hooks:{}}], ['summoner','old','good-a','pithag','good-b','good-c','good-a'],
    [[3],'new',[4],'third',[5],false,true],2,[summonerPitHag]);
  await f.night();
  expect(f.state.journal.entries.flatMap(({event}) => event.type === 'death.resolved' ? [event] : [])).toMatchObject([
    {seat:5, outcome:'killed', sourceSeat:1, tags:[]},
    {seat:6, outcome:'prevented', sourceSeat:2, preventedBy:[{seat:1,role:'summoner'}]},
    {seat:7, outcome:'killed', sourceSeat:3, tags:['demon-ability']},
  ]);
});

it('living Magician makes the storyteller choose the Lil Monsta Minion keeper',async()=>{
  const plugin=await role('lil-monsta');const {lilMonstaMagician}=await import('../src/interactions/lil-monsta/magician.js');
  const f=fixture([plugin,{id:'magician',team:'townsfolk',hooks:{}}],['magician','good-a','good-b','minion-a','minion-b'],[[5]],0,[lilMonstaMagician]);
  await plugin.hooks.onFirstNight!(f.virtual(plugin));expect(f.state.demonHolderSeat).toBe(5);
  expect(f.state.journal.entries.some(entry=>entry.event.type==='group-choice.resolved')).toBe(false);
});
it.each(['psychopath','vizier'])('the %s token holder dies by real execution despite its own protection',async name=>{
  const plugin=await role('lil-monsta');const mod=await import(name==='vizier'?'../src/minions/vizier.js':'../src/minions/psychopath.js');const protectedRole=mod[name] as CharacterPlugin;
  const {vizierUnavailable}=await import('../src/interactions/vizier/protection.js');const {lilMonstaPsychopath}=await import('../src/interactions/lil-monsta/succession.js');
  const f=fixture([plugin,protectedRole],['good-a',name,'good-b','good-c','minion-a'],[],1,[...vizierUnavailable,lilMonstaPsychopath]);f.state.phase='day';f.virtual(plugin);f.state.demonHolderSeat=2;
  const outcome=await executeSeat(f.state,2,{registry:f.registry,bus:createDayBus(f.state,{registry:f.registry,...f.factory}),deathResolver:f.resolver},1);
  expect(outcome.died).toBe(true);expect(baseWinVerdict(f.state,f.registry)).toEqual({winner:'good',reason:'all-demons-dead'});
});
it('Poppy Grower makes Summoner choose only the Demon role',async()=>{
  const summoner=await role('summoner');const {summonerPoppyGrower}=await import('../src/interactions/summoner/poppy-grower.js');
  const f=fixture([summoner,poppyGrower,{id:'test-demon',team:'demon',hooks:{}}],['summoner','good-a','good-b','poppygrower','minion-a'],[[2],'test-demon'],2,[summonerPoppyGrower]);
  await summoner.hooks.onNight!(f.bound());
  expect(f.state.players[1]).toMatchObject({role:'test-demon',alignment:'evil'});
  expect(f.state.journal.entries.flatMap(entry=>entry.event.type==='choice.made'&&entry.event.chooserSeat===1?[entry.event.choiceKind]:[])).toEqual(['role']);
});
it('Alchemist Summoner chooses only a role while the storyteller chooses its recipient',async()=>{
  const summoner=await role('summoner');const {alchemistGrantInteractions}=await import('../src/interactions/alchemist/rules.js');
  const f=fixture([summoner,{id:'alchemist',team:'townsfolk',hooks:{}},{id:'test-demon',team:'demon',hooks:{}}],['alchemist','good-a','good-b','good-c','minion-a'],[[2],'test-demon'],2,alchemistGrantInteractions);
  const grant=await f.ctx().grantAbility!({role:'summoner',persistAfterGranterDeath:true});
  await summoner.hooks.onNight!(Object.assign(f.factory.buildGrantedContext!(grant),{nightNumber:3}));
  expect(f.state.players[1]).toMatchObject({role:'test-demon',alignment:'evil'});
  expect(f.state.journal.entries.flatMap(entry=>entry.event.type==='choice.made'&&entry.event.chooserSeat===1?[entry.event.choiceKind]:[])).toEqual(['role']);
});
it('Preacher suppression delegates the unfulfilled Summoner to the storyteller',async()=>{
  const {preacherInteractions}=await import('../src/interactions/preacher/index.js');
  const f=fixture([await role('summoner'),{id:'preacher',team:'townsfolk',hooks:{}},{id:'test-demon',team:'demon',hooks:{}}],['summoner','good-a','good-b','preacher','minion-a'],[[2],'test-demon'],0,preacherInteractions);
  await f.ctx(4).silenceAbility({seat:1,alive:true});
  expect((await evaluateWinCondition(f.state,{registry:f.registry,...f.factory},{trigger:'dawn'})).verdict).toBeNull();
  f.state.dayNumber=2;await f.night();expect(f.state.players[1]).toMatchObject({role:'test-demon',alignment:'evil'});
});
it('Engineer removing a living unfulfilled Summoner preserves its night-three creation',async()=>{
  const {engineerInteractions}=await import('../src/interactions/engineer/index.js');
  const f=fixture([await role('summoner'),{id:'engineer',team:'townsfolk',hooks:{}},{id:'test-demon',team:'demon',hooks:{}}],['engineer','summoner','good-a','good-b','minion-a'],[[3],'test-demon'],1,engineerInteractions);
  await f.ctx().changeRole({seat:2,alive:true},'minion-b');
  f.state.dayNumber=2;await f.night();expect(f.state.players[2]).toMatchObject({role:'test-demon',alignment:'evil'});
});

it('Courtier takeover expires on the living Summoner recovery and does not mask its later death',async()=>{
  const {summonerCourtier}=await import('../src/interactions/summoner/ability-policy.js');
  const f=fixture([await role('summoner'),{id:'courtier',team:'townsfolk',hooks:{}}],['summoner','good-a','good-b','courtier','minion-a'],[],0,[summonerCourtier]);
  let effect:import('@ticktale/core').EffectId|undefined;await f.ctx(4).update(draft=>{effect=draft.effects.create({target:1,kind:'drunk'});});
  await evaluateWinCondition(f.state,{registry:f.registry,...f.factory},{trigger:'dawn'});
  await f.ctx(4).update(draft=>{draft.effects.end(effect!);});
  await evaluateWinCondition(f.state,{registry:f.registry,...f.factory},{trigger:'dawn'});
  expect(f.state.grantedAbilities??[]).toEqual([]);
  await f.resolver.submit({target:{seat:1,alive:true},source:'test' as never,sourceSeat:null,tags:[]});
  expect((await evaluateWinCondition(f.state,{registry:f.registry,...f.factory},{trigger:'death'})).verdict).toEqual({winner:'good',reason:'summoner-failed'});
});
it('the temporary Courtier takeover ends when its original Summoner dies',async()=>{
  const {summonerCourtier}=await import('../src/interactions/summoner/ability-policy.js');
  const f=fixture([await role('summoner'),{id:'courtier',team:'townsfolk',hooks:{}}],['summoner','good-a','good-b','courtier','minion-a'],[],0,[summonerCourtier]);
  await f.ctx(4).update(draft=>{draft.effects.create({target:1,kind:'drunk'});});
  await evaluateWinCondition(f.state,{registry:f.registry,...f.factory},{trigger:'dawn'});
  await f.resolver.submit({target:{seat:1,alive:true},source:'test' as never,sourceSeat:null,tags:[]});
  expect((await evaluateWinCondition(f.state,{registry:f.registry,...f.factory},{trigger:'death'})).verdict).toEqual({winner:'good',reason:'summoner-failed'});
  expect(f.state.grantedAbilities??[]).toEqual([]);
});

it('Investigator can consume Legion composite registration in its real information plan',async()=>{
  const {investigator}=await import('../src/townsfolk/investigator.js');
  const f=fixture([await role('legion'),investigator],['investigator','legion','legion','good-a','good-b'],[{type:'twoPlayersOneRole',players:[{seat:2},{seat:4}],role:'legion'}],0);
  await investigator.hooks.onFirstNight!(f.bound());
  expect(f.state.journal.entries.flatMap(entry=>entry.event.type==='information.received'?[entry.event.actualMessage]:[])).toContainEqual({type:'twoPlayersOneRole',players:[{seat:2},{seat:4}],role:'legion'});
});
it('Summoner creates the virtual Demon while preserving the recipient spent ability and source effects',async()=>{
  const summoner=await role('summoner');const lilMonsta=await role('lil-monsta');
  const f=fixture([summoner,lilMonsta],['summoner','good-a','good-b','good-c','minion-a'],[[2],'lil-monsta'],2);
  const original=f.ctx(2).ability.instanceId;let effect:import('@ticktale/core').EffectId|undefined;
  await f.ctx(2).update(draft=>{draft.state.usesRemaining={spent:0};effect=draft.effects.create({target:3,kind:'poisoned'});});
  await summoner.hooks.onNight!(f.bound());
  expect(f.state.players[1]).toMatchObject({role:'good-a',alignment:'evil'});expect(f.ctx(2).ability.instanceId).toBe(original);expect(f.ctx(2).state.usesRemaining?.spent).toBe(0);
  expect(f.ctx(3).effectsFor({seat:3,alive:true}).find(value=>value.id===effect)?.state).toBe('active');
  expect(f.state.demonHolderSeat).toBe(2);expect(f.state.grantedAbilities).toMatchObject([{seat:0,role:'lil-monsta',impairmentMode:'none'}]);
});
it.each(['engineer','pithag'])('%s creates a token without cycling the recipient through a physical Lil Monsta role',async source=>{
  const mod=await import(source==='engineer'?'../src/townsfolk/engineer.js':'../src/minions/pit-hag.js');const caller=source==='engineer'?mod.engineer:mod.pitHag;
  const f=fixture([await role('lil-monsta'),caller,{id:'old-demon',team:'demon',hooks:{}}],[source,'old-demon','good-a','good-b','minion-a'],source==='engineer'?['lil-monsta']:[[2],'lil-monsta'],1);
  await caller.hooks.onNight!(f.bound());
  expect(f.state.players[1]!.role).toBe('old-demon');expect(f.state.demonHolderSeat).toBe(2);
  expect(f.state.journal.entries.some(entry=>entry.event.type==='identity.changed'&&(entry.event.before==='lil-monsta'||entry.event.after==='lil-monsta'))).toBe(false);
});
it('a rejected virtual-role batch creates no token or grant and never closes the old ability',async()=>{
  const {hatterInteractions}=await import('../src/interactions/hatter/index.js');let lost=0;
  const f=fixture([await role('lil-monsta'),{id:'hatter',team:'outsider',hooks:{}},{id:'old-demon',team:'demon',hooks:{onAbilityLost:async()=>{lost++;}}}],['hatter','old-demon','good-a','minion-a','good-b'],['minion-b'],1,hatterInteractions);
  await f.ctx(2).update(draft=>{draft.state.usesRemaining={spent:0};});const original=f.ctx(2).ability.instanceId;
  await expect(f.ctx().changeRoles([{seat:2,nextRole:'lil-monsta'},{seat:3,nextRole:'minion-b'}],{enforceRoleLimits:true})).rejects.toThrow();
  expect(f.state.players[1]!.role).toBe('old-demon');expect(f.state.players[2]!.role).toBe('good-a');expect(lost).toBe(0);expect(f.ctx(2).ability.instanceId).toBe(original);expect(f.ctx(2).state.usesRemaining?.spent).toBe(0);
  expect(f.state.demonHolderSeat).toBeUndefined();expect(f.state.grantedAbilities??[]).toEqual([]);
});

it('Lil Monsta caretaking never exposes Minion participants or their choice in the public journal',async()=>{
  const plugin=await role('lil-monsta');const f=fixture([plugin],['good-a','good-b','good-c','minion-a','minion-b'],[[2],[2]],0);
  await plugin.hooks.onFirstNight!(f.virtual(plugin));
  expect(journalEntriesFor(f.state.journal,{kind:'spectator',fullTruth:false}).some(entry=>entry.event.type==='group-choice.resolved')).toBe(false);
  expect(journalEntriesFor(f.state.journal,{kind:'player',seat:1}).some(entry=>entry.event.type==='group-choice.resolved')).toBe(false);
  expect(journalEntriesFor(f.state.journal,{kind:'player',seat:4}).flatMap(entry=>entry.event.type==='group-choice.resolved'?[entry.event.seat]:[])).toEqual([4]);
});
it('Engineer replaces a token Demon with an ordinary Demon and removes the virtual ability',async()=>{
  const {engineer}=await import('../src/townsfolk/engineer.js');const plugin=await role('lil-monsta');
  const f=fixture([plugin,engineer,{id:'new-demon',team:'demon',hooks:{}}],['engineer','good-a','good-b','good-c','minion-a'],['new-demon'],1);f.virtual(plugin);f.state.demonHolderSeat=2;
  await engineer.hooks.onNight!(f.bound());
  expect(f.state.players[1]!.role).toBe('new-demon');expect(f.state.demonHolderSeat).toBeUndefined();expect(f.state.grantedAbilities??[]).toEqual([]);
});
it('Hatter offers Demon roles to a good Townsfolk token keeper and removes the virtual ability after replacement',async()=>{
  const {hatter}=await import('../src/outsiders/hatter.js');const plugin=await role('lil-monsta');
  const f=fixture([plugin,hatter,{id:'new-demon',team:'demon',hooks:{}}],['hatter','good-a','minion-a','good-b','good-c'],['new-demon',undefined],1);f.virtual(plugin);f.state.demonHolderSeat=2;
  await f.ctx().update(draft=>{draft.state.hatterDueNight=2;});
  const ctx=f.bound();const [plan]=hatter.hooks.onNightSchedule!({character:ctx.character,self:ctx.self,players:ctx.players,state:ctx.state,ability:ctx.ability,nightNumber:2})??[];
  expect(plan).toBeDefined();await plan!.action(ctx);
  expect(f.state.players[1]!.role).toBe('new-demon');expect(f.state.demonHolderSeat).toBeUndefined();expect(f.state.grantedAbilities??[]).toEqual([]);
});
it('Lil Monsta night kills preserve the current keeper as the Sage killer source',async()=>{
  const {sage}=await import('../src/townsfolk/sage.js');const plugin=await role('lil-monsta');
  const expected={type:'demonKillerAmongTwo',players:[{seat:3},{seat:4}]} as const;
  const f=fixture([plugin,sage],['good-a','sage','good-b','minion-a','minion-b'],[[2],expected],1);const ctx=f.virtual(plugin);f.state.demonHolderSeat=4;
  await plugin.hooks.onNight!(ctx);
  expect(f.state.players[1]!.alive).toBe(false);
  expect(f.state.journal.entries.flatMap(entry=>entry.event.type==='information.received'?[entry.event.actualMessage]:[])).toContainEqual(expected);
  expect(f.state.journal.entries.filter(entry=>entry.event.type==='death.resolved').map(entry=>entry.event)).toMatchObject([{sourceSeat:4}]);
});

it('real Poppy Grower suppresses the special Legion Magician recognition too',async()=>{
  const {magician}=await import('../src/townsfolk/magician.js');const {magicianLegion}=await import('../src/interactions/magician/legion.js');
  const f=fixture([await role('legion'),magician,poppyGrower],['legion','legion','legion','magician','poppygrower'],[],0,[magicianLegion]);
  await f.night();expect(f.state.journal.entries.some(entry=>entry.event.type==='information.received')).toBe(false);
});
it('an impaired real Poppy Grower does not restrict Summoner player choice',async()=>{
  const summoner=await role('summoner');const {summonerPoppyGrower}=await import('../src/interactions/summoner/poppy-grower.js');
  const f=fixture([summoner,poppyGrower,{id:'test-demon',team:'demon',hooks:{}}],['summoner','good-a','good-b','poppygrower','minion-a'],[[2],'test-demon'],2,[summonerPoppyGrower]);
  await f.ctx(5).update(draft=>{draft.effects.create({target:4,kind:'poisoned'});});await summoner.hooks.onNight!(f.bound());
  expect(f.state.journal.entries.flatMap(entry=>entry.event.type==='choice.made'&&entry.event.chooserSeat===1?[entry.event.choiceKind]:[])).toEqual(['player','role']);
});

it('declining an early Pukka is final for that night and preserves the third night', async () => {
  const {summonerPukka} = await import('../src/interactions/summoner/ability-policy.js');
  const plugin = await role('summoner');
  const f = fixture([plugin, {id:'pukka',team:'demon',hooks:{}}], ['summoner','good-a','good-b','good-c','minion-a'],
    [null,[2],'pukka'], 1, [summonerPukka]);
  await plugin.hooks.onNight!(f.bound());
  await plugin.hooks.onNight!(f.bound());
  expect(f.state.players[1]!.role).toBe('good-a');
  f.state.dayNumber = 2;
  await f.night();
  expect(f.state.players[1]!.role).toBe('pukka');
});

it.each([true,false])('the delegated Pukka decision stays with the host and survives recovery (early %s)', async early => {
  const {summonerPukka,summonerCourtier} = await import('../src/interactions/summoner/ability-policy.js');
  const f = fixture([await role('summoner'), {id:'pukka',team:'demon',hooks:{}}, {id:'courtier',team:'townsfolk',hooks:{}}],
    ['summoner','good-a','good-b','courtier','minion-a'],early ? [true,[2]] : [false,[2],'pukka'],1,[summonerPukka,summonerCourtier]);
  let effect!: import('@ticktale/core').EffectId;
  await f.ctx(4).update(draft => {effect=draft.effects.create({target:1,kind:'drunk'});});
  const check = () => evaluateWinCondition(f.state,{registry:f.registry,...f.factory},{trigger:'dawn'});
  await check(); await check();
  expect(f.state.grantedAbilities).toHaveLength(1);
  await f.night();
  await f.ctx(4).update(draft=>{draft.effects.end(effect);});
  await check();
  expect(f.state.grantedAbilities).toHaveLength(0);
  f.state.dayNumber = 2;
  await f.night();
  expect(f.state.players[1]!.role).toBe('pukka');
  expect(f.state.journal.entries.filter(entry => entry.event.type==='choice.made')).toHaveLength(early ? 0 : 2);
});

it('the Poppy Grower role-only answer precedes the private, adjacency-limited Typhon assignment', async () => {
  const {lordOfTyphonInteractions} = await import('../src/interactions/lord-of-typhon/index.js');
  const {summonerPoppyGrower} = await import('../src/interactions/summoner/poppy-grower.js');
  const plugin = await role('summoner');
  const f = fixture([plugin,poppyGrower,{id:'lordoftyphon',team:'demon',hooks:{}},{id:'imp',team:'demon',hooks:{}}],
    ['summoner','good-a','minion-a','poppygrower','good-b'],['lordoftyphon',[2]],2,[summonerPoppyGrower,...lordOfTyphonInteractions]);
  f.state.players[2]!.alignment = 'good';
  await plugin.hooks.onNight!(f.bound());
  expect(f.state.players[1]!.role).toBe('lordoftyphon');
  expect(f.state.players[2]!.alignment).toBe('good');
  expect(f.state.journal.entries.flatMap(({event})=>event.type==='choice.made' ? [event.choiceKind] : [])).toEqual(['role']);
});

it('no legal Typhon seat ends the opportunity without issuing an impossible question', async () => {
  const {lordOfTyphonInteractions} = await import('../src/interactions/lord-of-typhon/index.js');
  const plugin = await role('summoner');
  const f = fixture([plugin,{id:'lordoftyphon',team:'demon',hooks:{}}],['good-a','good-b','good-c'],[],2,lordOfTyphonInteractions);
  const host = f.virtual(plugin);
  await plugin.hooks.onNight!(host);
  expect(host.state.summonerAttempted).toBe(true);
});

it('a script-only partner and a third living Demon do not trigger the second-Demon ruling', async () => {
  const {summonerPitHag} = await import('../src/interactions/summoner/ability-policy.js');
  const plugin = await role('summoner');
  for (const rest of [['good-a','good-b'],['pithag','old-b']]) {
    const f = fixture([plugin,{id:'old-a',team:'demon',hooks:{}},{id:'old-b',team:'demon',hooks:{}},
      {id:'new',team:'demon',hooks:{}},{id:'pithag',team:'minion',hooks:{}}],
      ['summoner','old-a','good-c',...rest],[[3],'new'],2,[summonerPitHag]);
    await plugin.hooks.onNight!(f.bound());
    expect(f.state.arbitraryDeathNight).toBeUndefined();
  }
});

it('all private refusals lead to a host pick and no other Minion sees the answers', async () => {
  const {lilMonstaPoppyGrower} = await import('../src/interactions/lil-monsta/poppy-grower.js');
  const plugin = await role('lil-monsta');
  const f = fixture([plugin,poppyGrower],['poppygrower','good-a','good-b','minion-a','minion-b'],['no','no',[4]],0,[lilMonstaPoppyGrower]);
  await plugin.hooks.onFirstNight!(f.virtual(plugin));
  expect(f.state.demonHolderSeat).toBe(4);
  for (const seat of [4,5]) expect(journalEntriesFor(f.state.journal,{kind:'player',seat})
    .flatMap(({event})=>event.type==='group-choice.resolved' ? [event.seat] : [])).toEqual([seat]);
});

it('a Magician overrides the private poll when both effects apply', async () => {
  const {lilMonstaInteractions} = await import('../src/interactions/lil-monsta/index.js');
  const plugin = await role('lil-monsta');
  const f = fixture([plugin,poppyGrower,{id:'magician',team:'townsfolk',hooks:{}}],
    ['poppygrower','magician','good-b','minion-a','minion-b'],[[4]],0,lilMonstaInteractions);
  await plugin.hooks.onFirstNight!(f.virtual(plugin));
  expect(f.state.demonHolderSeat).toBe(4);
  expect(f.state.journal.entries.some(({event})=>event.type==='group-choice.resolved')).toBe(false);
});

it('placing the token on an already dead player is not a death while holding it', async () => {
  const {lilMonstaScarletWoman} = await import('../src/interactions/lil-monsta/succession.js');
  const plugin = await role('lil-monsta');
  const f = fixture([plugin,{id:'scarlet-woman',team:'minion',hooks:{}}],
    ['good-a','good-b','good-c','scarlet-woman','minion-a'],[[1],[1]],0,[lilMonstaScarletWoman]);
  f.state.players[0]!.alive = false;
  await plugin.hooks.onFirstNight!(f.virtual(plugin));
  expect(f.state.demonHolderSeat).toBe(1);
});

it('Hatter commits only final Legion identities, without an intermediate Minion identity', async () => {
  const {hatterInteractions} = await import('../src/interactions/hatter/index.js');
  const {hatter} = await import('../src/outsiders/hatter.js');
  const f = fixture([hatter,await role('legion'),{id:'old',team:'demon',hooks:{}}],
    ['hatter','minion-a','old','good-a','good-b'],['minion-b','legion'],1,hatterInteractions);
  await f.ctx().update(draft=>{draft.state.hatterDueNight=2;});
  const ctx=f.bound();
  await hatter.hooks.onNightSchedule!({character:ctx.character,self:ctx.self,players:ctx.players,state:ctx.state,ability:ctx.ability,nightNumber:2})![0]!.action(ctx);
  expect(f.state.players.slice(1,3).map(player=>player.role)).toEqual(['legion','legion']);
  expect(f.state.journal.entries.flatMap(({event})=>event.type==='information.received' && event.actualMessage.type==='identity'
    ? [event.actualMessage.role] : [])).toEqual(['legion','legion']);
});
