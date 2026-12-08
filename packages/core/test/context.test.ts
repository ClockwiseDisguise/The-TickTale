import {journalEntriesFor} from '../src/journal/index.js';
import type {EffectId} from '../src/status/status-effects.js';
import { describe, expect, it, vi } from 'vitest';
import type { DeathIntent } from '../src/death/death-intent.js';
import type { DeathResolver } from '../src/death/death-resolver.js';
import type { Team } from '../src/domain/alignment.js';
import type { GameState } from '../src/domain/game-state.js';
import type { DecisionId } from '../src/domain/ids.js';
import type { Player } from '../src/domain/player.js';
import type { Role } from '../src/domain/role.js';
import { createContextFactory, EngineContextError } from '../src/engine/context.js';
import type { ContextFactory } from '../src/engine/context.js';
import type { NightControl } from '../src/night/night-control.js';
import type { CharacterPlugin } from '../src/plugin/character-plugin.js';
import type { CharacterHooks, IdentityRegistrationEvent, StatusRegistrationEvent } from '../src/plugin/hooks.js';
import type { PluginState } from '../src/plugin/plugin-state.js';
import { createDecisionGateway, DecisionGatewayError } from '../src/ports/decision-gateway.js';
import type { DecisionGateway } from '../src/ports/decision-gateway.js';
import type { RandomSource } from '../src/ports/random-source.js';
import type { RegistrationOption } from '../src/registration/registration-context.js';
import type { QuestionSource } from '../src/storyteller/decision-point.js';
import { RoleChangeError } from '../src/rules/role-change.js';
import { createStubDecisionGateway } from '../src/testing/stub-decision-gateway.js';
import { makeRegistry, testPlayer, testState } from './night-test-kit.js';

const random: RandomSource = {
  next: () => 0,
  int: () => 0,
  pick: (items) => items[0]!,
  shuffle: (items) => items,
};

const ref = (seat: number, alive = true) => ({ seat, alive });

function plugin(
  id: string,
  team: Team,
  hooks: Partial<CharacterHooks> = {},
): CharacterPlugin {
  return { id, team, hooks: hooks as CharacterHooks };
}

function recordingDeath(): { resolver: DeathResolver; intents: DeathIntent[] } {
  const intents: DeathIntent[] = [];
  return {
    intents,
    resolver: {
      async submit(intent) {
        intents.push(intent);
        return { actuallyDied: [], preventedBy: [], chainTriggered: [] };
      },
    },
  };
}

interface Harness {
  readonly state: GameState;
  readonly factory: ContextFactory;
  readonly gateway: DecisionGateway;
  readonly intents: DeathIntent[];
  readonly pluginStates: Map<number, PluginState>;
  /** 宿主收到的换角回调，按座位序。 */
  readonly roleChanges: number[];
}

function setup(
  players: readonly Player[],
  plugins: readonly CharacterPlugin[],
  gateway: DecisionGateway = createDecisionGateway(),
  scriptRoles?: readonly string[],
  onPublicAnnouncement?: (entry: import('../src/journal/index.js').JournalEntry) => void,
): Harness {
  const state = testState('night', 0, [...players]);
  const death = recordingDeath();
  const pluginStates = new Map<number, PluginState>(
    state.players.map((player) => [player.seat, {}]),
  );
  const roleChanges: number[] = [];
  const factory = createContextFactory({
    onPublicAnnouncement, state,
    registry: makeRegistry(plugins),
    gateway,
    random,
    deathResolver: death.resolver,
    pluginStates,
    ...(scriptRoles ? { scriptRoles } : {}),
    onRoleChanged: (seat) => roleChanges.push(seat),
  });
  return { state, factory, gateway, intents: death.intents, pluginStates, roleChanges };
}

const washerwoman = plugin('washerwoman', 'townsfolk');
const imp = plugin('imp', 'demon');
const spy = plugin('spy', 'minion');

