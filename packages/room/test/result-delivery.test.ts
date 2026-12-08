import { beforeEach, expect, it, vi } from 'vitest';
import type { AccountId, GameId, RoomId } from '@ticktale/core';
import { createGameSession } from '../src/game-session.js';
import { createTestRandom, createTestRegistry } from './test-kit.js';
import { confirmNominationForTest, reviewDeclarationForTest } from './day-test-helpers.js';
import { spy } from '../../characters/src/minions/spy.js';

const publicationIds = vi.hoisted(() => [] as (string | undefined)[]);
vi.mock('../src/delivery-clock.js', async importOriginal => {
  const actual = await importOriginal<typeof import('../src/delivery-clock.js')>();
  return { ...actual, createDeliveryClock: (...args: Parameters<typeof actual.createDeliveryClock>) => {
    const clock = actual.createDeliveryClock(...args);
    return { ...clock, wait: (id: string) => { publicationIds.push(id); return clock.wait(id); } };
  } };
});
beforeEach(() => { publicationIds.length = 0; });

const actor = { kind: 'player', seat: 1 } as const;
const st = { kind: 'storyteller' } as const;
const roles = ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'];
const flush = async () => { for (let i = 0; i < 8; i++) await new Promise(resolve => setTimeout(resolve, 0)); };

it.each([false, true])('retains one pending result until publication for human or automatic host (%s)', async automatedHost => {
  let now = 0;
  const registry = createTestRegistry();
  registry.register({ id: 'washerwoman', team: 'townsfolk', firstNightOrder: 1, hooks: { onFirstNight: async ctx => {
    await ctx.choose.player({ prompt: 'Choose', candidates: [{ seat: 2, alive: true }] });
    await ctx.inform({ type: 'evilNeighborCount', count: 0 });
  } } });
  const game = createGameSession({ roomId: '123456' as RoomId, gameId: 'delivery' as GameId, registry,
    random: createTestRandom(), now: () => now, automatedHost, decideStoryteller: async () => { throw new Error('unexpected decision'); }, deliveryDelay: { minSeconds: 10, maxSeconds: 10 } });
  await game.start({ gameId: game.gameId, script: { roles, minPlayers: 5, maxPlayers: 5 },
    seats: roles.map((role, i) => ({ seat: i + 1, role })), options: { spectatorVisibility: 'public' } });
  const night = game.dispatch({ type: 'enterNight' }, st);
  void night.catch(() => {});
  try {
    await flush();
    game.answer(game.pending[0]!.id, [2]);
    await flush();
    const head = game.journalHead(actor);
    expect(game.getStorytellerContext().pendingInformation).toMatchObject([{ recipientSeat: 1, delivery: 'pending', actualMessage: { type: 'evilNeighborCount', count: 0 } }]);
    expect(game.snapshot(actor).actions[0]?.state).toBe('submitted');
    expect(publicationIds).toHaveLength(1);
    expect(publicationIds[0]).toContain('delivery');
    now = 1_000_000; game.tick(); await night;
    expect(game.getStorytellerContext().pendingInformation).toEqual([]);
    const page = game.journalPage(actor, { afterOffset: head, epoch: game.snapshot(actor).journalEpoch, limit: 100 });
    expect(page.entries.filter(entry => entry.event.type === 'information.received')).toHaveLength(1);
    expect(game.snapshot(actor).actions[0]?.state).toBe('completed');
  } finally { game.close(); await night.catch(() => {}); }
});

