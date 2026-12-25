import { expect, it } from 'vitest';
import { createDayBus, createDecisionGateway, recordGameEvent, type NightContext } from '@ticktale/core';
import { executeSeat } from '../../core/src/day/execution.js';
import { createTestHost } from '../../core/test/production-test-host.js';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createOfficialRegistry } from '../src/registry.js';
import { trialKey } from '../src/interactions/al-hadikhia/mastermind.js';
import { demonNightBenefit } from '../src/interactions/leviathan/night-benefit.js';

it('限确认前提示可能生效的前置能力，确认后才拦截', async () => {
  const registry = createOfficialRegistry();
  const state = testState('night', 0, ['xaan', 'heshang', 'chef', 'wudaozhe', 'saint'].map((role, i) =>
    testPlayer(i + 1, { role, alignment: i === 0 ? 'evil' : 'good' })));
  const gateway = createDecisionGateway();
  const host = createTestHost(state, registry, gateway);
  const ctx = host.factory.buildNightContext({ owner: state.players[0]!, role: 'xaan', nightNumber: 1,
    night: { insert() {}, suppress() {}, suppressWake() {}, awaken() {} } });
  const work = registry.get('xaan')!.hooks.onFirstNight!(ctx);
  await expect.poll(() => gateway.pending().length).toBe(1);
  const question = gateway.pending()[0]!;
  const interrupted = () => state.journal.entries.some(({event}) => event.type === 'rule.applied' && event.rule === 'nightInterrupted');
  expect(interrupted()).toBe(false);
  gateway.answer(question.id, { confirmed: true });
  await work;
  expect(interrupted()).toBe(true);
  expect(question.question).toMatchObject({ reference: { checkHeshang: true, checkWudaozhe: true } });
});

it.each([
  { role: 'courtier', answers: [null] },
  { role: 'philosopher', answers: [null] },
  { role: 'nightwatchman', answers: [[]] },
  { role: 'huntsman', answers: [[]] },
  { role: 'professor', answers: [[]] },
  { role: 'seamstress', answers: [[]] },
  { role: 'engineer', answers: [null] },
  { role: 'assassin', answers: [[]] },
  { role: 'alhadikhia', answers: [[]] },
  { role: 'barber', answers: [[]] },
  { role: 'hatter', answers: [null, null] },
])('$role confirms an optional pass once without consuming its ability', async ({ role, answers }) => {
  const registry = createOfficialRegistry();
  const state = testState('night', 1, [role, 'chef', 'imp', 'poisoner', 'monk'].map((role, index) => testPlayer(index + 1, { role })));
  const gateway = createDecisionGateway();
  const host = createTestHost(state, registry, gateway);
  if (role === 'professor') {
    state.players[1]!.alive = false;
    recordGameEvent(state, { audience: { kind: 'public' }, event: { type: 'life.announced', seat: 2, alive: false } });
  }
  if (role === 'barber') host.pluginStates.set(1, { barber: { dueNight: 2 } });
  if (role === 'hatter') host.pluginStates.set(1, { hatterDueNight: 2 });
  const night = host.factory.buildNightContext({ owner: state.players[0]!, role, nightNumber: 2,
    night: { insert() {}, suppress() {}, suppressWake() {}, awaken() {} } });
  const plugin = registry.get(role)!;
  const run = role === 'hatter'
    ? plugin.hooks.onNightSchedule!({ self: night.self, players: night.players, state: night.state, ability: night.ability, character: night.character, nightNumber: 2 })![0]!.action
    : plugin.hooks.onNight!;
  let settled = false;
  const work = run(night).then(() => { settled = true; });
  void work.catch(() => {});
  try {
    for (const answer of answers) {
      await expect.poll(() => gateway.pending()[0]?.kind).toBe('choose');
      gateway.answer(gateway.pending()[0]!.id, answer);
    }
    await expect.poll(() => settled || gateway.pending().length > 0).toBe(true);
    expect(settled).toBe(false);
    expect(gateway.pending()).toHaveLength(1);
    expect(gateway.pending()[0]!.question).toMatchObject({ form: { type: 'confirmation' }, reference: { outcome: 'passed', targets: [] } });
    expect(state.journal.entries.some(entry => entry.event.type === 'action.resolved' && entry.event.role === role)).toBe(false);
    gateway.answer(gateway.pending()[0]!.id, { confirmed: true });
    await work;
    expect(gateway.pending()).toEqual([]);
    expect(state.journal.entries.filter(entry => entry.event.type === 'ruling.made' && entry.event.role === role && entry.event.answer === true)).toHaveLength(1);
    expect(state.journal.entries.filter(entry => entry.event.type === 'action.resolved' && entry.event.role === role && entry.event.outcome === 'passed')).toHaveLength(1);
    expect(night.state.usesRemaining?.[role] ?? 1).toBe(1);
    expect(night.state.engineerUsed).not.toBe(true);
    expect(state.players[1]!.alive).toBe(role !== 'professor');
    expect(state.players[1]!.role).toBe('chef');
    expect(state.players.every(player => player.status.effects.length === 0)).toBe(true);
  } finally { gateway.close(); await work.catch(() => {}); }
});

