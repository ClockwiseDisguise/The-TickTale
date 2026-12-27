import { describe, expect, it } from 'vitest';
import { abilityIdentityFor, createEffectRuntime } from '@ticktale/core';
import type { AccountId, GameId, RoomId } from '@ticktale/core';
import { createGameSession } from '../src/game-session.js';
import { spy } from '../../characters/src/minions/spy.js';
import { createTestRandom, createTestRegistry } from './test-kit.js';
const owner = 'p1' as AccountId;
async function setup(options: { impaired?: boolean; automated?: boolean; seatFields?: boolean; perceptionRole?: string; delayed?: boolean; retained?: boolean; custom?: boolean; restricted?: boolean; denied?: boolean; preparedDenied?: boolean; undeclared?: boolean; simulated?: boolean; borrowed?: boolean } = {}) {
 let now=1000; let approvals=0;
 const registry = createTestRegistry(); registry.register(spy);
 const perceptionRole = options.perceptionRole ?? 'drunk';
 const role = options.custom ? 'test-reader' : 'spy';
 if(options.custom) registry.register({...spy,id:role, ...(options.undeclared?{grimoire:undefined}:{}),
  ...(options.simulated?{hooks:{onFirstNight:ctx=>spy.hooks.onFirstNight!(Object.assign(ctx.simulate('spy',['test']),{nightNumber:ctx.nightNumber}))}}
    :options.borrowed?{hooks:{onFirstNight:async ctx=>{await ctx.grantAbility!({role:'spy',statePath:['test']});}}}:{})});
 if(options.restricted) registry.register({id:'test-filter',team:'townsfolk',hooks:{},grimoire:{project: (_ctx, view) => options.denied || (options.preparedDenied && view.players.some(p=>p.seat===2&&p.poisoned)) ? undefined : view.players.filter(p=>p.seat!==5)}});
 if (options.retained) registry.register({ id: 'vigormortis', team: 'demon', hooks: {} });
 registry.register({id:perceptionRole,team:'outsider',hooks:{},grimoire:{perception: view=>view.scriptRoles.filter(id=>view.registry.get(id)?.team==='townsfolk')}});
 if (options.impaired) registry.register({ ...spy, id: role, hooks: { ...spy.hooks, onFirstNight: async ctx => {
   await ctx.update(draft => { draft.effects.create({target:ctx.self,kind:'poisoned',key:'test-poison'}); });
   await spy.hooks.onFirstNight!(ctx);
 } } });
 const game = createGameSession({ roomId: '100001' as RoomId, gameId: 'spy-game' as GameId, registry, random: createTestRandom(), members: [{ accountId: owner, seat: 1 }],
   deliveryDelay: options.delayed ? {minSeconds:10,maxSeconds:10} : undefined, now:()=>now, decideStoryteller: options.automated ? async () => { approvals++; return {confirmed:true}; } : undefined });
 const demonRole = options.retained ? 'vigormortis' : 'imp';
 await game.start({ gameId: 'spy-game' as GameId, script: { roles: [role,...(options.restricted?['test-filter']:[]),'washerwoman','librarian','investigator',demonRole,perceptionRole], minPlayers: 5, maxPlayers: 5 }, seats: [role,options.restricted?'test-filter':'washerwoman','librarian','investigator',demonRole].map((role,i)=>({seat:i+1,role})), options: { spectatorVisibility:'public' } });
 if (options.retained) {
  game.state.players[0]!.alive = false;
  game.state.retainedAbilities = [{ source: 5, sourceRole: 'vigormortis', sourceInstance: abilityIdentityFor(game.state.players[4]!).instanceId, target: 1, teams: ['minion'] }];
 }
 if(options.seatFields){game.state.players[1]!.role=perceptionRole;game.state.players[1]!.alive=false;game.state.players[1]!.votes=0;game.rememberIdentity(2,{role:'washerwoman',alignment:'good'});}
 const night = game.dispatch({type:'enterNight'},{kind:'storyteller'}); void night.catch(()=>{});
 return { game, night, advance:()=>{now+=100000;game.tick();}, approvals:()=>approvals };
}
describe('temporary Spy authorization',()=>{
 it('lets a dead Spy with a retained ability open and finish its own approved grimoire', async () => {
  const { game, night } = await setup({ retained: true });
  try {
   await expect.poll(() => game.snapshot({ kind: 'player', seat: 1 }, owner).grimoire?.state).toBe('awaiting');
   game.answer(game.pending[0]!.id, { confirmed: true }, true);
   const ready = game.snapshot({ kind: 'player', seat: 1 }, owner).grimoire!;
   expect(ready.state).toBe('ready');
   expect(() => game.grimoireOperation('open', ready.id!, { kind: 'player', seat: 1 }, 'replacement' as AccountId)).toThrow();
   expect(game.snapshot({ kind: 'player', seat: 2 }, 'p2' as AccountId).grimoire).toBeUndefined();
   game.grimoireOperation('open', ready.id!, { kind: 'player', seat: 1 }, owner);
   expect(game.snapshot({ kind: 'player', seat: 1 }, owner).grimoire?.players?.[0]).toMatchObject({ role: 'spy', alive: false });
   game.grimoireOperation('finish', ready.id!, { kind: 'player', seat: 1 }, owner);
   await night;
   expect(game.snapshot({ kind: 'player', seat: 1 }, owner).grimoireCompleted).toBe(true);
   game.state.players[4]!.alive = false;
   expect(game.snapshot({ kind: 'player', seat: 1 }, owner).grimoireCompleted).toBeUndefined();
  } finally { game.close(); await night.catch(() => {}); }
 });
 it('revokes a retained dead Spy display when its provider is poisoned', async () => {
  const { game, night } = await setup({ retained: true });
  try {
   await expect.poll(() => game.snapshot({ kind: 'player', seat: 1 }, owner).grimoire?.state).toBe('awaiting');
   game.answer(game.pending[0]!.id, { confirmed: true }, true);
   const id = game.snapshot({ kind: 'player', seat: 1 }, owner).grimoire!.id!;
   game.grimoireOperation('open', id, { kind: 'player', seat: 1 }, owner);
   await createEffectRuntime(game.state, async () => {}).update(abilityIdentityFor(game.state.players[1]!), {}, draft => {
    draft.effects.create({ target: 5, kind: 'poisoned' });
   });
   expect(game.snapshot({ kind: 'player', seat: 1 }, owner).grimoire).toBeUndefined();
   expect(() => game.grimoireOperation('open', id, { kind: 'player', seat: 1 }, owner)).toThrow();
   await night;
  } finally { game.close(); await night.catch(() => {}); }
 });
 it.each([false,true])('preserves Drunk disguise and consumed death vote in the live/prepared display (prepared=%s)',async impaired=>{
  const {game,night}=await setup({impaired,seatFields:true});
  try{
   await expect.poll(()=>game.pending.length).toBe(1);
   const decision=game.pending[0]!;
   const form=(decision.question as {form:import('@ticktale/core').GrimoireForm}).form;
   expect(form.roles).not.toContain('monk');expect(form.perceivedRoles).toContain('washerwoman');expect(form.perceivedRoles).not.toContain('monk');
   expect(form.players[1]).toMatchObject({role:'drunk',perceivedRole:'washerwoman',alive:false,deadVoteAvailable:false});
   expect(game.snapshot({kind:'player',seat:1},owner).grimoire?.players).toBeUndefined();
   const prepared=form.players.map(row=>({...row}));
   game.answer(decision.id,{confirmed:true,...(impaired?{players:prepared}:{})},true);
   const id=game.snapshot({kind:'player',seat:1},owner).grimoire!.id!;
   game.grimoireOperation('open',id,{kind:'player',seat:1},owner);
   const display=game.snapshot({kind:'player',seat:1},owner).grimoire!;
   const rows=display.players!;
   if (impaired) expect(display.records).toBeUndefined();
   else expect(display.records).toEqual(expect.any(Array));
   expect(game.snapshot({kind:'storyteller'}).grimoire?.records).toBeUndefined();
   expect(game.snapshot({kind:'player',seat:1},'other' as AccountId).grimoire).toBeUndefined();
   expect(rows[1]).toMatchObject({role:'drunk',perceivedRole:'washerwoman',deadVoteAvailable:false});
   expect(Object.keys(rows[1]!).sort()).toEqual(Object.keys(rows[0]!).sort());
   game.rememberIdentity(2,{role:'librarian',alignment:'good'});game.state.players[1]!.votes=1;
   expect(game.snapshot({kind:'player',seat:1},owner).grimoire!.players![1]).toMatchObject({perceivedRole:impaired?'washerwoman':'librarian',deadVoteAvailable:!impaired});
   game.grimoireOperation('close',id,{kind:'player',seat:1},owner);
   expect(game.snapshot({kind:'player',seat:1},owner).grimoire?.players).toBeUndefined();
   game.grimoireOperation('finish',id,{kind:'player',seat:1},owner);await night;
   expect(game.snapshot({kind:'player',seat:1},owner).grimoire).toBeUndefined();
   const history = (account: AccountId) => game.seatHistory(1, account).filter(event => event.kind === 'journal' && event.grimoire);
   expect(history(owner)).toEqual([expect.objectContaining({ grimoire: rows })]);
   expect(history(owner)).toEqual(history(owner));
   expect(history('other' as AccountId)).toEqual([]);
  }finally{game.close();}
 });
 it('discards the active projection when the session closes',async()=>{
  const {game,night}=await setup(); await expect.poll(()=>game.pending.length).toBe(1);
  game.answer(game.pending[0]!.id,{confirmed:true},true);
  const id=game.snapshot({kind:'player',seat:1},owner).grimoire!.id!;
  game.grimoireOperation('open',id,{kind:'player',seat:1},owner); game.close();
  expect(game.snapshot({kind:'player',seat:1},owner).grimoire).toBeUndefined();
  expect(()=>game.grimoireOperation('open',id,{kind:'player',seat:1},owner)).toThrow();
  await night.catch(()=>{});
 });
 it.each(['death','role','day','night','ended','membership','action'] as const)('revokes on %s and cannot be restored by replay',async boundary=>{
  const {game,night}=await setup();
  await expect.poll(()=>game.pending.length).toBe(1);
  const decision=game.pending[0]!; game.answer(decision.id,{confirmed:true},true);
  const id=game.snapshot({kind:'player',seat:1},owner).grimoire!.id!;
  game.grimoireOperation('open',id,{kind:'player',seat:1},owner);
  if(boundary==='death') game.state.players[0]!.alive=false;
  if(boundary==='role') game.state.players[0]!.role='washerwoman';
  if(boundary==='day') game.state.phase='day';
  if(boundary==='night') game.state.dayNumber++;
  if(boundary==='ended') game.state.status='ended';
  if(boundary==='membership') game.syncMembers([{accountId:'replacement' as AccountId,seat:1}]);
  if(boundary==='action') { game.abandon(decision.id,true); expect(game.snapshot({kind:'player',seat:1},owner).grimoireCompleted).toBe(true); }
  expect(game.snapshot({kind:'player',seat:1},owner).grimoire).toBeUndefined();
  expect(()=>game.grimoireOperation('open',id,{kind:'player',seat:1},owner)).toThrow();
  await night.catch(()=>{}); game.close();
 });
 it('automated approval remains pending until explicit finish, including after timeout',async()=>{
  const {game,night,advance,approvals}=await setup({automated:true}); await expect.poll(()=>game.pending.length).toBe(1);
  game.setStorytellerMode('automated'); game.tick();
  await expect.poll(()=>game.snapshot({kind:'player',seat:1},owner).grimoire?.state).toBe('ready');
  advance();
  game.setStorytellerMode('human'); game.setStorytellerMode('automated');
  for(let i=0;i<5;i++){ game.tick(); await Promise.resolve(); }
  expect(approvals()).toBe(1);
  expect(game.busy).toBe(true); expect(game.pending).toHaveLength(1);
  const id=game.snapshot({kind:'storyteller'}).grimoire!.id!;
  game.grimoireOperation('wait',id,{kind:'storyteller'});
  game.grimoireOperation('finish',id,{kind:'storyteller'}); await night; game.close();
 });
 it('keeps a prepared fake stable and rejects duplicate approvals',async()=>{
  const {game,night}=await setup({impaired:true}); await expect.poll(()=>game.pending.length).toBe(1);
  const decision=game.pending[0]!;
  const form=(decision.question as {form:{editable:boolean;players:import('@ticktale/core').GrimoireSeat[]}}).form;
  expect(form.editable).toBe(true);
  expect(()=>game.answer(decision.id,{confirmed:true,players:[]},true)).toThrowError(expect.objectContaining({code:'invalid-decision-answer'}));
  expect(game.snapshot({kind:'player',seat:1},owner).grimoire?.state).toBe('awaiting');
  const players=form.players.map(row=>({...row,role:'washerwoman',alive:true,drunk:false,poisoned:false}));
  game.answer(decision.id,{confirmed:true,players},true);
  expect(()=>game.answer(decision.id,{confirmed:true,players:form.players},true)).toThrow();
  const ready=game.snapshot({kind:'player',seat:1},owner).grimoire!;
  expect(Object.keys(ready).sort()).toEqual(['actorSeat','deadline','id','state']);
  game.grimoireOperation('open',ready.id!,{kind:'player',seat:1},owner);
  game.state.players[4]!.role='spy';
  expect(game.snapshot({kind:'player',seat:1},owner).grimoire?.players).toEqual(players);
  game.grimoireOperation('finish',ready.id!,{kind:'storyteller'}); await night; game.close();
 });
 it('requires approval and explicit open; only the bound account sees live seats and finish releases the night',async()=>{
  const { game, night } = await setup();
  try {
   await expect.poll(()=>game.pending.length).toBe(1);
   const before = game.snapshot({kind:'player',seat:1},owner);
   expect(before.grimoire).toMatchObject({state:'awaiting'});
   expect(before.grimoire?.players).toBeUndefined();
   const decision = game.pending[0]!;
   game.answer(decision.id,{confirmed:true},true);
   const ready = game.snapshot({kind:'player',seat:1},owner).grimoire!;
   expect(ready.state).toBe('ready'); expect(ready.players).toBeUndefined(); expect(game.busy).toBe(true);
   expect(game.snapshot({kind:'player',seat:2},'p2' as AccountId).grimoire).toBeUndefined();
   expect(()=>game.grimoireOperation('open',ready.id!,{kind:'player',seat:1},'replacement' as AccountId)).toThrow();
   game.grimoireOperation('open',ready.id!,{kind:'player',seat:1},owner);
   expect(game.snapshot({kind:'player',seat:1},owner).grimoire?.players?.[4]).toMatchObject({role:'imp',alive:true});
   game.state.players[4]!.registeredDead=true;
   expect(game.snapshot({kind:'player',seat:1},owner).grimoire?.players?.[4]?.alive).toBe(false);
   expect(game.getStorytellerContext().players[4]?.alive).toBe(true);
   game.state.players[4]!.alive=false;
   expect(game.snapshot({kind:'player',seat:1},owner).grimoire?.players?.[4]?.alive).toBe(false);
   expect(game.snapshot({kind:'player',seat:2},'p2' as AccountId).view?.players[4]?.alive).toBe(true);
   game.grimoireOperation('close',ready.id!,{kind:'player',seat:1},owner);
   expect(game.snapshot({kind:'player',seat:1},owner).grimoire?.players).toBeUndefined();
   game.grimoireOperation('open',ready.id!,{kind:'player',seat:1},owner);
   game.grimoireOperation('finish',ready.id!,{kind:'player',seat:1},owner); await night;
   expect(game.snapshot({kind:'player',seat:1},owner).grimoire).toBeUndefined();
   expect(()=>game.grimoireOperation('open',ready.id!,{kind:'player',seat:1},owner)).toThrow();
   expect(game.state.journal.entries.filter(e=>JSON.stringify(e).includes('\"players\"'))).toEqual([]);
  } finally { game.close(); }
 });
});

