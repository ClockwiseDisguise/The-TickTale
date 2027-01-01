import { createHumanRoom, setTestPreset, startTestGame } from '../../../../packages/room/test/test-kit.js';
import { nominateForTest, nominateInRoomForTest, reviewDeclarationForTest } from '../../../../packages/room/test/day-test-helpers.js';
import { expect, it } from 'vitest';
import type { AccountId, RoleId, RoomId } from '@ticktale/core';
import { JOURNAL_PAGE_SIZE, gameSchema } from '@ticktale/protocol';
import { createInMemoryJoinThrottle, createInMemoryRoomRepository, createRoomManager } from '@ticktale/room';
import { createTestGameIds, createTestRandom, createTestRegistry, createTestRoomKeyHasher, TEST_SCRIPT } from '../../../../packages/room/test/test-kit.js';
import { mapChatPage, mapGameSnapshot, mapJournalPage } from '../../src/application/rooms/view-mapper.js';
import { createGameSession } from '@ticktale/room';
import type { GameId } from '@ticktale/core';
import { butler, ravenkeeper, officialInteractions } from '@ticktale/characters';

it('只在说书人视图传输指认和角色疯狂任务，空任务也能清除旧卡片', async () => {
  const session = createGameSession({ roomId: '100001' as RoomId, gameId: 'madness' as GameId,
    registry: createTestRegistry(), random: createTestRandom() });
  const roles = ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'];
  const madnessTasks = [{ sourceSeat: 4, target: 2, accused: 3 }, { sourceSeat: 0, target: 1, role: 'monk' }];
  try {
    await session.start({ gameId: session.gameId, script: { roles, minPlayers: 5, maxPlayers: 5 },
      seats: roles.map((role, index) => ({ seat: index + 1, role })), options: { spectatorVisibility: 'public' } });
    const host = { kind: 'storyteller' } as const;
    await session.dispatch({ type: 'enterNight' }, host);
    await session.dispatch({ type: 'enterDay' }, host);
    expect(mapGameSnapshot(session.snapshot(host))!.madnessTasks).toEqual([]);
    for (const viewer of [host, { kind: 'player', seat: 1 }, { kind: 'spectator' }] as const) {
      const mapped = mapGameSnapshot({ ...session.snapshot(viewer), madnessTasks });
      expect(mapped!.madnessTasks).toEqual(viewer === host ? madnessTasks : undefined);
    }
  } finally { session.close(); }
});

it('transports an arbitrary plugin known vote policy without a role gate in the mapper or schema', async () => {
  const registry = createTestRegistry();
  registry.register({id: 'unlisted-researcher', team: 'townsfolk', hooks: {}, dayAbilities: {
    project: () => ({abilities: [], vote: {master: 2, unlocked: false}}),
  }});
  const session = createGameSession({roomId: '100001' as RoomId, gameId: 'generic-vote' as GameId, registry, random: createTestRandom()});
  const roles = ['unlisted-researcher', 'librarian', 'investigator', 'poisoner', 'imp'];
  const host = {kind: 'storyteller'} as const, owner = {kind: 'player', seat: 1} as const;
  try {
    await session.start({gameId: session.gameId, script: {roles, minPlayers: 5, maxPlayers: 5},
      seats: roles.map((role, index) => ({seat: index + 1, role})), options: {spectatorVisibility: 'public'}});
    await session.dispatch({type: 'enterNight'}, host); await session.dispatch({type: 'enterDay'}, host);
    await session.dispatch({type: 'nominations'}, host);
    await nominateForTest(session, {type: 'nominate', nominee: 5}, {kind: 'player', seat: 3});
    const vote = session.dispatch({type: 'startVote'}, host);
    await expect.poll(() => session.snapshot(owner).voting?.id).toBeTruthy();
    expect(gameSchema.parse(mapGameSnapshot(session.snapshot(owner))).butlerVote).toEqual({master: 2, unlocked: false});
    const id = session.snapshot(owner).voting!.id;
    for (let index = 0; index < roles.length; index++) session.advanceVote(id);
    await vote;
  } finally {session.close();}
});

