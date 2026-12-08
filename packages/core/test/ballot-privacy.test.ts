import { expect, it } from 'vitest';
import { createDecisionGateway, createGameLoop, createInteractionRegistry, projectGameView, publicVoteBalance, recordGameEvent } from '../src/index.js';
import type { CharacterPlugin, PostVoteEvent } from '../src/index.js';
import { createTestHost } from './production-test-host.js';
import { makeRegistry, testPlayer, testState } from './night-test-kit.js';

it('freezes each ballot and preserves secret spending across a later public ballot', async () => {
  const events: PostVoteEvent[] = [];
  const capturedDrafts: unknown[] = [];
  const mask: CharacterPlugin = { id: 'veil', team: 'townsfolk', hooks: {
    passive: {
      voteVisibility: ctx => ctx.ability.impaired ? 'public' : 'blind',
      voteSettlement: async (ctx, draft) => {
        if (ctx.ability.mode === 'actual') {
          await ctx.interactions.emit({type:'voteSettlement',event:draft});
        }
        return false;
      },
    },
    onPostVote: async (_ctx, event) => { events.push(event); },
  } };
  const registry = {...makeRegistry([mask, {id:'foil',team:'demon',hooks:{}}]), interactions: createInteractionRegistry([{
    id:'veil-foil', participants:['veil','foil'], revision:'1', source:{url:'https://example.org',checkedAt:'2026-12-08'},
    publicText:'Observe a ballot', support:'automatic', hooks:{onEvent: (_ctx, event) => {
      if (event.type !== 'voteSettlement') return;
      const {rawBallots, visibility} = event.event;
      const ballot = rawBallots?.find(b => b.voter.seat === 1);
      capturedDrafts.push({visibility, raw:ballot?.votes, frozen:!!rawBallots && Object.isFrozen(rawBallots) && Object.isFrozen(ballot?.voter)});
    }},
  }], 'test')};
  const state = testState('day', 2, [testPlayer(1, {alive: false, votes: 1}), testPlayer(2),
    testPlayer(3), testPlayer(4), testPlayer(5, {role: 'foil', alignment: 'evil'})]);
  recordGameEvent(state,{audience:{kind:'public'},event:{type:'life.announced',seat:1,alive:false}});
  const gateway = createDecisionGateway({onOpened: decision => queueMicrotask(() => gateway.answer(decision.id,
    decision.kind === 'storyteller' ? {confirmed: true} : {votes: Number([1,2].includes(decision.ownerSeat!))}))});
  const {factory, deathResolver} = createTestHost(state, registry, gateway);
  const loop = createGameLoop({state, registry, gateway, contexts: factory, deathResolver});
  const owner = factory.buildContext(state.players[2]!);
  await owner.grantAbility!({role: 'veil', mode: 'simulated'});
  await loop.acceptNomination({nominator: 2, nominee: 3});
  const token = state.dayState.acceptedNomination!.token;
  expect(state.dayState.acceptedNomination!.voteVisibility).toBeUndefined();
  const grant = await owner.grantAbility!({role: 'veil'});
  expect(loop.prepareVoteVisibility(token)).toBe('blind');
  await owner.revokeAbility!(grant.id);
  expect(loop.prepareVoteVisibility(token)).toBe('blind');
  const first = await loop.startVote(token);
  expect(first.outcome).toMatchObject({votes: 2, result: 'passed', visibility:'blind', tallyConcealed:true});
  expect(state.players[0]!.votes).toBe(0);
  expect(publicVoteBalance(state,state.players[0]!)).toBe(1);
  const projected = projectGameView(state, {kind:'spectator'});
  expect(projected.players[0]).toMatchObject({deadVoteAvailable: true});
  expect(projectGameView(state,{kind:'player',seat:1}).players[0]).toMatchObject({deadVoteAvailable: false});
  expect(projectGameView(state,{kind:'player',seat:2}).players[0]).toMatchObject({deadVoteAvailable: true});
  expect(projected.dayState).toMatchObject({pendingExecution: null, nominations: [{nominator:2,nominee:3,visibility:'blind'}]});
  expect(projected.dayState.nominations[0]).not.toHaveProperty('votes');
  expect(projected.dayState.nominations[0]).not.toHaveProperty('result');
  expect(projected.journal.filter(e => e.event.type.startsWith('vote.')).map(e => e.event)).toEqual([
    {type:'vote.completed',nominator:2,nominee:3,visibility:'blind'},
  ]);
  expect(projectGameView(state, {kind:'storyteller'}).dayState).toMatchObject({pendingExecution:3,nominations:[{votes:2,result:'passed'}]});
  await loop.acceptNomination({nominator: 4, nominee: 2});
  const nextToken = state.dayState.acceptedNomination!.token;
  expect(loop.prepareVoteVisibility(nextToken)).toBe('public');
  state.players[3]!.role = 'veil';
  expect((await loop.startVote(nextToken)).outcome.votes).toBe(1);
  const next = events.at(-1)!;
  expect(capturedDrafts).toEqual([{visibility:'public', raw:1, frozen:true}]);
  expect(next.rawBallots.find(b => b.voter.seat === 1)?.votes).toBe(1);
  expect(next.ballots.some(b => b.voter.seat === 1)).toBe(false);
  const publicEvents = projectGameView(state,{kind:'player',seat:2}).journal.map(e => e.event);
  expect(publicEvents.filter(e => e.type === 'vote.settled' || e.type === 'vote.cast')).toEqual([]);
  const shown = publicEvents.find(e => e.type === 'vote.handsShown');
  expect(shown?.type === 'vote.handsShown' && shown.casts.find(cast => cast.voter === 1)).toEqual({voter:1,inFavor:true});
  await loop.endDay();
  expect(publicVoteBalance(state,state.players[0]!)).toBe(0);
  expect(projectGameView(state,{kind:'spectator'}).players[0]).toMatchObject({deadVoteAvailable:false});
});