describe('context factory identity', () => {
  it('builds self from the authoritative record and keeps seat order', () => {
    const { state, factory } = setup(
      [
        testPlayer(1, { role: 'washerwoman' }),
        testPlayer(2, { role: 'imp', alignment: 'evil' }),
      ],
      [washerwoman, imp],
    );

    const context = factory.buildContext(state.players[0]!);

    expect(context.self).toEqual({
      seat: 1,
      alive: true,
      role: 'washerwoman',
      team: 'townsfolk',
      alignment: 'good',
      status: { alive: true, drunk: false, poisoned: false },
    });
    expect(context.players).toEqual([
      { ...context.self, actualAlive: true },
      { seat: 2, alive: true, actualAlive: true, role: 'imp', team: 'demon', alignment: 'evil', status: { alive: true, drunk: false, poisoned: false } },
    ]);
  });

  it('re-reads authority by seat and returns immutable snapshots on each read', () => {
    const { state, factory } = setup(
      [
        testPlayer(1, { role: 'washerwoman' }),
        testPlayer(2, { role: 'imp', alignment: 'evil' }),
      ],
      [washerwoman, imp],
    );

    const stale = { ...state.players[0]!, alive: false };
    const context = factory.buildContext(stale);
    expect(context.self.alive).toBe(true);

    const snapshot = context.players;
    state.players[1]!.alive = false;
    expect(snapshot[1]).toMatchObject(ref(2, true));
    expect(context.players[1]).toMatchObject(ref(2, false));

    const fresh = factory.buildContext(state.players[0]!);
    expect(fresh.players[1]).toMatchObject(ref(2, false));
  });

  it('reads detached snapshots from shared per-seat memory', () => {
    const { state, factory, pluginStates } = setup(
      [testPlayer(1, { role: 'washerwoman' })],
      [washerwoman, imp],
    );

    const first = factory.buildContext(state.players[0]!);
    const second = factory.buildContext(state.players[0]!);
    const night = factory.buildNightContext({
      owner: state.players[0]!,
      role: 'washerwoman',
      nightNumber: 2,
      night: { insert: () => {}, suppress: () => {}, suppressWake: () => {}, awaken: () => {} },
    });

    expect(first.state).toEqual(pluginStates.get(1));
    expect(first.state).not.toBe(pluginStates.get(1));
    expect(second.state).toEqual(first.state);
    expect(night.state).toEqual(first.state);
  });

  it('rejects unknown seats, unregistered roles and missing plugin state', () => {
    const { state, factory, pluginStates } = setup(
      [testPlayer(1, { role: 'washerwoman' })],
      [washerwoman],
    );

    expect(() => factory.buildContext(testPlayer(9))).toThrow(EngineContextError);
    expect(() =>
      factory.buildContext(testPlayer(1, { role: 'not-registered' })),
    ).toThrow(EngineContextError);

    pluginStates.delete(1);
    expect(() => factory.buildContext(state.players[0]!)).toThrow(EngineContextError);
  });
});

describe('context factory journal wiring', () => {
 it('uses the delivered demon identity for concealed-role information without losing storyteller truth', async () => {
   const hidden = {...plugin('test-concealed', 'outsider', {}), concealedInformationSource:true as const};
   const { state, factory } = setup([testPlayer(1, { role: 'test-concealed' }), testPlayer(2, { role: 'imp' })], [hidden, imp]);
   const context = factory.buildContext(state.players[0]!);
   await context.action.run('recognition', async () => {
     await context.informPlayer(ref(1), { type: 'identity', role: 'imp', alignment: 'evil' });
     await context.inform({ type: 'evilRecognition', demon: { seat: 1 }, minions: [{ seat: 2 }] });
   });
   const own = journalEntriesFor(state.journal, { kind: 'player', seat: 1 });
   expect(own.filter(entry => entry.event.type === 'information.received').every(entry => entry.event.type === 'information.received' && entry.event.displayRole === 'imp')).toBe(true);
   expect(JSON.stringify(own)).not.toContain('test-concealed');
   expect(state.journal.entries.some(entry => entry.event.type === 'action.started' && entry.event.role === 'test-concealed')).toBe(true);
 });
 it('allocates nested action steps within the scheduler group and keeps granted receipts safe',async()=>{
   const {state,factory,gateway}=setup([testPlayer(1,{role:'washerwoman'}),testPlayer(2,{role:'imp'})],[washerwoman,imp]);
   const context=factory.buildContext(state.players[0]!,{groupId:'night:1:7'});
   await context.informPlayer(ref(2),{type:'identity',role:'imp',alignment:'evil'});
   const pending=context.action.run('grant',async()=>context.action.run('child',async()=>context.chooseFor(ref(2)).player({prompt:'pick',candidates:[ref(1)],choiceOperation:'exchange'})));
   const decision=gateway.pending()[0]!;
   expect(decision.question).toMatchObject({presentation:{groupId:'night:1:7',stepIndex:1,parentActionId:expect.any(String)},roleId:'imp',grantedByOther:true,choiceOperation:'exchange'});
   gateway.answer(decision.id,[1]); await pending;
   expect(state.journal.entries.at(-1)).toMatchObject({presentation:(decision.question as QuestionSource).presentation,event:{type:'choice.made',displayRole:'imp',grantedByOther:true,choiceOperation:'exchange'}});
 });
 it('previews only pure protection predicates without opening registration or consuming state',async()=>{
   let actualCalls=0;
   const protectedRole=plugin('tea-lady','townsfolk',{passive:{deathImmunity:async()=>{actualCalls++;return true;},deathPreview:()=> 'needsRuling'}});
   const {state,factory,gateway,pluginStates}=setup([testPlayer(1,{role:'tea-lady'}),testPlayer(2,{role:'imp'})],[protectedRole,imp]);
   const context=factory.buildContext(state.players[1]!);
   const before=JSON.stringify({entries:state.journal.entries,pending:gateway.pending(),states:[...pluginStates]});
   await expect(context.preview.death(ref(2))).resolves.toMatchObject({state:'needsRuling',reasons:[],protected:false});
   expect(actualCalls).toBe(0);
   expect(JSON.stringify({entries:state.journal.entries,pending:gateway.pending(),states:[...pluginStates]})).toBe(before);
   await expect(context.preview.death(ref(2),{tags:['pierce']})).resolves.toMatchObject({state:'knownUnprotected',reasons:[]});
 });
 it('records delivered information for its recipient and correlates accepted choices', async () => {
   const {state,factory}=setup([testPlayer(1,{role:'washerwoman'}),testPlayer(2,{role:'imp'})],[washerwoman,imp],createStubDecisionGateway([[2]]));
   const context=factory.buildContext(state.players[0]!);
   await context.action.run('investigate',async()=>{
     await context.choose.player({prompt:'pick',candidates:[ref(2)]});
     await context.informPlayer(ref(2),{type:'noMinions'});
     context.action.resolve({outcome:'effective'});
   });
   expect(state.journal.entries.map(e=>e.event.type)).toEqual(['action.started','choice.made','information.received','action.resolved']);
   expect(new Set(state.journal.entries.map(e=>e.actionId)).size).toBe(1);
   expect(state.journal.entries.map(e=>e.presentation?.stepIndex)).toEqual([0,1,2,3]);
   expect(journalEntriesFor(state.journal,{kind:'player',seat:1}).every(entry=>entry.presentation===undefined)).toBe(true);
   expect(state.journal.entries[2]).toMatchObject({audience:{kind:'seat',seat:2},event:{recipientSeat:2,actualMessage:{type:'noMinions'}}});
   expect(context.action.id).toBeUndefined();
 });
 it('restores action scope on errors without recording pass or resolution', async()=>{
   const {state,factory}=setup([testPlayer(1,{role:'washerwoman'})],[washerwoman]);
   const context=factory.buildContext(state.players[0]!);
   await expect(context.action.run('failed',async()=>{throw new Error('broken');})).rejects.toThrow('broken');
   expect(context.action.id).toBeUndefined();
   expect(state.journal.entries.map(e=>e.event.type)).toEqual(['action.started']);
 });
});