it.each([false,true])('retains only owner completion through reconnect and clears it at lifecycle boundaries (impaired=%s)',async impaired=>{
 const {game,night}=await setup({impaired});
 try {
 await expect.poll(()=>game.pending.length).toBe(1);const decision=game.pending[0]!;
 const form=(decision.question as {form:import('@ticktale/core').GrimoireForm}).form;
 game.answer(decision.id,{confirmed:true,...(impaired?{players:form.players}:{})},true);
 const id=game.snapshot({kind:'player',seat:1},owner).grimoire!.id!;
 game.grimoireOperation('open',id,{kind:'player',seat:1},owner);game.grimoireOperation('close',id,{kind:'player',seat:1},owner);
 game.grimoireOperation('finish',id,{kind:'player',seat:1},owner);await night;
 expect(game.snapshot({kind:'player',seat:1},owner)).toMatchObject({grimoireCompleted:true});
 expect(game.snapshot({kind:'player',seat:1},owner).grimoire).toBeUndefined();
 expect(game.snapshot({kind:'player',seat:1},'replacement' as AccountId).grimoireCompleted).toBeUndefined();
 expect(game.snapshot({kind:'storyteller'}).grimoireCompleted).toBeUndefined();
 expect(game.state.journal.entries.filter(e=>e.event.type==='grimoire.display').map(e=>e.event.type==='grimoire.display' ? e.event.state : '')).toEqual(['authorized','opened','collapsed','ended']);
 game.state.dayNumber++;expect(game.snapshot({kind:'player',seat:1},owner).grimoireCompleted).toBeUndefined();
 } finally {game.close();}
});