it('gives later questions public statements attributed to the seat at send time and actual identity knowledge', async () => {
  const accountId = 'speaker' as AccountId;
  const game = createGameSession({ roomId: '123456' as RoomId, gameId: 'context' as GameId,
    registry: createTestRegistry(), random: createTestRandom(), members: [{ accountId, seat: 1 }],
    script: { id: 'test', name: 'Test', minPlayers: 5, maxPlayers: 5 } });
  try {
    await game.start({ gameId: game.gameId, script: { roles, minPlayers: 5, maxPlayers: 5 },
      seats: roles.map((role, i) => ({ seat: i + 1, role })), options: { spectatorVisibility: 'public' } });
    game.recordChat({ seq: 1, at: 0, sender: { accountId, displayName: 'secret name' }, body: 'I learned zero' });
    game.syncMembers([{ accountId, seat: 2 }]);
    const snapshot = game.getStorytellerContext();
    expect(snapshot.publicStatements).toMatchObject([{ seat: 1, body: 'I learned zero', speaker: 'player' }]);
    expect(snapshot.publicStatements).toHaveLength(1);
    expect(snapshot.knownIdentities).toContainEqual({ seat: 1, role: 'washerwoman', alignment: 'good' });
    expect(snapshot.script).toMatchObject({ id: 'test', name: 'Test' });
    expect(JSON.stringify(snapshot.publicStatements)).not.toContain('secret name');
  } finally { game.close(); }
});


it('publishes dawn death and a declined declaration only through their result batches', async () => {
  let now = 0;
  const registry = createTestRegistry();
  registry.register({ id: 'imp', team: 'demon', firstNightOrder: 1, hooks: {
    onFirstNight: async ctx => { await ctx.kill({ seat: 2, alive: true }); },
  } });
  const game = createGameSession({ roomId: '123456' as RoomId, gameId: 'public-result' as GameId,
    registry, random: createTestRandom(), now: () => now, deliveryDelay: { minSeconds: 10, maxSeconds: 10 } });
  try {
    await game.start({ gameId: game.gameId, script: { roles, minPlayers: 5, maxPlayers: 5 },
      seats: roles.map((role, i) => ({ seat: i + 1, role })), options: { spectatorVisibility: 'public' } });
    await game.dispatch({ type: 'enterNight' }, st);
    const dawn = game.dispatch({ type: 'enterDay' }, st);
    await flush();
    const victim = { kind: 'player', seat: 2 } as const;
    const truth = game.getStorytellerContext();
    expect(truth.players.find(row => row.seat === 2)).toMatchObject({ alive: false, publicAlive: true });
    expect(truth.deadVotesRemaining).toBe(1);
    expect(game.snapshot(victim).view?.players[1]?.alive).toBe(true);
    expect(game.snapshot(victim).deadVoteAvailable).toBe(false);
    now += 1_000_000; game.tick(); await dawn;
    expect(game.snapshot(victim).view?.players[1]?.alive).toBe(false);
    expect(game.snapshot(victim).deadVoteAvailable).toBe(true);

    const claim = game.dispatch({ type: 'publicClaim', claim: { type: 'statement', text: 'I claim an ability' } }, actor);
    await flush();
    const review = game.snapshot(st).pendingDeclarationReview!;
    await game.dispatch({ type: 'reviewDeclaration', id: review.id, actor: review.actor, day: review.day, allow: false }, st);
    await flush();
    expect(game.snapshot(actor).declarationReviewResult).toBeUndefined();
    now += 1_000_000; game.tick(); await claim;
    expect(game.snapshot(actor).declarationReviewResult?.allowed).toBe(false);
    expect(publicationIds.every(id => typeof id === 'string' && id.includes(game.gameId))).toBe(true);
  } finally { game.close(); }
});