describe('journal effect lifecycle',()=>{
 it('records layer lifecycle and only actual aggregate changes with original action causality',async()=>{
  const {state,factory}=setup([testPlayer(1,{role:'washerwoman'})],[washerwoman]);
  const ctx=factory.buildContext(state.players[0]!);
  let first!:EffectId;let second!:EffectId;let origin!:string;
  await ctx.action.run('poison',async()=>{
   origin=ctx.action.id!;
   await ctx.update(d=>{first=d.effects.create({target:1,kind:'poisoned'});second=d.effects.create({target:1,kind:'poisoned'});});
  });
  await ctx.update(d=>d.effects.suspend(first,{reason:'test'}));
  await ctx.update(d=>d.effects.end(second));
  await ctx.update(d=>d.effects.resume(first,{reason:'test'}));
  await ctx.update(d=>d.effects.end(first));
  expect(state.journal.entries.filter(e=>e.event.type==='status.changed').map(e=>e.event)).toEqual([
   {type:'status.changed',seat:1,before:{drunk:false,poisoned:false},after:{drunk:false,poisoned:true}},
   {type:'status.changed',seat:1,before:{drunk:false,poisoned:true},after:{drunk:false,poisoned:false}},
   {type:'status.changed',seat:1,before:{drunk:false,poisoned:false},after:{drunk:false,poisoned:true}},
   {type:'status.changed',seat:1,before:{drunk:false,poisoned:true},after:{drunk:false,poisoned:false}},
  ]);
  const effects=state.journal.entries.filter(e=>e.event.type==='effect.changed');
  expect(effects).toHaveLength(6);
  expect(effects.every(e=>e.event.type==='effect.changed'&&e.event.originActionId===origin)).toBe(true);
  expect(journalEntriesFor(state.journal,{kind:'player',seat:1})).toEqual([]);
  const length=state.journal.entries.length;
  await ctx.update(()=>{});
  await expect(ctx.update(()=>{throw new Error('cancel');})).rejects.toThrow('cancel');
  expect(state.journal.entries).toHaveLength(length);
 });
 it('keeps established protection private to truth even though the choice is known',async()=>{
  const {state,factory}=setup([testPlayer(1,{role:'washerwoman'})],[washerwoman]);
  const ctx=factory.buildContext(state.players[0]!);
  ctx.action.state({key:'protection',targetSeat:1,state:'active'});
  expect(state.journal.entries[0]).toMatchObject({audience:{kind:'truth'},event:{type:'privateState.changed',targetSeat:1}});
  expect(journalEntriesFor(state.journal,{kind:'player',seat:1})).toEqual([]);
 });
});

it('correlates host facts with current action while preserving earlier effect origin',async()=>{
 const registering=plugin('spy','minion',{
  onIdentityRegistration:async(_ctx,event)=>({...event.truth,role:'imp',team:'demon',alignment:'evil'}),
  onStatusRegistration:async(_ctx,event)=>({...event.truth,drunk:true}),
 });
 const {state,factory}=setup([testPlayer(1,{role:'washerwoman'}),testPlayer(2,{role:'spy',alive:false})],[washerwoman,registering,imp],createStubDecisionGateway([[2]]));
 const ctx=factory.buildContext(state.players[0]!);
 let effect!:EffectId;let origin!:string;
 await ctx.action.run('create',async()=>{origin=ctx.action.id!;await ctx.update(d=>{effect=d.effects.create({target:1,kind:'poisoned'});});});
 const offset=state.journal.entries.length;
 let current!:string;
 await ctx.action.run('later',async()=>{
  current=ctx.action.id!;
  await ctx.choose.player({prompt:'pick',candidates:[ref(2,false)]});
  await ctx.update(d=>d.effects.end(effect));
  await ctx.registration.identity(ref(2,false),'role');
  await ctx.registration.status(ref(2,false));
  await ctx.changeRole(ref(2,false),'imp');
  await ctx.revive(ref(2,false));
 });
 const facts=state.journal.entries.slice(offset);
 expect(facts.map(e=>e.event.type)).toEqual(['action.started','choice.made','effect.changed','status.changed','registration.resolved','registration.resolved','identity.changed','life.changed']);
 expect(facts.every(e=>e.actionId===current)).toBe(true);
 expect(current).not.toBe(origin);
 expect(facts[2]).toMatchObject({actionId:current,event:{type:'effect.changed',state:'ended',originActionId:origin}});
});