it.each(['death','role','day','night','ended','membership','incarnation','discard'] as const)('clears completed display on %s',async boundary=>{
 const {game,night}=await setup();
 try {
 await expect.poll(()=>game.pending.length).toBe(1);game.answer(game.pending[0]!.id,{confirmed:true},true);
 const id=game.snapshot({kind:'player',seat:1},owner).grimoire!.id!;
 game.grimoireOperation('finish',id,{kind:'storyteller'});await night;
 expect(game.snapshot({kind:'player',seat:1},owner).grimoireCompleted).toBe(true);
 expect(game.snapshot({kind:'player',seat:1},owner).actionCards?.find(card=>card.content.type==='grimoireReceipt')?.content)
   .toMatchObject({completed:true,opened:false});
 if(boundary==='death') game.state.players[0]!.alive=false;
 if(boundary==='role') game.state.players[0]!.role='washerwoman';
 if(boundary==='day') game.state.phase='day';
 if(boundary==='night') game.state.dayNumber++;
 if(boundary==='ended') game.state.status='ended';
 if(boundary==='membership') game.syncMembers([{accountId:'replacement' as AccountId,seat:1}]);
 if(boundary==='incarnation') game.state.players[0]!.status.ability!.incarnation++;
 if(boundary==='discard') game.close();
 expect(game.snapshot({kind:'player',seat:1},owner).grimoireCompleted).toBeUndefined();
 } finally {game.close();}
});
it.each([false, true])('delivers only recipient lifecycle facts during an unfinished display and preserves secrecy after reveal (impaired=%s)', async impaired => {
 const {game,night}=await setup({impaired});
 try {
  await expect.poll(()=>game.pending.length).toBe(1);
  const decision=game.pending[0]!;
  const form=(decision.question as {form:import('@ticktale/core').GrimoireForm}).form;
  game.answer(decision.id,{confirmed:true,...(impaired?{players:form.players}:{})},true);
  const id=game.snapshot({kind:'player',seat:1},owner).grimoire!.id!;
  const displayCard = () => game.snapshot({kind:'storyteller'}).actionCards?.find(card=>card.content.type==='grimoireReceipt');
  expect(displayCard()?.content).toMatchObject({completed:false,opened:false});
  game.grimoireOperation('open',id,{kind:'player',seat:1},owner);
  const page=(seat:number)=>game.journalPage({kind:'player',seat},{afterOffset:0,epoch:game.snapshot({kind:'player',seat}).journalEpoch,limit:500});
  expect(game.busy).toBe(true);
  expect(page(1).entries.filter(e=>e.event.type==='grimoire.display').map(e=>e.event)).toEqual([
   {type:'grimoire.display',recipientSeat:1,state:'authorized'}, {type:'grimoire.display',recipientSeat:1,state:'opened'}
  ]);
  expect(page(2).entries.some(e=>e.event.type==='grimoire.display')).toBe(false);
  const delivered=page(1).entries.map(e=>e.id);
  game.grimoireOperation('finish',id,{kind:'player',seat:1},owner);await night;
  expect(displayCard()?.content).toMatchObject({completed:true,opened:true});
  expect(page(1).entries.slice(0,delivered.length).map(e=>e.id)).toEqual(delivered);
  expect(page(1).entries.filter(e=>e.event.type==='grimoire.display')).toHaveLength(3);
  const started=game.state.journal.entries.find(e=>e.event.type==='action.started'&&e.event.abilityKey==='grimoire');
  const resolved=game.state.journal.entries.find(e=>e.event.type==='action.resolved'&&e.event.abilityKey==='grimoire');
  expect(started?.actionId).toBeTruthy();expect(resolved?.actionId).toBe(started?.actionId);
  await game.dispatch({type:'forceEnd',winner:'good',reason:'test'},{kind:'storyteller'});
  const revealed=page(2).entries;
  expect(revealed.some(e=>e.event.type==='grimoire.display')).toBe(true);
  expect(JSON.stringify(revealed)).not.toContain('"players"');
  expect(JSON.stringify(revealed)).not.toContain('perceivedRole');
 } finally {game.close();}
});