it('holds a storyteller kill and terminal reveal until the public result is released', async () => {
  let now = 0;
  let draws = 0;
  const registry = createTestRegistry();
  registry.register({id: 'observer-fixture', team: 'townsfolk', hooks: {}, dayAbilities: {
    publicPolicy: ({entries}) => entries.some(e => e.event.type === 'life.announced' && e.event.seat === 5)
      ? {maxVotesPerNomination: 2} : undefined,
  }});
  const game = createGameSession({ roomId: '123456' as RoomId, gameId: 'terminal-kill' as GameId,
    registry, random: createTestRandom(), now: () => now,
    deliveryDelay: { minSeconds: 10, maxSeconds: 30 }, deliveryRandom: () => { draws++; return 0.5; } });
  let kill: Promise<unknown> | undefined;
  try {
    await game.start({ gameId: game.gameId, script: { roles, minPlayers: 5, maxPlayers: 5 },
      seats: roles.map((role, i) => ({ seat: i + 1, role })), options: { spectatorVisibility: 'public' } });
    await game.dispatch({ type: 'enterNight' }, st);
    const dawn = game.dispatch({ type: 'enterDay' }, st);
    await flush();
    now += 1_000_000; game.tick(); await dawn;
    const previous = game.snapshot(actor);
    const previousDraws = draws;
    kill = game.dispatch({ type: 'storytellerKill', target: 5 }, st);
    await flush();
    const waiting = game.snapshot(actor);
    expect(waiting.lifecycle).toBe('running');
    expect(waiting.view?.players[4]?.alive).toBe(true);
    expect(waiting.revealedIdentities).toBeUndefined();
    expect(waiting.dayPolicy?.maxVotesPerNomination).toBe(1);
    expect(waiting.journalHead).toBe(previous.journalHead);
    expect(draws).toBe(previousDraws + 1);
    expect(publicationIds.at(-1)).toContain('storytellerKill');
    await expect(game.dispatch({ type: 'storytellerKill', target: 5 }, st)).rejects.toMatchObject({ code: 'game-busy' });
    expect(draws).toBe(previousDraws + 1);
    now += 1_000_000; game.tick(); await kill;
    const released = game.snapshot(actor);
    expect(released.lifecycle).toBe('ended');
    expect(released.view?.players[4]?.alive).toBe(false);
    expect(released.revealedIdentities).toContainEqual({ seat: 5, role: 'imp', alignment: 'evil' });
    await expect(game.dispatch({ type: 'storytellerKill', target: 5 }, st)).rejects.toThrow();
    expect(draws).toBe(previousDraws + 1);
    expect(game.state.journal.entries.filter(entry => entry.event.type === 'game.ended')).toHaveLength(1);
  } finally { game.close(); await kill?.catch(() => {}); }
});

it('shares a recognition publication with all recipients and preserves distinct information inside one action', async () => {
  let now = 0;
  let draws = 0;
  const registry = createTestRegistry();
  Object.assign(registry,{systemAbilities:[{id:'test-system',plan:()=>[{key:'recognition',actorSeat:1,order:1,run:async (ctx:import('@ticktale/core').SystemContext)=>{
      const message = { type: 'evilRecognition' as const, demon: { seat: 5 }, minions: [{ seat: 2 }, { seat: 4 }] };
      await ctx.inform([2,4], message);
      await ctx.inform([1], { type: 'evilNeighborCount', count: 0 });
      await ctx.inform([1], { type: 'evilNeighborCount', count: 1 });
  }}]}]});
  const game = createGameSession({ roomId: '123456' as RoomId, gameId: 'grouped' as GameId, registry,
    random: createTestRandom(), now: () => now, deliveryDelay: { minSeconds: 10, maxSeconds: 30 },
    deliveryRandom: () => { draws++; return 0.5; } });
  await game.start({ gameId: game.gameId, script: { roles, minPlayers: 5, maxPlayers: 5 },
    seats: roles.map((role, i) => ({ seat: i + 1, role })), options: { spectatorVisibility: 'public' } });
  const night = game.dispatch({ type: 'enterNight' }, st);
  void night.catch(() => {});
  try {
    await flush();
    expect(game.getStorytellerContext().pendingInformation?.map(info => info.recipientSeat)).toEqual([2, 4]);
    expect(draws).toBe(1);
    now += 100_000; game.tick(); await flush();
    expect(publicationIds[0]).not.toBe(publicationIds[1]);
    expect(draws).toBe(2);
    expect(game.getStorytellerContext().pendingInformation).toMatchObject([{ actualMessage: { type: 'evilNeighborCount', count: 0 } }]);
    for (const seat of [2, 4]) {
      const viewer = { kind: 'player', seat } as const;
      const page = game.journalPage(viewer, { afterOffset: 0, epoch: game.snapshot(viewer).journalEpoch, limit: 100 });
      expect(page.entries.filter(entry => entry.event.type === 'information.received' && entry.event.actualMessage.type === 'evilRecognition')).toHaveLength(1);
    }
    now += 100_000; game.tick(); await flush();
    expect(draws).toBe(3);
    expect(game.getStorytellerContext().pendingInformation).toMatchObject([{ actualMessage: { type: 'evilNeighborCount', count: 1 } }]);
    expect(publicationIds[1]).not.toBe(publicationIds[2]);
    now += 100_000; game.tick(); await night;
    expect(game.getStorytellerContext().pendingInformation).toEqual([]);
    const page = game.journalPage(actor, { afterOffset: 0, epoch: game.snapshot(actor).journalEpoch, limit: 100 });
    expect(page.entries.filter(entry => entry.event.type === 'information.received' && entry.event.actualMessage.type === 'evilNeighborCount')).toHaveLength(2);
  } finally { game.close(); await night.catch(() => {}); }
});