describe('context factory kill / revive', () => {
  it('defaults sourceSeat to self and merges host tags with plugin tags', async () => {
    const { state, factory, intents } = setup(
      [testPlayer(1, { role: 'washerwoman' }), testPlayer(2, { role: 'imp', alignment: 'evil' })],
      [washerwoman, imp],
    );

    const plain = factory.buildContext(state.players[0]!);
    await plain.kill(ref(2));
    expect(intents[0]).toMatchObject({
      target: ref(2),
      sourceSeat: 1,
      tags: [],
    });

    await plain.kill(ref(2), { tags: ['execution'] });
    expect(intents[1]).toMatchObject({ sourceSeat: 1, tags: ['execution'] });

    await plain.kill(ref(2), { tags: ['pierce'], sourceSeat: 3 });
    expect(intents[2]).toMatchObject({ sourceSeat: 3, tags: ['pierce'] });

    const hostTagged = factory.buildContext(state.players[0]!, {
      tags: ['demon-ability'],
    });
    await hostTagged.kill(ref(2), { tags: ['demon-ability', 'pierce'] });
    expect(intents[3]).toMatchObject({
      source: hostTagged.ability.instanceId,
      sourceSeat: 1,
      tags: ['demon-ability', 'pierce'],
    });
  });

  it('revives through the real action and calls night.awaken', async () => {
    const { state, factory } = setup(
      [
        testPlayer(1, { role: 'washerwoman' }),
        testPlayer(2, { role: 'imp', alignment: 'evil', alive: false }),
      ],
      [washerwoman, imp],
    );
    const control: NightControl = {
      insert: vi.fn(),
      suppress: vi.fn(),
      suppressWake: vi.fn(),
      awaken: vi.fn(),
    };
    const context = factory.buildNightContext({
      owner: state.players[0]!,
      role: 'washerwoman',
      nightNumber: 2,
      night: control,
    });

    await context.revive(ref(2, false));

    expect(state.players[1]!.alive).toBe(true);
    expect(control.awaken).toHaveBeenCalledWith(ref(2), { revived: true });
    expect(state.journal.entries.some((entry) => entry.event.type === 'life.changed')).toBe(true);
  });
});

describe('context factory changeRole', () => {
  it('runs the old role cleanup, rewrites the role and notifies the host', async () => {
    const calls: string[] = [];
    const spy = plugin('spy', 'minion', {
      onAbilityLost: async (ctx, event) => {
        calls.push(`${event.reason}:${ctx.self.role}`);
      },
    });
    const { state, factory, roleChanges } = setup(
      [
        testPlayer(1, { role: 'washerwoman' }),
        testPlayer(2, { role: 'spy', alignment: 'evil' }),
      ],
      [washerwoman, spy, imp],
    );
    const context = factory.buildContext(state.players[0]!);

    await context.changeRole(ref(2), 'imp');

    expect(calls).toEqual(['roleChange:spy']);
    expect(state.players[1]!.role).toBe('imp');
    expect(roleChanges).toEqual([2]);
  });

  it('rejects an unregistered role or an empty seat without notifying the host', async () => {
    const { state, factory, roleChanges } = setup(
      [testPlayer(1, { role: 'washerwoman' }), testPlayer(2, { role: 'imp', alignment: 'evil' })],
      [washerwoman, imp],
    );
    const context = factory.buildContext(state.players[0]!);

    await expect(context.changeRole(ref(2), 'not-registered')).rejects.toBeInstanceOf(
      RoleChangeError,
    );
    await expect(context.changeRole(ref(9), 'imp')).rejects.toBeInstanceOf(RoleChangeError);
    expect(state.players[1]!.role).toBe('imp');
    expect(roleChanges).toEqual([]);
  });

  it('does not notify the host when the role is unchanged', async () => {
    const { state, factory, roleChanges } = setup(
      [testPlayer(1, { role: 'washerwoman' })],
      [washerwoman],
    );
    const context = factory.buildContext(state.players[0]!);

    await context.changeRole(ref(1), 'washerwoman');

    expect(roleChanges).toEqual([]);
  });
});