it.each([false,true])('publishes a confirmed Spy authorization through the shared queue (automated=%s)', async automated => {
 const {game,night,advance}=await setup({automated,delayed:true});
 try {
  await expect.poll(()=>game.pending.length).toBe(1);
  if(automated) game.setStorytellerMode('automated');
  else game.answer(game.pending[0]!.id,{confirmed:true},true);
  await expect.poll(()=>game.snapshot({kind:'storyteller'}).decisions.length).toBe(0);
  expect(game.snapshot({kind:'player',seat:1},owner).grimoire?.id).toBeUndefined();
  advance();
  await expect.poll(()=>game.snapshot({kind:'player',seat:1},owner).grimoire?.state).toBe('ready');
  const grant=game.snapshot({kind:'player',seat:1},owner).grimoire!;
  game.grimoireOperation('finish',grant.id!,{kind:'player',seat:1},owner);
  await night;
 }finally{game.close();await night.catch(()=>{});}
});

it.each([false,true])('authorizes arbitrary declared plugins and projects display and private history (prepared=%s)',async impaired=>{
 const {game,night}=await setup({custom:true,restricted:true,impaired});
 try {
  await expect.poll(()=>game.snapshot({kind:'player',seat:1},owner).grimoire?.state).toBe('awaiting');
  const form=(game.pending[0]!.question as {form:import('@ticktale/core').GrimoireForm}).form;
  expect(JSON.stringify(game.pending)).not.toContain('grimoireCapability');
  game.answer(game.pending[0]!.id,{confirmed:true,...(impaired?{players:form.players}:{})},true);
  const id=game.snapshot({kind:'player',seat:1},owner).grimoire!.id!;
  game.grimoireOperation('open',id,{kind:'player',seat:1},owner);
  expect(game.snapshot({kind:'player',seat:1},owner).grimoire!.players!.map(p=>p.seat)).toEqual([1,2,3,4]);
  expect(game.getStorytellerContext().players).toHaveLength(5);
  const history=game.seatHistory(1,owner).filter(e=>e.kind==='journal'&&e.grimoire);
  expect(JSON.stringify(history)).not.toContain('"seat":5');
  game.grimoireOperation('finish',id,{kind:'player',seat:1},owner);await night;
 }finally{game.close();await night.catch(()=>{});}
});