it('maps frozen script interaction descriptions through the strict transport schema for every audience', async () => {
  const registry = {...createTestRegistry(), interactions: officialInteractions};
  registry.register({id: 'sage', team: 'townsfolk', hooks: {}});
  registry.register({id: 'recluse', team: 'outsider', hooks: {}});
  const session = createGameSession({roomId: '100001' as RoomId, gameId: 'jinx' as GameId, registry, random: createTestRandom()});
  const roles = ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'];
  try {
    await session.start({gameId: 'jinx' as GameId, script: {roles: [...roles, 'sage', 'recluse'], minPlayers: 5, maxPlayers: 5},
      seats: roles.map((role, index) => ({seat: index + 1, role})), options: {spectatorVisibility: 'public'}});
    const expected = {version: officialInteractions.version, rules: officialInteractions.forScript(['sage', 'recluse'])};
    for (const viewer of [{kind: 'player', seat: 1}, {kind: 'spectator'}, {kind: 'storyteller'}] as const) {
      const snapshot = session.snapshot(viewer);
      const mapped = mapGameSnapshot(snapshot)!;
      expect(gameSchema.parse(mapped).interactionRules).toEqual(expected);
      expect(mapGameSnapshot({...snapshot, view: null})!.interactionRules).toEqual(expected);
      const rule = mapped.interactionRules!.rules[0]!;
      expect(gameSchema.safeParse({...mapped, interactionRules: {...expected, rules: [{...rule, active: true}]}}).success).toBe(false);
    }
  } finally {session.close();}
});

it('maps the latched Butler policy only into the entitled owner snapshot', async () => {
  const registry = createTestRegistry(); registry.register(butler);
  const session = createGameSession({ roomId: '100001' as RoomId, gameId: 'butler' as GameId, registry, random: createTestRandom() });
  const roles = ['butler', 'washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'];
  await session.start({ gameId: 'butler' as GameId, script: { roles, minPlayers: 6, maxPlayers: 6 }, seats: roles.map((role, i) => ({ seat: i + 1, role })), options: { spectatorVisibility: 'public' } });
  const host = { kind: 'storyteller' } as const;
  const night = session.dispatch({ type: 'enterNight' }, host);
  await expect.poll(() => session.pending[0]?.kind).toBe('choose'); session.answer(session.pending[0]!.id, [2]);
  await expect.poll(() => session.pending[0]?.kind).toBe('storyteller'); session.answer(session.pending[0]!.id, { confirmed: true }, true); await night;
  await session.dispatch({ type: 'enterDay' }, host); await session.dispatch({ type: 'nominations' }, host);
  await nominateForTest(session, { type: 'nominate', nominee: 6 }, { kind: 'player', seat: 3 });
  const vote = session.dispatch({ type: 'startVote' }, host);
  const owner = { kind: 'player', seat: 1 } as const;
  await expect.poll(() => session.snapshot(owner).voting?.id).toBeTruthy();
  const id = session.snapshot(owner).voting!.id;
  expect(mapGameSnapshot(session.snapshot(owner))!.butlerVote).toEqual({ master: 2, unlocked: false });
  session.setVote(2, id, true, false); session.setVote(2, id, false, false);
  expect(mapGameSnapshot(session.snapshot(owner))!.butlerVote).toEqual({ master: 2, unlocked: true });
  for (const viewer of [{ kind: 'player', seat: 2 }, { kind: 'spectator' }, host] as const) {
    const snapshot = session.snapshot(viewer);
    expect(mapGameSnapshot(snapshot)).not.toHaveProperty('butlerVote');
    if (viewer.kind !== 'player') expect(mapGameSnapshot({ ...snapshot, butlerVote: { master: 2, unlocked: true } })).not.toHaveProperty('butlerVote');
  }
  for (let i = 0; i < 6; i++) session.advanceVote(id);
  await vote; session.close();
});