it.each(['information', 'public'] as const)('cancels a pending %s batch when the session closes', async kind => {
  let now = 0;
  const registry = createTestRegistry();
  if (kind === 'information') registry.register({ id: 'washerwoman', team: 'townsfolk', firstNightOrder: 1,
    hooks: { onFirstNight: async ctx => { await ctx.inform({ type: 'evilNeighborCount', count: 0 }); } } });
  const game = createGameSession({ roomId: '123456' as RoomId, gameId: 'cancelled' as GameId, registry,
    random: createTestRandom(), now: () => now, deliveryDelay: { minSeconds: 10, maxSeconds: 10 } });
  await game.start({ gameId: game.gameId, script: { roles, minPlayers: 5, maxPlayers: 5 },
    seats: roles.map((role, i) => ({ seat: i + 1, role })), options: { spectatorVisibility: 'public' } });
  if (kind === 'public') await game.dispatch({ type: 'enterNight' }, st);
  const pending = game.dispatch({ type: kind === 'information' ? 'enterNight' : 'enterDay' }, st);
  const failure = expect(pending).rejects.toThrow('Delivery cancelled');
  await flush();
  const previous = game.snapshot(actor);
  game.close(); now += 100_000; game.tick();
  await failure;
  expect(game.getStorytellerContext().pendingInformation).toEqual([]);
  expect(game.snapshot(actor).journalHead).toBe(previous.journalHead);
  expect(game.snapshot(actor).view?.phase).toBe(previous.view?.phase);
});

it('reuses an interrupted declaration result while voting stays paused until publication', async () => {
  let now = 0;
  let draws = 0;
  const game = createGameSession({ roomId: '123456' as RoomId, gameId: 'ballot-result' as GameId,
    registry: createTestRegistry(), random: createTestRandom(), now: () => now,
    deliveryDelay: { minSeconds: 10, maxSeconds: 30 }, deliveryRandom: () => { draws++; return 0.5; } });
  let ballot: Promise<unknown> | undefined;
  let declaration: Promise<unknown> | undefined;
  try {
    await game.start({ gameId: game.gameId, script: { roles, minPlayers: 5, maxPlayers: 5 },
      seats: roles.map((role, i) => ({ seat: i + 1, role })), options: { spectatorVisibility: 'public' } });
    await game.dispatch({ type: 'enterNight' }, st);
    const dawn = game.dispatch({ type: 'enterDay' }, st);
    await flush(); now += 100_000; game.tick(); await dawn;
    await game.dispatch({ type: 'nominations' }, st);
    const nomination = game.dispatch({ type: 'nominate', nominee: 2 }, actor);
    await confirmNominationForTest(game);
    await flush(); now += 100_000; game.tick(); await nomination;
    ballot = game.dispatch({ type: 'startVote' }, st);
    void ballot.catch(() => {});
    await expect.poll(() => game.snapshot(st).voting?.order.length).toBe(5);
    const vote = game.snapshot(st).voting!;
    const claim = { type: 'publicClaim', claim: { type: 'slayer', target: 5, intentId: 'one-result' } } as const;
    declaration = game.interruptDeclaration(claim, actor);
    void declaration.catch(() => {});
    await reviewDeclarationForTest(game);
    await expect.poll(() => game.snapshot(st).declarationPresentation?.stage).toBe('revealing');
    const before = draws;
    await flush();
    expect(draws).toBe(before);
    expect(game.interruptDeclaration(claim, actor)).toBe(declaration);
    expect(game.snapshot(actor).declarationResult).toBeUndefined();
    expect(() => game.advanceVote(vote.id)).toThrow();
    expect(game.snapshot(actor).declarationPresentation).toMatchObject({ revealAt: now + 2250 });
    now += 100_000; game.tick(); await declaration;
    expect(game.snapshot(actor).declarationResult?.text).toBe('没有发生任何事');
    expect(game.snapshot(st).voting?.cursor).toBe(0);
    for (let index = 0; index < vote.order.length; index++) game.advanceVote(vote.id);
    await ballot;
    expect(draws).toBe(before);
    expect(game.state.journal.entries.filter(entry => entry.event.type === 'declaration.resolved')).toHaveLength(1);
    expect(game.state.journal.entries.filter(entry => entry.event.type === 'vote.cast')).toHaveLength(1);
  } finally { game.close(); await declaration?.catch(() => {}); await ballot?.catch(() => {}); }
});