describe('context factory registration', () => {

  it('routes status through the target plugin with self as asker', async () => {
    let seen: StatusRegistrationEvent | undefined;
    const observed = plugin('zombuul', 'demon', {
      onStatusRegistration: (_ctx, event) => {
        seen = event;
        return { ...event.truth, alive: true };
      },
    });
    const { state, factory } = setup(
      [
        testPlayer(1, { role: 'washerwoman' }),
        testPlayer(2, { role: 'zombuul', alignment: 'evil', alive: false }),
      ],
      [washerwoman, observed],
    );

    const context = factory.buildContext(state.players[0]!);

    await expect(context.registration.status(ref(2, false))).resolves.toEqual({
      alive: true,
      drunk: false,
      poisoned: false,
    });
    expect(seen).toEqual({
      askerSeat: 1,
      truth: { alive: false, drunk: false, poisoned: false },
    });
    await expect(Promise.resolve(context.players[1]!.status)).resolves.toEqual({
      alive: false,
      drunk: false,
      poisoned: false,
    });
  });

  it('routes perceive through the target plugin and caches per context', async () => {
    let calls = 0;
    let seen: IdentityRegistrationEvent | undefined;
    const lyingSpy = plugin('spy', 'minion', {
      onIdentityRegistration: (_ctx, event) => {
        calls += 1;
        seen = event;
        return { seat: event.truth.seat, role: 'imp', team: 'demon', alignment: 'evil' };
      },
    });
    const { state, factory } = setup(
      [testPlayer(1, { role: 'washerwoman' }), testPlayer(2, { role: 'spy', alignment: 'evil' })],
      [washerwoman, imp, lyingSpy],
    );
    const context = factory.buildContext(state.players[0]!);

    await expect(context.registration.identity(ref(2), 'role')).resolves.toEqual({
      seat: 2,
      role: 'imp',
      team: 'demon',
      alignment: 'evil',
    });
    await context.registration.identity(ref(2), 'role');
    expect(calls).toBe(1);
    expect(seen).toEqual({
      askerSeat: 1,
      reading: 'role',
      query: {askerSeat: 1, targetSeat: 2, reading: 'role', abilityRole: 'washerwoman',
        abilityInstanceId: 'ability:1:washerwoman:1', abilityMode: 'actual', actionId:'game-1:a1', actionKey:'passive'},
      truth: { seat: 2, role: 'spy', team: 'minion', alignment: 'evil' },
    });
    context.action.resolve({outcome:'noChange'});
    expect(state.journal.entries.filter(entry => ['registration.resolved','action.resolved'].includes(entry.event.type)))
      .toEqual(expect.arrayContaining([expect.objectContaining({actionId:'game-1:a1',event:expect.objectContaining({type:'registration.resolved'})}),
        expect.objectContaining({actionId:'game-1:a1',event:expect.objectContaining({type:'action.resolved'})})]));

    await expect(Promise.resolve({ seat: 2, role: context.players[1]!.role, team: context.players[1]!.team, alignment: context.players[1]!.alignment })).resolves.toEqual({
      seat: 2,
      role: 'spy',
      team: 'minion',
      alignment: 'evil',
    });

    const next = factory.buildContext(state.players[0]!);
    await next.registration.identity(ref(2), 'role');
    expect(calls).toBe(2);
  });

  it('filters candidates by registered role/team/alignment, death and exclusions', async () => {
    const maskedSpy = plugin('spy', 'minion', {
      onIdentityRegistration: (_ctx, event) => ({
        ...event.truth,
        alignment: 'good',
      }),
    });
    const { state, factory } = setup(
      [
        testPlayer(1, { role: 'washerwoman' }),
        testPlayer(2, { role: 'imp', alignment: 'evil' }),
        testPlayer(3, { role: 'imp', alignment: 'evil', alive: false }),
        testPlayer(4, { role: 'spy', alignment: 'evil' }),
      ],
      [washerwoman, imp, maskedSpy],
    );
    const context = factory.buildContext(state.players[0]!);

    await expect(context.registration.candidates()).resolves.toEqual([ref(1), ref(2), ref(4)]);
    await expect(context.registration.candidates({ includeDead: true })).resolves.toEqual([
      ref(1),
      ref(2),
      ref(3, false),
      ref(4),
    ]);
    await expect(context.registration.candidates({ alignment: 'evil' })).resolves.toEqual([ref(2)]);
    await expect(
      context.registration.candidates({ alignment: 'evil', includeDead: true }),
    ).resolves.toEqual([ref(2), ref(3, false)]);
    await expect(context.registration.candidates({ team: 'townsfolk' })).resolves.toEqual([ref(1)]);
    await expect(context.registration.candidates({ role: 'imp' })).resolves.toEqual([ref(2)]);
    await expect(context.registration.candidates({ exclude: [2] })).resolves.toEqual([ref(1), ref(4)]);
  });

  it('lists registered roles by team and limits them to the current script', async () => {
    const { state, factory } = setup(
      [testPlayer(1, { role: 'washerwoman' }), testPlayer(2, { role: 'imp', alignment: 'evil' })],
      [washerwoman, imp, spy],
    );
    const context = factory.buildContext(state.players[0]!);

    expect(context.scriptRoles.filter(role => role.team === 'townsfolk').map(role => role.id)).toEqual(['washerwoman']);
    expect(context.scriptRoles.filter(role => role.team === 'minion').map(role => role.id)).toEqual(['spy']);
    expect(context.scriptRoles.filter(role => role.team === 'demon').map(role => role.id)).toEqual(['imp']);
    expect(context.scriptRoles.filter(role => role.team === 'outsider').map(role => role.id)).toEqual([]);

    const scripted = setup(
      [testPlayer(1, { role: 'washerwoman' }), testPlayer(2, { role: 'imp', alignment: 'evil' })],
      [washerwoman, imp, spy],
      createDecisionGateway(),
      ['washerwoman', 'imp'],
    );
    const scriptedContext = scripted.factory.buildContext(scripted.state.players[0]!);

    expect(scriptedContext.scriptRoles.filter(role => role.team === 'minion').map(role => role.id)).toEqual([]);
    expect(scriptedContext.scriptRoles.filter(role => role.team === 'demon').map(role => role.id)).toEqual(['imp']);
  });

  it('uses independent role and alignment readings when filtering both dimensions', async () => {
    const readings: string[] = [];
    const masked = plugin('spy', 'minion', { onIdentityRegistration(_ctx, event) {
      readings.push(event.reading);
      return event.reading === 'role'
        ? { ...event.truth, role: 'imp', team: 'demon' }
        : { ...event.truth, alignment: 'good' };
    } });
    const { state, factory } = setup([testPlayer(1, { role: 'spy', alignment: 'evil' })], [masked, imp]);
    const context = factory.buildContext(state.players[0]!);
    await expect(context.registration.candidates({ team: 'demon', alignment: 'good' })).resolves.toEqual([ref(1)]);
    expect(readings).toEqual(['role', 'alignment']);
    await expect(context.registration.candidates({ role: 'imp', alignment: 'good' })).resolves.toEqual([ref(1)]);
    expect(readings).toEqual(['role', 'alignment']);
  });
});