it('projects real Ravenkeeper night receipts without leaking nested unannounced deaths', async () => {
  const registry = createTestRegistry(); registry.register(ravenkeeper);
  registry.register({ id: 'imp', team: 'demon', firstNightOrder: 1, hooks: { onFirstNight: async ctx => {
    await ctx.kill(ctx.players[2]!); await ctx.kill(ctx.players[0]!);
    await ctx.choose.player({ prompt: 'hold night', candidates: ctx.players, choiceOperation: 'kill', choiceIndex: 1, choiceTotal: 1 });
  } } });
  const session = createGameSession({ roomId: '100001' as RoomId, gameId: 'night' as GameId, registry, random: createTestRandom() });
  const roles = ['ravenkeeper','librarian','investigator','poisoner','imp'];
  await session.start({ gameId:'night' as GameId, script:{ roles, minPlayers:5, maxPlayers:5 }, seats:roles.map((role,i)=>({seat:i+1,role})), options:{spectatorVisibility:'public'} });
  const night = session.dispatch({type:'enterNight'},{kind:'storyteller'});
  await expect.poll(()=>session.pending[0]?.kind).toBe('choose');
  expect(session.pending[0]!.ownerSeat).toBe(1);
  session.answer(session.pending[0]!.id,[3]);
  await expect.poll(()=>session.pending[0]?.kind).toBe('storyteller');
  const plan = mapGameSnapshot(session.snapshot({ kind: 'storyteller' }))!.decisions[0]!.informationPlan!.plan;
  const option = plan.options.find(option => option.message.type === 'playerRole' && option.message.player.seat === 3 && option.message.role === 'investigator')!;
  session.answer(session.pending[0]!.id,{planId:plan.id,revision:plan.revision,optionId:option.id},true);
  await expect.poll(()=>session.pending[0]?.ownerSeat).toBe(5);
  expect(mapGameSnapshot(session.snapshot({kind:'player',seat:5}))!.decisions[0]).toMatchObject({
    choiceOperation: 'kill', choiceIndex: 1, choiceTotal: 1,
  });
  const player = mapGameSnapshot(session.snapshot({kind:'player',seat:1}))!;
  const log = mapJournalPage(session.journalPage({kind:'player',seat:1},{afterOffset:0,epoch:'initial',limit:100}));
  expect(player.players[0]!.alive).toBe(true); expect(player.players[2]!.alive).toBe(true);
  expect(log.entries.find(entry=>entry.event.type==='information.received' && entry.event.channel==='ability')).toMatchObject({event:{displayRole:'ravenkeeper',recipientSeat:1,actualMessage:{type:'playerRole',player:{seat:3},role:'investigator'}}});
  expect(JSON.stringify(log.entries.filter(entry=>entry.event.type==='information.received' && entry.event.channel==='ability'))).not.toContain('alive');
  const truth = mapJournalPage(session.journalPage({kind:'storyteller'},{afterOffset:0,epoch:'initial',limit:100}));
  expect(truth.entries.find(entry=>entry.event.type==='information.received' && entry.event.channel==='ability')!.event).toMatchObject({actualMessage:{player:{seat:3}}});
  expect(mapGameSnapshot(session.snapshot({kind:'player',seat:2}))!.actions).toEqual([]);
  session.answer(session.pending[0]!.id,[2]);await night;session.close();
});

it('projects a real negative vote settlement to storyteller and player snapshots', async () => {
  const registry = createTestRegistry();
  registry.register({ id: 'poisoner', team: 'minion', hooks: { passive: {
    voteSettlement: async (ctx, draft) => {
      const own = draft.ballots.find(ballot => ballot.voter.seat === ctx.self.seat);
      if (own) own.votes = -1;
      return false;
    },
  } } });
  const manager = createRoomManager({ repository: createInMemoryRoomRepository(),
    roomId: () => '100001' as RoomId, now: () => 1000, keys: createTestRoomKeyHasher(),
    joinThrottle: createInMemoryJoinThrottle(), registry, random: createTestRandom(), gameId: createTestGameIds() });
  const host = 'host' as AccountId;
  const player = (seat: number) => `player-${seat}` as AccountId;
  try {
    const room = await createHumanRoom(manager, { accountId: host, displayName: 'Host' }, { title: 'Signed tally', roomKey: 'Night-26', seatCount: 5 });
    await manager.setScript(room.id, host, TEST_SCRIPT);
    for (const [index, role] of ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'].entries()) {
      const seat = index + 1;
      await manager.join(room.id, { accountId: player(seat), displayName: `Player ${seat}` }, 'Night-26');
      await manager.sit(room.id, player(seat), seat);
      await setTestPreset(manager, room.id, seat, role as RoleId);
    }
    await startTestGame(manager, room.id, host).completed;
    await manager.dispatch(room.id, host, { type: 'enterNight' }).completed;
    await manager.dispatch(room.id, host, { type: 'enterDay' }).completed;
    await manager.dispatch(room.id, host, { type: 'nominations' }).completed;
    await nominateInRoomForTest(manager, room.id, host, player(1), 2);
    const operation = manager.dispatch(room.id, host, { type: 'startVote' });
    await operation.accepted;
    await expect.poll(async () => (await manager.getGameSnapshot(room.id, host)).voting?.order.length).toBe(5);
    const voting = (await manager.getGameSnapshot(room.id, host)).voting!;
    for (const seat of voting.order) {
      await manager.setVote(room.id, player(seat), voting.id, seat === 4, false);
      await manager.advanceVote(room.id, host, voting.id);
    }
    await operation.completed;
    for (const actor of [host, player(1)]) {
      const committed = await manager.getGameSnapshot(room.id, actor);
      expect(committed.view?.dayState.nominations).toEqual([{ nominator: 1, nominee: 2, votes: -1, result: 'rejected' }]);
      const projected = mapGameSnapshot(committed)!;
      expect(projected.nominations).toEqual([{ nominator: 1, nominee: 2, votes: -1, result: 'rejected' }]);
      expect(projected.journalHead).toBeGreaterThan(0);
      // 快照不再携带日志；条目通过 session.journal 的送达顺序分页拉取。
      expect(projected).not.toHaveProperty('log');
      expect(projected).not.toHaveProperty('journal');
      const log = mapJournalPage(await manager.getGameJournal(room.id, actor, 0, projected.journalEpoch, JOURNAL_PAGE_SIZE));
      expect(log.entries).toEqual(expect.arrayContaining([expect.objectContaining({ event: expect.objectContaining({ type: 'vote.settled', votes: -1, result: 'rejected' }) })]));
    }
  } finally { manager.dispose(); }
});

