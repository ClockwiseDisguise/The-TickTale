import { createFiveSeatStartRequest, createHumanRoom, setTestPreset, startTestGame } from './test-kit.js';
import { prepareGameEvents, projectJournalEntry, recordGameEvent } from '@ticktale/core';
import { JOURNAL_PAGE_BYTES, journalPageSchema } from '@ticktale/protocol';
import type { AccountId, GameId, GameViewer, NightContext, RoleId, RoomId } from '@ticktale/core';
import { describe, expect, it } from 'vitest';
import { gameInformationSchema } from '@ticktale/core';
import { poisoner } from '../../characters/src/minions/poisoner.js';
import {
  createGameSession, createInMemoryJoinThrottle, createInMemoryRoomRepository, createRoomManager,
} from '../src/index.js';
import type { GameSession, RoomArchiveObserver, RoomJournalObservation } from '../src/index.js';
import { createTestGameIds, createTestRandom, createTestRegistry, createTestRoomKeyHasher, TEST_SCRIPT } from './test-kit.js';

const ROOM = '100001' as RoomId;
const GAME = 'game-1' as GameId;

const request = () => createFiveSeatStartRequest(GAME);

async function startWithImp(impHook: (ctx: NightContext, game: GameSession) => Promise<void>, archive?: RoomArchiveObserver) {
  const registry = createTestRegistry();
  registry.register({ id: 'imp', team: 'demon', firstNightOrder: 1, hooks: { onFirstNight: ctx => impHook(ctx, game) } });
  const game = createGameSession({ roomId: ROOM, gameId: GAME, registry, random: createTestRandom(), archive,
    members: [{ accountId: 'seat1' as AccountId, seat: 1 }, { accountId: 'seat2' as AccountId, seat: 2 }] });
  await game.start(request());
  const night = game.dispatch({ type: 'enterNight' }, { kind: 'storyteller' });
  await expect.poll(() => game.pending.length).toBe(1);
  return { game, night };
}

function allEntries(game: GameSession, viewer: GameViewer) {
  return game.journalPage(viewer, { afterOffset: 0, epoch: game.snapshot(viewer).journalEpoch, limit: 500 });
}