describe('context factory choose wiring', () => {
  it('assigns player choice IDs independently of hidden decisions and other players', async () => {
    async function ownId(hidden: boolean) {
      const {state, factory, gateway} = setup([
        testPlayer(1, {role: 'washerwoman'}), testPlayer(2, {role: 'imp'}),
      ], [washerwoman, imp]);
      if (hidden) {
        const hostQuestion = factory.buildContext(state.players[1]!).storyteller.decide({type: 'chooseAlignment', prompt: 'hidden'});
        gateway.answer(gateway.pending()[0]!.id, 'good');
        await hostQuestion;
        const otherChoice = factory.buildContext(state.players[1]!).choose.player({prompt: 'other', candidates: [ref(1)]});
        gateway.answer(gateway.pending()[0]!.id, [1]);
        await otherChoice;
      }
      const choice = factory.buildContext(state.players[0]!).choose.player({prompt: 'own', candidates: [ref(2)]});
      const id = gateway.pending()[0]!.id;
      gateway.answer(id, [2]);
      await choice;
      return id;
    }
    expect(await ownId(true)).toBe(await ownId(false));
  });
  it('opens a choose decision owned by self and validates the picked seats', async () => {
    const { state, factory, gateway } = setup(
      [testPlayer(1, { role: 'washerwoman' }), testPlayer(2, { role: 'imp', alignment: 'evil' })],
      [washerwoman, imp],
    );
    const context = factory.buildContext(state.players[0]!);
    const candidates = [ref(1), ref(2)];

    const pending = context.choose.player({ prompt: 'pick one', candidates });
    const [decision] = gateway.pending();
    expect(decision).toMatchObject({ kind: 'choose', ownerSeat: 1 });
    expect(decision?.question).toMatchObject({
      type: 'choosePlayer',
      prompt: 'pick one',
      candidates,
      count: { min: 1, max: 1 },
    });

    expect(() => gateway.answer(decision!.id, [9])).toThrow(DecisionGatewayError);
    expect(gateway.pending()).toHaveLength(1);

    gateway.answer(decision!.id, [{ seat: 2 }]);
    await expect(pending).resolves.toEqual(ref(2));
  });

  it('keeps the pending display counts separate from the gateway answer constraint', async () => {
    const { factory, state, gateway } = setup([testPlayer(1, { role: 'washerwoman' }), testPlayer(2, { role: 'imp' })], [washerwoman, imp]);
    const context = factory.buildContext(state.players[0]!);
    const candidates = [ref(1), ref(2)];
    const result = context.choose.players({ prompt: 'pick a pair or pass', candidates, count: 2, optional: true, choiceOperation: 'kill', choiceIndex: 2, choiceTotal: 3 });
    const pending = gateway.pending()[0]!;
    expect(pending.question).toMatchObject({ choiceOperation: 'kill', choiceIndex: 2, choiceTotal: 3 });
    const display = pending.question as { count: { allowedCounts: number[] } };
    display.count.allowedCounts.push(1);
    expect(() => gateway.answer(pending.id, [1])).toThrow(DecisionGatewayError);
    expect(gateway.pending()[0]?.id).toBe(pending.id);
    gateway.answer(pending.id, [1, 2]);
    await expect(result).resolves.toEqual(candidates);
    expect(state.journal.entries.at(-1)?.event).toMatchObject({ choiceOperation: 'kill', choiceIndex: 2, choiceTotal: 3 });
  });

  it('supports counted and optional player choices', async () => {
    const { state, factory, gateway } = setup(
      [
        testPlayer(1, { role: 'washerwoman' }),
        testPlayer(2, { role: 'imp', alignment: 'evil' }),
        testPlayer(3, { role: 'spy', alignment: 'evil' }),
      ],
      [washerwoman, imp, spy],
    );
    const context = factory.buildContext(state.players[0]!);
    const candidates = [ref(1), ref(2), ref(3)];

    const two = context.choose.players({ prompt: 'pick two', candidates, count: 2 });
    const counted = gateway.pending()[0]!;
    expect(counted.question).toMatchObject({ count: { min: 2, max: 2 } });
    expect(() => gateway.answer(counted.id, [1])).toThrow(DecisionGatewayError);
    gateway.answer(counted.id, [1, 2]);
    await expect(two).resolves.toEqual([ref(1), ref(2)]);

    const maybe = context.choose.player({
      prompt: 'maybe one',
      candidates,
      optional: true,
    });
    const optional = gateway.pending()[0]!;
    expect(optional.question).toMatchObject({ count: { min: 0, max: 1 } });
    gateway.answer(optional.id, []);
    await expect(maybe).resolves.toBeUndefined();
  });

  it('canonicalizes role candidates and allows null only when optional', async () => {
    const { state, factory, gateway } = setup(
      [testPlayer(1, { role: 'washerwoman' })],
      [washerwoman, imp, spy],
    );
    const context = factory.buildContext(state.players[0]!);
    const candidates: Role[] = [
      { id: 'imp', name: '小恶魔', team: 'demon' },
      { id: 'spy', name: '间谍', team: 'minion' },
    ];

    const chosen = context.choose.role({ prompt: 'pick role', candidates });
    const decision = gateway.pending()[0]!;
    expect(decision.question).toMatchObject({ type: 'chooseRole', candidates });
    expect(() => gateway.answer(decision.id, 'washerwoman')).toThrow(DecisionGatewayError);
    gateway.answer(decision.id, 'spy');
    await expect(chosen).resolves.toEqual(candidates[1]);

    const maybe = context.choose.role({ prompt: 'maybe role', candidates, optional: true });
    expect(gateway.pending()[0]!.question).toMatchObject({ optional: true });
    gateway.answer(gateway.pending()[0]!.id, null);
    await expect(maybe).resolves.toBeUndefined();
  });
});