it.each([{undeclared:true},{simulated:true},{restricted:true,denied:true}])('never grants unauthorized display %j',async options=>{
 const {game,night}=await setup({custom:true,...options});
 try{await night; expect(game.snapshot({kind:'player',seat:1},owner).grimoire).toBeUndefined();
 expect(game.seatHistory(1,owner).some(e=>e.kind==='journal'&&e.grimoire)).toBe(false);
 }finally{game.close();}
});
it('allows a real borrowed ability without matching the owner role',async()=>{
 const {game,night}=await setup({custom:true,borrowed:true});
 try{
 await expect.poll(()=>game.pending.length).toBe(1);game.answer(game.pending[0]!.id,{confirmed:true},true);
 const grant=game.snapshot({kind:'player',seat:1},owner).grimoire!;expect(grant.state).toBe('ready');
 game.grimoireOperation('finish',grant.id!,{kind:'player',seat:1},owner);await night;
 }finally{game.close();await night.catch(()=>{});}
});

it('ends a display when the prepared content is denied by a projection',async()=>{
 const {game,night}=await setup({impaired:true,restricted:true,preparedDenied:true});
 try{
 await expect.poll(()=>game.pending.length).toBe(1);
 const form=(game.pending[0]!.question as {form:import('@ticktale/core').GrimoireForm}).form;
 game.answer(game.pending[0]!.id,{confirmed:true,players:form.players.map(p=>p.seat===2?{...p,poisoned:true}:p)},true);
 expect(game.snapshot({kind:'player',seat:1},owner).grimoire).toBeUndefined();
 await night;
 expect(game.state.journal.entries.some(e=>e.event.type==='grimoire.display'&&e.event.state==='opened')).toBe(false);
 }finally{game.close();await night.catch(()=>{});}
});