it.each(['king', 'eviltwin', 'cultleader'])('%s revalidates its information or alignment after other callbacks run during confirmation', async role => {
  const registry=createOfficialRegistry();
  const state=testState('night',0,[role,role==='king'?'imp':'chef','soldier','monk','mayor'].map((role,index)=>testPlayer(index+1,{role,alignment:index===0&&role!=='king'||role==='imp'?'evil':'good'})));
  const gateway=createDecisionGateway();
  const host=createTestHost(state,registry,gateway);
  if(role==='eviltwin') host.pluginStates.set(1,{evilTwin:{seat:2}});
  const ctx=host.factory.buildContext(state.players[0]!);
  const night=host.factory.buildNightContext({owner:state.players[0]!,role,nightNumber:1,night:{insert(){},suppress(){},suppressWake(){},awaken(){}}});
  const plugin=registry.get(role)!;
  const work=plugin.hooks.onFirstNight!(night);
  void work.catch(()=>{});
  try {
    await expect.poll(()=>(gateway.pending()[0]?.question as {form?:{type:string}}|undefined)?.form?.type).toBe('confirmation');
    if(role==='cultleader') {state.players[1]!.alignment='evil';state.players[4]!.alignment='evil';}
    else {
      if(role==='eviltwin') state.players[1]!.role='soldier';
      await plugin.hooks.onRoleChanged!(ctx,{} as never);
    }
    gateway.answer(gateway.pending()[0]!.id,{confirmed:true});
    await work;
    const receipts=state.journal.entries.flatMap(entry=>entry.event.type==='information.received'?[entry.event]:[]);
    if(role==='cultleader') {expect(state.players[0]!.alignment).toBe('evil');expect(receipts).toEqual([]);}
    else if(role==='king') expect(receipts).toHaveLength(1);
    else {expect(receipts).toHaveLength(2);expect(receipts.find(receipt=>receipt.recipientSeat===1)?.actualMessage).toMatchObject({type:'playerRole',role:'soldier'});}
  } finally {gateway.close();await work.catch(()=>{});}
});