it('projects the same history for a tie, an invalidation, and an outright rejection', async () => {
  async function scenario(variant: 'tie' | 'invalid' | 'low') {
    let round = 0;
    const registry = makeRegistry([{id:'veil',team:'townsfolk',hooks:{passive:{
      voteVisibility: () => 'blind', voteSettlement: () => round === 2 && variant === 'invalid',
    }}}]);
    const state = testState('day',1,[testPlayer(1,{role:'veil'}),testPlayer(2),testPlayer(3),testPlayer(4)]);
    const gateway = createDecisionGateway({onOpened: decision => queueMicrotask(() => {
      const raised = decision.ownerSeat! <= 2 && (round === 1 || variant !== 'low');
      gateway.answer(decision.id, {votes: Number(raised)});
    })});
    const host = createTestHost(state, registry, gateway);
    const loop = createGameLoop({state, registry, gateway, contexts: host.factory, deathResolver: host.deathResolver});
    round = 1;
    expect((await loop.nominate({nominator:1,nominee:3})).outcome.result).toBe('passed');
    round = 2;
    const {outcome} = await loop.nominate({nominator:2,nominee:4});
    expect(outcome).toMatchObject({tied:variant === 'tie',invalidated:variant === 'invalid'});
    const player = projectGameView(state, {kind:'player',seat:4});
    return {dayState:player.dayState, journal:player.journal};
  }
  const tie = await scenario('tie');
  expect(await scenario('invalid')).toEqual(tie);
  expect(await scenario('low')).toEqual(tie);
});

it('preserves released dead-vote balances for night and next-day reconnects without revealing private life changes', async () => {
  const registry = makeRegistry([
    {id:'veil',team:'townsfolk',hooks:{passive:{voteVisibility:()=> 'blind'}}},
    {id:'foil',team:'demon',hooks:{}},
  ]);
  const state = testState('day', 1, [testPlayer(1,{alive:false,votes:1}),testPlayer(2,{alive:false,votes:1}),
    testPlayer(3,{role:'veil'}),testPlayer(4),testPlayer(5),testPlayer(6,{role:'foil',alignment:'evil'})]);
  for (const seat of [1,2]) recordGameEvent(state,{audience:{kind:'public'},event:{type:'life.announced',seat,alive:false}});
  const gateway = createDecisionGateway({onOpened: decision => queueMicrotask(() => {
    gateway.answer(decision.id,{votes:Number(decision.ownerSeat === 1)});
  })});
  const {factory,deathResolver} = createTestHost(state,registry,gateway);
  const loop = createGameLoop({state,registry,contexts:factory,deathResolver,gateway});
  const publicAlive = new Map([[1,false],[2,false]]);
  const read = () => [
    projectGameView(state,{kind:'spectator'},{withJournal:false}),
    projectGameView(state,{kind:'player',seat:5},{publicAlive,withJournal:false}),
  ].map(view => view.players.slice(0,2).map(p => p.deadVoteAvailable));
  await loop.nominate({nominator:3,nominee:4});
  expect(read()).toEqual([[true,true],[true,true]]);
  await loop.endDay();
  expect(read()).toEqual([[false,true],[false,true]]);
  await loop.enterNight();
  expect(read()).toEqual([[false,true],[false,true]]);
  await loop.enterDay();
  expect(read()).toEqual([[false,true],[false,true]]);
  await loop.endDay();
  await loop.enterNight();
  const actor = factory.buildContext(state.players[2]!);
  await actor.revive(actor.players[0]!);
  await actor.kill(actor.players[4]!);
  expect(read()).toEqual([[false,true],[false,true]]);
  expect(projectGameView(state,{kind:'spectator'}).players[4]).toEqual({seat:5,alive:true});
  await loop.enterDay();
  expect(projectGameView(state,{kind:'spectator'}).players[0]).toEqual({seat:1,alive:true});
  expect(projectGameView(state,{kind:'spectator'}).players[4]).toMatchObject({seat:5,alive:false,deadVoteAvailable:true});
});