it('projects and validates perception declared by an arbitrary role',async()=>{
 const {game,night}=await setup({seatFields:true,impaired:true,perceptionRole:'test-mask'});
 try{
 await expect.poll(()=>game.pending.length).toBe(1);
 const decision=game.pending[0]!;const form=(decision.question as {form:import('@ticktale/core').GrimoireForm}).form;
 expect(form.players[1]).toMatchObject({role:'test-mask',perceivedRole:'washerwoman'});
 expect(form.perceptionRoles?.['test-mask']).toContain('librarian');
 expect(()=>game.answer(decision.id,{confirmed:true,players:form.players.map(p=>p.seat===2?{...p,perceivedRole:'imp'}:p)},true)).toThrow();
 game.answer(decision.id,{confirmed:true,players:form.players.map(p=>p.seat===2?{...p,perceivedRole:'librarian'}:p)},true);
 const grant=game.snapshot({kind:'player',seat:1},owner).grimoire!;
 game.grimoireOperation('open',grant.id!,{kind:'player',seat:1},owner);
 expect(game.snapshot({kind:'player',seat:1},owner).grimoire!.players![1]?.perceivedRole).toBe('librarian');
 game.grimoireOperation('finish',grant.id!,{kind:'player',seat:1},owner);await night;
 }finally{game.close();await night.catch(()=>{});}
});