describe('context factory storyteller wiring', () => {
  it('opens storyteller decisions without an owner seat and validates answers', async () => {
    const { state, factory, gateway } = setup(
      [testPlayer(1, { role: 'washerwoman' })],
      [washerwoman],
    );
    const context = factory.buildContext(state.players[0]!);

    const pending = context.storyteller.decide({
      type: 'chooseAlignment',
      prompt: 'which side is ahead?',
    });
    const decision = gateway.pending()[0]!;
    expect(decision.kind).toBe('storyteller');
    expect(decision.ownerSeat).toBeUndefined();
    expect(decision.question).toEqual({
      type: 'chooseAlignment',
      prompt: 'which side is ahead?',
      actorSeat: 1,
      roleId: 'washerwoman',
      presentation: {actionId:'game-1:a1',groupId:'game-1:a1',stepIndex:0},
    });

    expect(() => gateway.answer(decision.id, 'neutral')).toThrow(DecisionGatewayError);
    gateway.answer(decision.id, 'evil');
    await expect(pending).resolves.toBe('evil');
  });

  it('parses freeform answers through the question schema', async () => {
    const { state, factory, gateway } = setup(
      [testPlayer(1, { role: 'washerwoman' })],
      [washerwoman],
    );
    const context = factory.buildContext(state.players[0]!);

    const pending = context.storyteller.decide({
      type: 'freeform',
      prompt: 'give me ok',
      schema: {
        parse(value) {
          if (value !== 'ok') {
            throw new Error('expected ok');
          }
          return value;
        },
      },
    });
    gateway.answer(gateway.pending()[0]!.id, 'ok');
    await expect(pending).resolves.toBe('ok');
    expect(state.journal.entries.at(-1)).toMatchObject({audience:{kind:'truth'},event:{type:'ruling.made',rule:'freeform',answer:'ok'}});
  });

  it('validates registration answers against the allowed shapes and registry', async () => {
    const { state, factory, gateway } = setup(
      [
        testPlayer(1, { role: 'washerwoman' }),
        testPlayer(2, { role: 'spy', alignment: 'evil' }),
      ],
      [washerwoman, imp, spy],
    );
    const context = factory.buildContext(state.players[0]!);

    const pending = context.storyteller.decide({
      type: 'registerPlayer',
      prompt: 'register seat 2',
      player: ref(2),
      allowed: [{ role: 'spy' }, { role: 'imp' }],
    });
    const decision = gateway.pending()[0]!;

    expect(() => gateway.answer(decision.id, { role: 'not-a-role' })).toThrow(
      DecisionGatewayError,
    );
    expect(() => gateway.answer(decision.id, { role: 'washerwoman' })).toThrow(
      DecisionGatewayError,
    );
    expect(() => gateway.answer(decision.id, { role: 'imp', alignment: 'evil' })).toThrow(
      DecisionGatewayError,
    );
    expect(() => gateway.answer(decision.id, { team: 'demon' })).toThrow(DecisionGatewayError);
    expect(() => gateway.answer(decision.id, {})).toThrow(DecisionGatewayError);
    gateway.answer(decision.id, { role: 'imp' });
    await expect(pending).resolves.toEqual({ role: 'imp' });
  });

  it('accepts a subset of one allowed option, never a superset', async () => {
    const { state, factory, gateway } = setup(
      [
        testPlayer(1, { role: 'washerwoman' }),
        testPlayer(2, { role: 'spy', alignment: 'evil' }),
      ],
      [washerwoman, imp, spy],
    );
    const context = factory.buildContext(state.players[0]!);

    const subset = context.storyteller.decide({
      type: 'registerPlayer',
      prompt: 'subset',
      player: ref(2),
      allowed: [
        { role: 'imp', team: 'demon', alignment: 'evil' },
        { alignment: 'evil' },
      ] satisfies RegistrationOption[],
    });
    gateway.answer(gateway.pending()[0]!.id, { team: 'demon' });
    await expect(subset).resolves.toEqual({ team: 'demon' });

    const superset = context.storyteller.decide({
      type: 'registerPlayer',
      prompt: 'superset',
      player: ref(2),
      allowed: [{ alignment: 'evil' }],
    });
    expect(() =>
      gateway.answer(gateway.pending()[0]!.id, { role: 'imp', alignment: 'evil' }),
    ).toThrow(DecisionGatewayError);
    gateway.answer(gateway.pending()[0]!.id, { alignment: 'evil' });
    await expect(superset).resolves.toEqual({ alignment: 'evil' });
  });


  it('issues stable per-game ids instead of relying on the gateway counter', async () => {
    const players = [testPlayer(1, { role: 'washerwoman' })];
    const first = setup(players, [washerwoman]);
    const context = first.factory.buildContext(first.state.players[0]!);

    const a = context.storyteller.decide({ type: 'chooseAlignment', prompt: 'a' });
    const b = context.storyteller.decide({ type: 'chooseAlignment', prompt: 'b' });
    expect(first.gateway.pending().map((decision) => decision.id)).toEqual([
      'game-1:d1',
      'game-1:d2',
    ]);

    first.gateway.answer('game-1:d1' as DecisionId, 'good');
    first.gateway.answer('game-1:d2' as DecisionId, 'evil');
    await Promise.all([a, b]);

    // 重放从同一状态重新开始时，第一条决策点又拿到同一个 id。
    const replay = setup(players, [washerwoman]);
    const replayContext = replay.factory.buildContext(replay.state.players[0]!);
    const reopened = replayContext.storyteller.decide({
      type: 'chooseAlignment',
      prompt: 'a',
    });
    expect(replay.gateway.pending()[0]?.id).toBe('game-1:d1');
    replay.gateway.answer(replay.gateway.pending()[0]!.id, 'good');
    await reopened;
  });
});