it('projects completed declaration identities only to their owner across a newer public ceremony', async () => {
  let now = 0;
  const registry = createTestRegistry();
  const game = createGameSession({ roomId: '100001' as RoomId, gameId: 'declarations' as GameId, registry, random: createTestRandom(), now: () => now });
  const roles = ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'];
  const host = { kind: 'storyteller' } as const;
  await game.start({ gameId: game.gameId, script: { roles, minPlayers: 5, maxPlayers: 5 }, seats: roles.map((role, i) => ({ seat: i + 1, role })), options: { spectatorVisibility: 'public' } });
  await game.dispatch({ type: 'enterNight' }, host); await game.dispatch({ type: 'enterDay' }, host);
  for (const actor of [1, 2]) {
    const work = game.dispatch({ type: 'publicClaim', claim: { type: 'slayer', target: 5, intentId: 'intent-' + actor } }, { kind: 'player', seat: actor });
    await reviewDeclarationForTest(game);
    await expect.poll(() => game.snapshot(host).declarationPresentation?.stage).toBe('revealing');
    expect(mapGameSnapshot(game.snapshot({kind: 'player', seat: actor}))!.declarationPresentation).not.toHaveProperty('resultText');
    now += 2250; game.tick(); await work;
  }
  const owner = mapGameSnapshot(game.snapshot({ kind: 'player', seat: 1 }))!;
  expect(owner.declarationResult).toMatchObject({ actor: 2, intentId: 'intent-2' });
  expect(owner.self!.completedDeclarationIntents).toEqual(['intent-1']);
  expect(mapGameSnapshot(game.snapshot({ kind: 'player', seat: 2 }))!.self!.completedDeclarationIntents).toEqual(['intent-2']);
  for (const viewer of [host, { kind: 'spectator' }] as const) expect(mapGameSnapshot(game.snapshot(viewer))).not.toHaveProperty('self');
  game.close();
});