it.each(['xaan', 'mezepheles', 'king', 'damsel', 'alchemist', 'boffin', 'eviltwin', 'cultleader', 'hatter', 'moonchild'])('%s waits for confirmation before its scheduled effect or fixed notification', async role => {
  const registry = createOfficialRegistry();
  const state = testState('night', 0, [role, 'chef', 'imp', 'poisoner', 'monk', 'soldier', 'saint']
    .map((role, index) => testPlayer(index + 1, { role, alignment: ['minion', 'demon'].includes(registry.get(role)!.team) ? 'evil' : 'good' })));
  state.setup.initialOutsiderCount = 1;
  if (role === 'cultleader') state.players[0]!.alignment = 'evil';
  const gateway = createDecisionGateway();
  const host = createTestHost(state, registry, gateway);
  const ctx = host.factory.buildContext(state.players[0]!);
  if (role === 'mezepheles') host.pluginStates.set(1, { mezepheles: { word: '暗号', phraseKey: 'test-word', pendingConvertSeat: 2, spent: false } });
  if (role === 'alchemist') host.pluginStates.set(1, { alchemist: { role: 'poisoner' } });
  if (role === 'eviltwin') host.pluginStates.set(1, { evilTwin: { seat: 2 } });
  if (role === 'hatter') host.pluginStates.set(1, { hatterDueNight: 1 });
  if (role === 'moonchild') host.pluginStates.set(1, { moonchild: { offered: true, resolved: true, targetSeat: 2 } });
  if (role === 'boffin') {
    const grant = await ctx.grantAbility!({ seat: 3, role: 'chef', impairmentMode: 'granter' });
    host.pluginStates.set(1, { boffin: { id: grant.id, seat: 3, role: 'chef' } });
  }
  const before = state.journal.entries.length;
  const night: NightContext = host.factory.buildNightContext({ owner: state.players[0]!, role, nightNumber: 1,
    night: { insert() {}, suppress() {}, suppressWake() {}, awaken() {} } });
  const plugin = registry.get(role)!;
  let settled = false;
  const run = role === 'hatter' ? plugin.hooks.onNightSchedule!({self:night.self,players:night.players,state:night.state,ability:night.ability,character:night.character,nightNumber:1})![0]!.action
    : ['mezepheles', 'moonchild'].includes(role) ? plugin.hooks.onNight! : plugin.hooks.onFirstNight!;
  const work = run(night).then(() => { settled = true; });
  void work.catch(() => {});
  try {
    if (role === 'hatter') for (const answer of ['pukka', 'baron']) {
      await expect.poll(() => gateway.pending()[0]?.kind).toBe('choose');
      gateway.answer(gateway.pending()[0]!.id, answer);
    }
    await expect.poll(() => (gateway.pending()[0]?.question as { form?: {type: string} } | undefined)?.form?.type).toBe('confirmation');
    expect(settled).toBe(false);
    expect(state.journal.entries.slice(before).some(entry => entry.event.type === 'information.received')).toBe(false);
    expect(state.players.every(player => player.status.effects.length === 0)).toBe(true);
    expect(state.players[1]!.alignment).toBe('good');
    expect(state.players[1]!.alive).toBe(true);
    if (role === 'cultleader') expect(state.players[0]!.alignment).toBe('evil');
    gateway.answer(gateway.pending()[0]!.id, { confirmed: true });
    await work;
    expect(settled).toBe(true);
    if (role === 'xaan') expect(state.players[1]!.status.effects.some(effect => effect.kind === 'poisoned' && effect.state !== 'ended')).toBe(true);
    else if (role === 'mezepheles') expect(state.players[1]!.alignment).toBe('evil');
    else if (role === 'moonchild') expect(state.players[1]!.alive).toBe(false);
    else expect(state.journal.entries.slice(before).some(entry => entry.event.type === 'information.received')).toBe(true);
  } finally { gateway.close(); await work.catch(() => {}); }
});