describe('canonical journal delivery', () => {
  it('publishes an updated head after async choice and information without another gateway event', async () => {
    const viewer = { kind: 'player', seat: 5 } as const;
    const observedHeads: number[] = [];
    let game!: GameSession;
    let held = false;
    let release!: () => void;
    const registry = createTestRegistry();
    registry.register({ id: 'imp', team: 'demon', firstNightOrder: 1, hooks: { onFirstNight: async ctx => {
      await ctx.choose.player({ prompt: 'Target', candidates: [{ seat: 1, alive: true }] });
      await ctx.inform({ type: 'evilNeighborCount', count: 0 });
      held = true;
      await new Promise<void>(resolve => { release = resolve; });
    } } });
    game = createGameSession({ roomId: ROOM, gameId: GAME, registry, random: createTestRandom(),
      onChange: () => observedHeads.push(game.snapshot(viewer).journalHead),
    });
    await game.start(request());
    const night = game.dispatch({ type: 'enterNight' }, { kind: 'storyteller' });
    await expect.poll(() => game.pending.length).toBe(1);
    const before = game.snapshot(viewer).journalHead;
    observedHeads.length = 0;
    game.answer(game.pending[0]!.id, [1]);
    await expect.poll(() => held).toBe(true);
    try {
      // Observe publication, not an explicit post-delivery snapshot pull.
      await expect.poll(() => observedHeads).toContain(before + 2);
    } finally { release(); await night; game.close(); }
  });

  it('delivers actual other-recipient information before withheld public and truth facts commit', async () => {
    const capture: RoomJournalObservation[] = [];
    const { game, night } = await startWithImp(async (ctx, session) => {
      recordGameEvent(session.state, { audience: { kind: 'public' }, event: { type: 'public.claim', seat: 5, claim: { type: 'statement', text: 'committed' } } });
      await ctx.informPlayer({ seat: 1, alive: true }, { type: 'evilNeighborCount', count: 0 });
      await ctx.storyteller.decide({ type: 'freeform', prompt: 'Continue?', schema: { parse: String } });
    }, { journal: (_id, batch) => capture.push(...batch), players() {}, interrupted() {} });
    const withheld = capture.filter(row => row.entry.event.type === 'public.claim');
    expect(withheld).toHaveLength(1);
    expect(withheld[0]!.publicEntry).toBeUndefined();
    const player = { kind: 'player', seat: 1 } as const;
    const before = allEntries(game, player);
    expect(before.entries.at(-1)?.event).toEqual({ type: 'information.received', recipientSeat: 1, channel: 'setup', actualMessage: { type: 'evilNeighborCount', count: 0 } });
    const actual = capture.flatMap(row => row.deliveries ?? []).filter(d => d.accountId === 'seat1').map(d => d.entry);
    expect(actual).toEqual(before.entries);
    expect(JSON.stringify(allEntries(game, { kind: 'player', seat: 2 }))).not.toContain('evilNeighborCount');
    expect(JSON.stringify(allEntries(game, { kind: 'storyteller' }))).not.toContain('committed');
    expect(allEntries(game, { kind: 'storyteller' }).entries.at(-1)?.event.type).toBe('information.received');
    game.answer(game.pending[0]!.id, 'yes'); await night;
    const page = game.journalPage(player, { afterOffset: before.head, epoch: before.epoch, limit: 1 });
    expect(page.entries[0]?.event.type).toBe('public.claim');
    const complete = allEntries(game, player);
    expect(capture.flatMap(row => row.deliveries ?? []).filter(d => d.accountId === 'seat1').map(d => d.entry)).toEqual(complete.entries);
    expect(capture.find(row => row.publicEntry?.event.type === 'public.claim')).toBeDefined();
    expect(complete.entries.filter(e => e.event.type === 'information.received' && e.event.actualMessage.type === 'evilNeighborCount')).toHaveLength(1);
    expect(complete.entries.map(e => e.seq)).toEqual(complete.entries.map((_, i) => i + 1));
    expect(complete.entries.at(-1)?.event.type).toBe('public.claim');
    const truthViewer = { kind: 'storyteller' } as const;
    const truth = allEntries(game, truthViewer);
    const receiptIndex = truth.entries.findIndex(e => e.event.type === 'information.received' && e.event.actualMessage.type === 'evilNeighborCount');
    const claimIndex = truth.entries.findIndex(e => e.event.type === 'public.claim');
    expect(receiptIndex).toBeLessThan(claimIndex);
    expect(truth.entries[receiptIndex]!.seq).toBeGreaterThan(truth.entries[claimIndex]!.seq);
    const collected = [];
    for (let offset = 0; offset < truth.head; offset++) {
      const page = game.journalPage(truthViewer, { afterOffset: offset, epoch: truth.epoch, limit: 1 });
      expect(page.head).toBe(truth.head);
      expect(page.hasMore).toBe(offset + 1 < truth.head);
      collected.push(...page.entries);
    }
    expect(collected).toEqual(truth.entries);
    game.close();
  });

  it('reports an interrupted first night after a mutated action fails without a truth reveal', async () => {
    const registry = createTestRegistry();
    const stopped: GameId[] = [];
    registry.register({ id: 'imp', team: 'demon', firstNightOrder: 1, hooks: { onFirstNight: async () => { throw new Error('night failed'); } } });
    const game = createGameSession({ roomId: ROOM, gameId: GAME, registry, random: createTestRandom(),
      archive: { journal() {}, players() {}, interrupted: id => stopped.push(id) } });
    try {
      await game.start(request());
      await expect(game.dispatch({ type: 'enterNight' }, { kind: 'storyteller' })).rejects.toThrow();
      expect(stopped).toEqual([GAME]);
      expect(game.state.journal.revealed).toBe(false);
    } finally { game.close(); }
  });

  it('resets stale epoch offsets after reveal and across permission scopes', async () => {
    const { game, night } = await startWithImp(async ctx => {
      await ctx.action.run('secret', async () => { ctx.action.resolve({ outcome: 'effective' }); });
      await ctx.storyteller.decide({ type: 'freeform', prompt: 'Continue?', schema: { parse: String } });
    });
    const viewer = { kind: 'player', seat: 1 } as const;
    const before = allEntries(game, viewer);
    expect(JSON.stringify(before)).not.toContain('secret');
    const foreign = game.journalPage({ kind: 'spectator' }, { afterOffset: 999, epoch: before.epoch, limit: 500 });
    expect(foreign.entries.length).toBeGreaterThan(0);
    expect(foreign.epoch).not.toBe(before.epoch);
    game.answer(game.pending[0]!.id, 'yes'); await night;
    await game.dispatch({ type: 'forceEnd', winner: 'good', reason: 'replay' }, { kind: 'storyteller' });
    const replayed = game.journalPage(viewer, { afterOffset: before.head, epoch: before.epoch, limit: 500 });
    expect(replayed.epoch).not.toBe(before.epoch);
    expect(replayed.entries[0]?.seq).toBe(1);
    expect(JSON.stringify(replayed)).toContain('secret');
    expect(replayed.entries.map(e => e.seq)).toEqual([...replayed.entries.map(e => e.seq)].sort((a,b) => a-b));
    game.close();
  });
  it.each([false, true])('keeps the player card linked to its own event when the journal is revealed (pass=%s)', async passed => {
    const { game, night } = await startWithImp(async ctx => {
      await ctx.action.run('choice', async () => {
        await ctx.choose.player({ prompt: 'Target', candidates: [{ seat: 1, alive: true }], optional: true });
        ctx.action.resolve({ outcome: 'effective' });
      });
    });
    try {
      const viewer = { kind: 'player', seat: 5 } as const;
      game.answer(game.pending[0]!.id, passed ? [] : [1]);
      await night;
      const read = () => {
        const entry = allEntries(game, viewer).entries.find(e => e.event.type === (passed ? 'choice.passed' : 'choice.made'));
        const cards = game.snapshot(viewer).actionCards?.filter(card => card.content.type === 'selection');
        expect(entry).toBeDefined();
        expect(cards).toHaveLength(1);
        expect(cards![0]!.eventId).toBe(entry!.id);
        return cards![0]!;
      };
      const before = read();
      await game.dispatch({ type: 'forceEnd', winner: 'good', reason: 'replay' }, { kind: 'storyteller' });
      const after = read();
      expect(after.cardId).toBe(before.cardId);
      expect(after.eventId).not.toBe(before.eventId);
    } finally { game.close(); }
  });

  it.each([false, true])('delivers accepted choice promptly and retains it after a later failure (pass=%s)', async passed => {
    const { game, night } = await startWithImp(async ctx => {
      await ctx.action.run('choice', async () => {
        await ctx.choose.player({ prompt: 'Target', candidates: [{ seat: 1, alive: true }], optional: true });
        await ctx.storyteller.decide({ type: 'freeform', prompt: 'Continue?', schema: { parse: String } });
        throw new Error('later failure');
      });
    });
    const rejected = expect(night).rejects.toThrow('later failure');
    game.answer(game.pending[0]!.id, passed ? [] : [1]);
    await expect.poll(() => game.pending[0]?.kind).toBe('storyteller');
    const owner = allEntries(game, { kind: 'player', seat: 5 });
    const choice = owner.entries.find(e => e.event.type === (passed ? 'choice.passed' : 'choice.made'));
    expect(choice).toMatchObject({ actionId: 'a1', actorSeat: 5, audience: { kind: 'seat', seat: 5 }, event: { chooserSeat: 5, displayRole: 'imp', choiceKind: 'player' } });
    if (!passed) expect(choice?.event).toMatchObject({ selection: { seats: [1] } });
    expect(allEntries(game, { kind: 'player', seat: 1 }).entries.some(e => e.event.type.startsWith('choice.'))).toBe(false);
    expect(JSON.stringify(allEntries(game, { kind: 'storyteller' }))).not.toContain('action.started');
    game.answer(game.pending[0]!.id, 'yes'); await rejected;
    expect(allEntries(game, { kind: 'player', seat: 5 }).entries).toEqual(owner.entries);
    game.close();
  });

  it('keeps ordinary metadata identical when invisible action facts are inserted', async () => {
    async function history(hidden: number) {
      const { game, night } = await startWithImp(async ctx => {
        for (let index = 0; index < hidden; index++) {
          await ctx.action.run('hidden', async () => { ctx.action.resolve({ outcome: 'effective' }); });
        }
        await ctx.action.run('visible', async () => { await ctx.inform({ type: 'evilNeighborCount', count: 0 }); });
        await ctx.storyteller.decide({ type: 'freeform', prompt: 'Continue?', schema: { parse: String } });
      });
      const viewer = { kind: 'player', seat: 5 } as const;
      const first = allEntries(game, viewer);
      game.answer(game.pending[0]!.id, 'yes'); await night;
      const complete = allEntries(game, viewer);
      expect(complete.entries.slice(0, first.head)).toEqual(first.entries);
      const paged = game.journalPage(viewer, { afterOffset: first.head - 1, epoch: first.epoch, limit: 1 });
      expect(paged.entries[0]).toEqual(first.entries.at(-1));
      game.close(); return complete;
    }
    expect(await history(7)).toEqual(await history(0));
  });

  it('retains impaired ability identity receipts without changing identity or pending action roles before and after commit', async () => {
    const registry = createTestRegistry();
    registry.register(poisoner);
    registry.register({ id: 'chef', team: 'townsfolk', firstNightOrder: 100, hooks: {
      onFirstNight: async ctx => {
        // A host-contract fixture may deliver identity-shaped ability information; it must not update setup knowledge.
        await ctx.inform(await ctx.storyteller.decide({ type: 'freeform', prompt: 'Ability identity receipt', schema: gameInformationSchema, reference: { reason: 'malady' } }));
        await ctx.choose.player({ prompt: 'After false information', candidates: ctx.players });
      },
      onDawn: async ctx => {
        await ctx.choose.player({ prompt: 'After committed information', candidates: ctx.players });
      },
    } });
    const game = createGameSession({ roomId: ROOM, gameId: GAME, registry, random: createTestRandom() });
    const setup = request();
    await game.start({ ...setup,
      script: { ...setup.script, roles: ['chef', 'librarian', 'investigator', 'poisoner', 'imp'] },
      seats: [{ seat: 1, role: 'chef' }, ...setup.seats.slice(1)],
    });
    const viewer = { kind: 'player', seat: 1 } as const;
    expect(game.knownIdentity(1)).toEqual({ role: 'chef', alignment: 'good' });
    const night = game.dispatch({ type: 'enterNight' }, { kind: 'storyteller' });
    await expect.poll(() => game.pending[0]?.ownerSeat).toBe(4);
    game.answer(game.pending[0]!.id, [1]);
    await expect.poll(() => game.pending[0]?.question).toMatchObject({ form: { type: 'confirmation' } });
    game.answer(game.pending[0]!.id, { confirmed: true }, true);
    await expect.poll(() => game.pending[0]?.question).toMatchObject({ reference: { reason: 'malady' } });
    const falseIdentity = { type: 'identity', role: 'imp', alignment: 'evil' } as const;
    game.answer(game.pending[0]!.id, falseIdentity);
    await expect.poll(() => game.pending[0]?.question).toMatchObject({ prompt: 'After false information' });
    const assertReceivedIdentity = () => {
      const snapshot = game.snapshot(viewer);
      expect.soft(game.knownIdentity(1)).toEqual({ role: 'chef', alignment: 'good' });
      expect.soft(snapshot.view).toMatchObject({ self: { identity: { role: 'chef', alignment: 'good' } } });
      expect.soft(snapshot.decisions[0]?.decision.question).toMatchObject({ roleId: 'chef' });
    };
    const falseReceipts = () => allEntries(game, viewer).entries.filter(entry =>
      entry.event.type === 'information.received' && entry.event.channel === 'ability');
    const provisional = falseReceipts();
    expect(provisional).toHaveLength(1);
    expect(provisional[0]?.event).toEqual({ type: 'information.received', recipientSeat: 1,
      channel: 'ability', displayRole: 'chef', actualMessage: falseIdentity });
    assertReceivedIdentity();
    game.answer(game.pending[0]!.id, [2]);
    await night;
    expect(falseReceipts()).toEqual(provisional);
    const day = game.dispatch({ type: 'enterDay' }, { kind: 'storyteller' });
    await expect.poll(() => game.pending[0]?.question).toMatchObject({ prompt: 'After committed information' });
    assertReceivedIdentity();
    expect(falseReceipts()).toEqual(provisional);
    game.answer(game.pending[0]!.id, [2]);
    await day;
    game.close();
  });

  it('updates known identity only from delivered identity and preserves old display roles', async () => {
    const { game, night } = await startWithImp(async ctx => {
      await ctx.inform({ type: 'evilNeighborCount', count: 0 });
      await ctx.changeRole({ seat: 5, alive: true }, 'poisoner');
      await ctx.storyteller.decide({ type: 'freeform', prompt: 'before identity delivery', schema: { parse: String } });
      await ctx.informPlayer({ seat: 5, alive: true }, { type: 'identity', role: 'poisoner', alignment: 'evil' });
      await ctx.choose.player({ prompt: 'after identity delivery', candidates: ctx.players });
    });
    const viewer = { kind: 'player', seat: 5 } as const;
    expect(game.knownIdentity(5)?.role).toBe('imp');
    game.answer(game.pending[0]!.id, 'yes');
    await expect.poll(() => game.pending[0]?.question).toMatchObject({ prompt: 'after identity delivery' });
    const entries = allEntries(game, viewer).entries;
    expect(game.snapshot(viewer).view).toMatchObject({ self: { identity: { role: 'poisoner' } } });
    expect(game.knownIdentity(5)).toEqual({ role: 'poisoner', alignment: 'evil' });
    expect(entries.at(-1)?.event).toMatchObject({ channel: 'setup', actualMessage: { type: 'identity', role: 'poisoner', alignment: 'evil' } });
    expect(game.snapshot(viewer).decisions[0]?.decision.question).toMatchObject({ roleId: 'poisoner' });
    expect(entries.find(e => e.event.type === 'information.received' && e.event.actualMessage.type === 'evilNeighborCount')?.event).toMatchObject({ displayRole: 'imp' });
    expect(entries.find(e => e.event.type === 'information.received' && e.event.actualMessage.type === 'identity')?.event).toMatchObject({ actualMessage: { role: 'imp' }, displayRole: 'imp' });
    game.answer(game.pending[0]!.id, [1]); await night; game.close();
  });

  it.each([0, 4096])('bounds pages by UTF-8 bytes and 500 entries with forward progress (length=%s)', async length => {
    let session!: GameSession;
    const { game, night } = await startWithImp(async ctx => {
      await ctx.storyteller.decide({ type: 'freeform', prompt: 'Continue?', schema: { parse: String } });
      for (let i = 0; i < 520; i++) recordGameEvent(session.state, { audience: { kind: 'public' }, event: { type: 'public.claim', seat: 5, claim: { type: 'statement', text: '界'.repeat(length) } } });
    });
    session = game; game.answer(game.pending[0]!.id, 'yes'); await night;
    const viewer = { kind: 'player', seat: 1 } as const;
    const epoch = game.snapshot(viewer).journalEpoch;
    let offset = 0; const ids = new Set<string>();
    for (;;) {
      const page = game.journalPage(viewer, { afterOffset: offset, epoch, limit: 1000 });
      expect(new TextEncoder().encode(JSON.stringify(page)).byteLength).toBeLessThanOrEqual(262144);
      expect(page.entries.length).toBeLessThanOrEqual(500);
      expect(page.entries.length).toBeGreaterThan(0);
      if (offset === 0) {
        if (length) expect(page.entries.length).toBeLessThan(500);
        else expect(page.entries).toHaveLength(500);
        expect(page.hasMore).toBe(true);
      }
      for (const entry of page.entries) { expect(ids.has(entry.id)).toBe(false); ids.add(entry.id); }
      offset += page.entries.length;
      if (!page.hasMore) { expect(offset).toBe(page.head); break; }
    }
    expect(ids.size).toBeGreaterThanOrEqual(520); game.close();
  });

  it('reserves the final hasMore byte at the exact room-to-protocol page boundary', async () => {
    const viewer = { kind: 'player', seat: 1 } as const;
    const encodedBytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength;
    let offset = 0;
    let epoch = '';
    const { game, night } = await startWithImp(async (ctx, session) => {
      await ctx.storyteller.decide({ type: 'freeform', prompt: 'Continue?', schema: { parse: String } });
      const snapshot = session.snapshot(viewer);
      offset = snapshot.journalHead;
      epoch = snapshot.journalEpoch;
      const claims = [];
      for (let i = 0; i < 21; i++) {
        const claim = recordGameEvent(session.state, { audience: { kind: 'public' }, event: { type: 'public.claim', seat: 5, claim: { type: 'statement', text: '界'.repeat(4096) } } });
        claims.push(projectJournalEntry(claim, { seq: offset + i + 1 }));
      }
      const [last] = prepareGameEvents(session.state, [{ audience: { kind: 'public' }, event: { type: 'public.claim', seat: 5, claim: { type: 'statement', text: '' } } }]);
      const emptyFinalPage = { entries: [...claims, projectJournalEntry(last!, { seq: offset + 22 })], head: offset + 22, epoch, hasMore: false };
      const padding = JOURNAL_PAGE_BYTES + 1 - encodedBytes(emptyFinalPage);
      expect(padding).toBeGreaterThan(0);
      const text = '界'.repeat(Math.floor(padding / 3)) + 'x'.repeat(padding % 3);
      expect(text.length).toBeLessThanOrEqual(4096);
      const final = recordGameEvent(session.state, { audience: { kind: 'public' }, event: { type: 'public.claim', seat: 5, claim: { type: 'statement', text } } });
      const hypothetical = { ...emptyFinalPage, entries: [...claims, projectJournalEntry(final, { seq: offset + 22 })] };
      expect(encodedBytes({ ...hypothetical, hasMore: true })).toBe(JOURNAL_PAGE_BYTES);
      expect(encodedBytes(hypothetical)).toBe(JOURNAL_PAGE_BYTES + 1);
    });
    game.answer(game.pending[0]!.id, 'yes'); await night;
    try {
      const first = game.journalPage(viewer, { afterOffset: offset, epoch, limit: 500 });
      expect.soft(encodedBytes(first)).toBeLessThanOrEqual(JOURNAL_PAGE_BYTES);
      expect.soft(journalPageSchema.safeParse(first).success).toBe(true);
      expect(first.hasMore).toBe(true);
      expect(first.entries).toHaveLength(21);
      const final = game.journalPage(viewer, { afterOffset: offset + first.entries.length, epoch, limit: 500 });
      expect(encodedBytes(final)).toBeLessThanOrEqual(JOURNAL_PAGE_BYTES);
      expect(journalPageSchema.parse(final)).toEqual(final);
      expect(final.entries).toHaveLength(1);
      expect(final.hasMore).toBe(false);
      expect(offset + first.entries.length + final.entries.length).toBe(final.head);
    } finally { game.close(); }
  });

  it('updates public life only at commit boundaries and keeps storyteller truth separate', async () => {
    const { game, night } = await startWithImp(async (ctx) => {
      await ctx.kill({ seat: 2, alive: true });
      await ctx.storyteller.decide({ type: 'freeform', prompt: 'Continue?', schema: { parse: String } });
    });
    const alive = (viewer: GameViewer) => (game.snapshot(viewer).view as { players: readonly { seat: number; alive: boolean }[] })
      .players.find((player) => player.seat === 2)!.alive;
    expect(alive({ kind: 'player', seat: 1 })).toBe(true);
    game.answer(game.pending[0]!.id, 'yes');
    await night;
    // 夜死只写说书人真相，公开生死等黎明提交才变。
    expect(alive({ kind: 'storyteller' })).toBe(false);
    expect(alive({ kind: 'player', seat: 1 })).toBe(true);
    await game.dispatch({ type: 'enterDay' }, { kind: 'storyteller' });
    expect(alive({ kind: 'player', seat: 1 })).toBe(false);
    expect(game.snapshot({ kind: 'player', seat: 1 }).journalHead).toBe(game.journalHead({ kind: 'player', seat: 1 }));
    game.close();
  });

  it('validates epoch bounds at the room boundary as well as transport', async () => {
    const { game, night } = await startWithImp(async ctx => {
      await ctx.storyteller.decide({ type: 'freeform', prompt: 'Continue?', schema: { parse: String } });
    });
    for (const epoch of ['', 'x'.repeat(201)]) {
      expect(() => game.journalPage({ kind: 'storyteller' }, { afterOffset: 0, epoch, limit: 500 })).toThrowError(expect.objectContaining({ code: 'invalid-request' }));
    }
    game.answer(game.pending[0]!.id, 'yes'); await night; game.close();
  });

  it('authenticates log pulls through room membership and rejects invalid offsets', async () => {
    const manager = createRoomManager({
      repository: createInMemoryRoomRepository(),
      roomId: () => '100001' as RoomId,
      now: () => 1000,
      keys: createTestRoomKeyHasher(),
      joinThrottle: createInMemoryJoinThrottle(),
      registry: createTestRegistry(),
      random: createTestRandom(),
      gameId: createTestGameIds(),
    });
    const host = 'host' as AccountId;
    const player = (seat: number) => `player-${seat}` as AccountId;
    try {
      const room = await createHumanRoom(manager, { accountId: host, displayName: 'Host' }, { title: '日志鉴权', roomKey: 'Night-26', seatCount: 5 });
      await manager.setScript(room.id, host, TEST_SCRIPT);
      for (const [index, role] of ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'].entries()) {
        await manager.join(room.id, { accountId: player(index + 1), displayName: `Player ${index + 1}` }, 'Night-26');
        await manager.sit(room.id, player(index + 1), index + 1);
        await setTestPreset(manager, room.id, index + 1, role as RoleId);
      }
      await startTestGame(manager, room.id, host).completed;
      await manager.dispatch(room.id, host, { type: 'enterNight' }).completed;
      await manager.dispatch(room.id, host, { type: 'enterDay' }).completed;

      const page = await manager.getGameJournal(room.id, player(1), 0, 'bootstrap', 500);
      expect(page.head).toBeGreaterThan(0);
      expect(page.entries).toHaveLength(page.head);
      await expect(manager.getGameJournal(room.id, 'stranger' as AccountId, 0, 'bootstrap', 500)).rejects.toMatchObject({ code: 'not-member' });
      await expect(manager.getGameJournal(room.id, host, -1, 'bootstrap', 500)).rejects.toMatchObject({ code: 'invalid-request' });
    } finally {
      manager.dispose();
    }
  });
});