it('maps declaration review and blocked results privately while keeping the author daily allowance spent', async () => {
  const game = createGameSession({ roomId: '100001' as RoomId, gameId: 'review' as GameId, registry: createTestRegistry(), random: createTestRandom() });
  const roles = ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'];
  const host = { kind: 'storyteller' } as const;
  const author = { kind: 'player', seat: 1 } as const;
  const claim = { type: 'statement', text: '只交给说书人审核' } as const;
  try {
    await game.start({ gameId: game.gameId, script: { roles, minPlayers: 5, maxPlayers: 5 }, seats: roles.map((role, i) => ({ seat: i + 1, role })), options: { spectatorVisibility: 'public' } });
    await game.dispatch({ type: 'enterNight' }, host); await game.dispatch({ type: 'enterDay' }, host);
    const work = game.dispatch({ type: 'publicClaim', intentId: 'blocked-statement', claim }, author);
    await expect.poll(() => game.snapshot(host).pendingDeclarationReview?.id).toBeTruthy();
    const review = game.snapshot(host).pendingDeclarationReview!;
    for (const viewer of [host, author]) {
      const projected = mapGameSnapshot(game.snapshot(viewer))!;
      expect(projected.pendingDeclarationReview).toEqual({ id: review.id, actor: 1, day: 1, claim });
      expect(projected.pendingDeclaration).toBeUndefined();
      if (viewer.kind === 'storyteller') expect(projected.declarationReviewDetails).toMatchObject({ actualRole: 'washerwoman' });
      else expect(projected.declarationReviewDetails).toBeUndefined();
    }
    expect(mapGameSnapshot(game.snapshot(author))!.self!.usedDeclarationsToday).toEqual(['gossip']);
    for (const viewer of [{ kind: 'player', seat: 2 }, { kind: 'spectator' }] as const) {
      expect(mapGameSnapshot(game.snapshot(viewer))!.pendingDeclarationReview).toBeUndefined();
    }
    await reviewDeclarationForTest(game, false);
    expect(await work).toMatchObject({ type: 'publicClaim', accepted: true, allowed: false });
    expect(mapGameSnapshot(game.snapshot(author))!.declarationReviewResult).toEqual({ id: review.id, actor: 1, day: 1, allowed: false });
    expect(mapGameSnapshot(game.snapshot(author))!.self!.usedDeclarationsToday).toEqual(['gossip']);
    for (const viewer of [{ kind: 'player', seat: 2 }, { kind: 'spectator' }] as const) {
      expect(mapGameSnapshot(game.snapshot(viewer))!.declarationReviewResult).toBeUndefined();
    }
  } finally { game.close(); }
});

it('projects public and direct chat pages without adding private fields', () => {
  const page = {
    entries: [
      {
        seq: 1, at: 1000,
        sender: { accountId: 'alice' as AccountId, displayName: 'Alice' },
        recipient: { accountId: 'bob' as AccountId, displayName: 'Bob' },
        body: 'secret',
      },
    ],
    head: 1,
    hasMore: false,
  };
  expect(mapChatPage(page, { channel: 'direct', peerAccountId: 'bob' })).toEqual({
    channel: 'direct', peerAccountId: 'bob',
    entries: [{
      seq: 1, at: 1000,
      sender: { accountId: 'alice', displayName: 'Alice' },
      recipient: { accountId: 'bob', displayName: 'Bob' },
      body: 'secret',
    }],
    head: 1,
    hasMore: false,
  });
  const publicPage = {
    ...page,
    entries: [{ seq: 1, at: 1000, sender: { accountId: 'alice' as AccountId, displayName: 'Alice' }, body: 'secret' }],
  };
  const publicView = mapChatPage(publicPage, { channel: 'public' });
  expect(publicView).toEqual({
    channel: 'public',
    entries: [{ seq: 1, at: 1000, sender: { accountId: 'alice', displayName: 'Alice' }, body: 'secret' }],
    head: 1,
    hasMore: false,
  });
  expect(publicView).not.toHaveProperty('peerAccountId');
});

it('preserves the recorded game day when projecting chat history', () => {
  const game = { id: 'game-1' as import('@ticktale/core').GameId, day: 2, phase: 'day' as const };
  const view = mapChatPage({ entries: [{ seq: 1, at: 1000, body: '第二天发言',
    sender: { accountId: 'alice' as AccountId, displayName: 'Alice' }, game }], head: 1, hasMore: false }, { channel: 'public' });
  expect(view.entries[0]).toMatchObject({ game });
  expect(view.entries[0]?.game).not.toBe(game);
});

it('projects chat participants without avatar resources', () => {
  const view = mapChatPage({
    entries: [{ seq: 1, at: 1000, body: 'hello',
      sender: { accountId: 'alice' as AccountId, displayName: 'Alice' },
      recipient: { accountId: 'bob' as AccountId, displayName: 'Bob' },
    }], head: 1, hasMore: false,
  }, { channel: 'direct', peerAccountId: 'bob' });
  expect(view.entries[0]).toEqual({
    seq: 1, at: 1000, body: 'hello',
    sender: { accountId: 'alice', displayName: 'Alice' },
    recipient: { accountId: 'bob', displayName: 'Bob' },
  });
});