it.each(['blind','public'] as const)('keeps a replacement token when an old token is spent before %s settlement', async visibility => {
  const registry = makeRegistry([
    {id:'cycle',team:'townsfolk',hooks:{passive:{
      voteVisibility: () => visibility,
      voteSettlement: async ctx => {
        const original = ctx.players[0]!;
        await ctx.revive(original);
        await ctx.announceLife(original);
        await ctx.kill(original);
        await ctx.announceLife(original);
        return false;
      },
    }}},
    {id:'foil',team:'demon',hooks:{}},
  ]);
  const state = testState('day',1,[testPlayer(1,{alive:false,votes:1}),testPlayer(2,{alive:false,votes:1}),
    testPlayer(3,{role:'cycle'}),testPlayer(4),testPlayer(5),testPlayer(6),testPlayer(7,{role:'foil',alignment:'evil'})]);
  for (const seat of [1,2]) recordGameEvent(state,{audience:{kind:'public'},event:{type:'life.announced',seat,alive:false}});
  const gateway = createDecisionGateway({onOpened: d => queueMicrotask(() => gateway.answer(d.id,{votes:Number(d.ownerSeat! <= 2)}))});
  const {factory,deathResolver} = createTestHost(state,registry,gateway);
  const loop = createGameLoop({state,registry,contexts:factory,deathResolver,gateway});
  await loop.nominate({nominator:3,nominee:4});
  expect(state.players.slice(0,2).map(p=>p.votes)).toEqual([1,0]);
  expect(projectGameView(state,{kind:'player',seat:1}).players[0]?.deadVoteAvailable).toBe(true);
  await loop.endDay();
  await loop.enterNight();
  const saved = JSON.parse(JSON.stringify(state)) as typeof state;
  expect(projectGameView(saved,{kind:'spectator'},{withJournal:false}).players.slice(0,2).map(p=>p.deadVoteAvailable))
    .toEqual([true,false]);
});

it.each([false,true])('uses the same public ballot order after a private revival and death (%s)', async secretlyChanged => {
  const registry = makeRegistry([{id:'veil',team:'townsfolk',hooks:{passive:{voteVisibility:ctx=>ctx.clock.dayNumber === 1 ? 'blind' : 'public'}}},
    {id:'foil',team:'demon',hooks:{}}]);
  const state = testState('day',1,[testPlayer(1,{alive:false,votes:1}),testPlayer(2,{role:'veil'}),testPlayer(3),
    testPlayer(4),testPlayer(5,{role:'foil',alignment:'evil'})]);
  recordGameEvent(state,{audience:{kind:'public'},event:{type:'life.announced',seat:1,alive:false}});
  const order: number[] = [];
  const gateway = createDecisionGateway({onOpened: d => {
    order.push(d.ownerSeat!);
    queueMicrotask(() => gateway.answer(d.id,{votes:Number(d.ownerSeat === 1)}));
  }});
  const host = createTestHost(state,registry,gateway);
  const loop = createGameLoop({state,registry,gateway,contexts:host.factory,deathResolver:host.deathResolver});
  await loop.nominate({nominator:2,nominee:3});
  await loop.endDay();
  await loop.enterNight();
  const actor = host.factory.buildContext(state.players[1]!);
  if (secretlyChanged) {
    await actor.revive(actor.players[0]!);
    expect(projectGameView(state,{kind:'spectator'}).players[0]?.deadVoteAvailable).toBe(false);
    expect(publicVoteBalance(state,state.players[0]!)).toBe(0);
    await actor.kill(actor.players[0]!);
  }
  await loop.enterDay();
  expect(state.players[0]!.votes).toBe(Number(secretlyChanged));
  expect(publicVoteBalance(state,state.players[0]!)).toBe(0);
  order.length = 0;
  await loop.nominate({nominator:2,nominee:3});
  expect(order).toEqual([4,5,1,2,3]);
  expect(state.players[0]!.votes).toBe(0);
  const dayEvents = projectGameView(state,{kind:'spectator'}).journal.filter(e=>e.day===2).map(e=>e.event);
  expect(dayEvents.some(e=>e.type==='vote.cast')).toBe(false);
  expect(dayEvents.find(e=>e.type==='vote.settled')).toMatchObject({votes:Number(secretlyChanged)});
  expect(dayEvents.find(e=>e.type==='vote.handsShown')).toMatchObject({casts:expect.arrayContaining([{voter:1,inFavor:true}])});
  expect(state.dayState.tallyConcealed).toBeUndefined();
});