describe('context factory night context', () => {
  it('adds nightNumber and the real NightControl, keeping the actual ability role', () => {
    const { state, factory, pluginStates } = setup(
      [
        testPlayer(1, { role: 'washerwoman' }),
        testPlayer(2, { role: 'imp', alignment: 'evil' }),
      ],
      [washerwoman, imp],
    );
    const control: NightControl = {
      insert: vi.fn(),
      suppress: vi.fn(),
      suppressWake: vi.fn(),
      awaken: vi.fn(),
    };

    const night = factory.buildNightContext({
      owner: state.players[0]!,
      role: 'washerwoman',
      nightNumber: 3,
      night: control,
    });

    expect(night.self).toEqual({
      seat: 1,
      alive: true,
      role: 'washerwoman',
      team: 'townsfolk',
      alignment: 'good',
      status: { alive: true, drunk: false, poisoned: false },
    });
    expect(night.ability.role).toBe('washerwoman');
    expect(night.nightNumber).toBe(3);
    expect(night.night).toBe(control);
    expect(night.state).toEqual(pluginStates.get(1));
  });

  it('gives non-night contexts a no-op NightControl', () => {
    const { state, factory } = setup(
      [testPlayer(1, { role: 'washerwoman' }), testPlayer(2, { role: 'imp', alignment: 'evil' })],
      [washerwoman, imp],
    );
    const context = factory.buildContext(state.players[0]!);

    expect(() => {
      context.night.insert(async () => {}, { order: 1 });
      context.night.suppress(ref(2));
      context.night.awaken(ref(1));
    }).not.toThrow();
  });
});

describe('context factory gateway errors', () => {
  it('propagates a closed gateway from choice and storyteller verbs', async () => {
    const gateway = createStubDecisionGateway();
    gateway.close();
    const { state, factory } = setup(
      [testPlayer(1, { role: 'washerwoman' })],
      [washerwoman],
      gateway,
    );
    const context = factory.buildContext(state.players[0]!);

    await expect(
      context.choose.player({ prompt: 'pick', candidates: [ref(1)] }),
    ).rejects.toBeInstanceOf(DecisionGatewayError);
    await expect(
      context.storyteller.decide({ type: 'chooseAlignment', prompt: 'a' }),
    ).rejects.toBeInstanceOf(DecisionGatewayError);
  });
});

it('notifies the host once for each deliberate public announcement', async () => {
  const announcements: string[] = [];
  const h = setup([testPlayer(1, {role: 'speaker', alive: false})], [plugin('speaker','townsfolk')], undefined, undefined,
    entry => announcements.push(entry.event.type));
  const ctx = h.factory.buildContext(h.state.players[0]!);
  await ctx.announceLife(ref(1, false));
  await ctx.announceLife(ref(1, false));
  await ctx.announce('Visible', {key: 'test', seat: 1, value: true});
  expect(announcements).toEqual(['life.announced', 'ability.announced']);
});