it.each(['revoked', 'permanent-holder'])('Lil Monsta does not apply its old caretaking choice after %s during confirmation', async change => {
  const registry=createOfficialRegistry();
  const state=testState('night',0,['baron','poisoner','chef','soldier','mayor'].map((role,index)=>testPlayer(index+1,{role})));
  const gateway=createDecisionGateway();
  const host=createTestHost(state,registry,gateway);
  const owner=host.factory.buildContext(state.players[0]!);
  const grant=await owner.grantAbility!({seat:0,role:'lil-monsta',granter:null,impairmentMode:'none'});
  const ctx=host.factory.buildGrantedContext!(grant);
  const night=Object.assign(ctx,{nightNumber:1,night:{insert(){},suppress(){},suppressWake(){},awaken(){}}}) as NightContext;
  const work=registry.get('lil-monsta')!.hooks.onFirstNight!(night);
  void work.catch(()=>{});
  try {
    await expect.poll(()=>gateway.pending().length).toBe(2);
    for(const decision of gateway.pending()) gateway.answer(decision.id,3);
    await expect.poll(()=>(gateway.pending()[0]?.question as {form?:{type:string}}|undefined)?.form?.type).toBe('confirmation');
    if(change==='revoked') await owner.revokeAbility!(grant.id);
    else {ctx.setDemonHolder(4);await ctx.gameFlags.set('lil-monsta.permanentHolder',4);}
    gateway.answer(gateway.pending()[0]!.id,{confirmed:true});
    await work;
    expect(state.demonHolderSeat).not.toBe(3);
    if(change==='permanent-holder') expect(state.demonHolderSeat).toBe(4);
  } finally {gateway.close();await work.catch(()=>{});}
});

it.each(['mastermind-trial', 'leviathan-banshee'])('%s confirms the player selection before announcing or resolving it', async branch => {
  const registry = createOfficialRegistry();
  const roles = branch === 'mastermind-trial' ? ['alhadikhia', 'chef', 'soldier', 'mayor', 'mastermind'] : ['leviathan', 'banshee', 'chef', 'soldier', 'poisoner'];
  const state = testState('night', 1, roles.map((role, index) => testPlayer(index + 1, {role,alignment:index===0||index===4?'evil':'good'})));
  const gateway = createDecisionGateway();
  const host = createTestHost(state, registry, gateway);
  const ctx = host.factory.buildContext(state.players[0]!);
  if (branch === 'mastermind-trial') {
    state.phase = 'day';
    const bus = createDayBus(state, {registry, ...host.factory});
    const execution = await executeSeat(state, 1, {registry, bus, deathResolver: host.deathResolver}, 2);
    expect(execution.died).toBe(true);
    expect(ctx.gameFlags.get(trialKey)).toMatchObject({seat: 1, day: 1, source: 5,
      instance: ctx.abilityInstanceIdFor(state.players[4]!), demonInstance: ctx.abilityInstanceIdFor(state.players[0]!)});
    state.phase = 'night';
  }
  const night = host.factory.buildNightContext({owner:state.players[0]!,role:roles[0]!,nightNumber:2,night:{insert(){},suppress(){},suppressWake(){},awaken(){}}});
  const before = state.journal.entries.length;
  const work = branch === 'mastermind-trial' ? registry.get('alhadikhia')!.hooks.onNight!(night)
    : demonNightBenefit('leviathan-banshee','banshee').hooks.onEvent!(ctx,{type:'night'});
  void Promise.resolve(work).catch(() => {});
  try {
    await expect.poll(() => gateway.pending()[0]?.kind).toBe('choose');
    gateway.answer(gateway.pending()[0]!.id, branch === 'mastermind-trial' ? [2,3,4] : [2]);
    await expect.poll(() => (gateway.pending()[0]?.question as {form?:{type:string}}|undefined)?.form?.type).toBe('confirmation');
    expect(state.players[1]!.alive).toBe(true);
    expect(state.journal.entries.slice(before).some(entry=>entry.event.type==='ability.announced')).toBe(false);
    gateway.answer(gateway.pending()[0]!.id,{confirmed:true});
    if (branch === 'mastermind-trial') for (const seat of [2,3,4]) {
      await expect.poll(() => gateway.pending()[0]?.ownerSeat).toBe(seat);
      gateway.answer(gateway.pending()[0]!.id,'live');
    }
    await work;
    if (branch === 'mastermind-trial') expect(ctx.gameFlags.get(trialKey)).toMatchObject({winner:'evil'});
    else expect(state.players[1]!.alive).toBe(false);
  } finally { gateway.close(); await Promise.resolve(work).catch(()=>{}); }
});