it('cancels an information continuation when close follows a ready publication before its callback', async () => {
  let now = 0;
  const registry = createTestRegistry();
  registry.register({ id: 'washerwoman', team: 'townsfolk', firstNightOrder: 1,
    hooks: { onFirstNight: async ctx => { await ctx.inform({ type: 'evilNeighborCount', count: 0 }); } } });
  const game = createGameSession({ roomId: '123456' as RoomId, gameId: 'cancel-ready' as GameId, registry,
    random: createTestRandom(), now: () => now, deliveryDelay: { minSeconds: 10, maxSeconds: 10 } });
  await game.start({ gameId: game.gameId, script: { roles, minPlayers: 5, maxPlayers: 5 },
    seats: roles.map((role, i) => ({ seat: i + 1, role })), options: { spectatorVisibility: 'public' } });
  const night = game.dispatch({ type: 'enterNight' }, st);
  const failure = expect(night).rejects.toThrow();
  await flush();
  now += 100_000; game.tick(); game.close();
  await failure;
  expect(game.state.journal.entries.some(entry => entry.event.type === 'information.received'
    && entry.event.actualMessage.type === 'evilNeighborCount')).toBe(false);
});

it('uses a stable batch for an immediate grimoire authorization without scheduling a timer', async () => {
  const registry = createTestRegistry(); registry.register(spy);
  const owner = 'spy-owner' as AccountId;
  const spyRoles = ['spy', 'washerwoman', 'librarian', 'investigator', 'imp'];
  const game = createGameSession({ roomId: '123456' as RoomId, gameId: 'immediate-grimoire' as GameId, registry,
    random: createTestRandom(), members: [{ accountId: owner, seat: 1 }],
    deliveryRandom: () => { throw new Error('zero delay must not draw'); } });
  let night: Promise<unknown> | undefined;
  try {
    await game.start({ gameId: game.gameId, script: { roles: spyRoles, minPlayers: 5, maxPlayers: 5 },
      seats: spyRoles.map((role, i) => ({ seat: i + 1, role })), options: { spectatorVisibility: 'public' } });
    night = game.dispatch({ type: 'enterNight' }, st);
    void night.catch(() => {});
    await expect.poll(() => game.pending.length).toBe(1);
    const decision = game.pending[0]!;
    game.answer(decision.id, { confirmed: true }, true);
    const grant = game.snapshot({ kind: 'player', seat: 1 }, owner).grimoire!;
    expect(grant.state).toBe('ready');
    expect(publicationIds).toHaveLength(1);
    expect(publicationIds[0]).toContain(game.gameId);
    expect(publicationIds[0]).toContain(decision.id);
    game.grimoireOperation('finish', grant.id!, { kind: 'player', seat: 1 }, owner);
    await night;
  } finally { game.close(); await night?.catch(() => {}); }
});
