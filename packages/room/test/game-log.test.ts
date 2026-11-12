import type { AccountId, GameId, GameViewer, NightContext, RoleId, RoomId } from '@ticktale/core';
import { describe, expect, it } from 'vitest';
import {
  createGameSession, createInMemoryJoinThrottle, createInMemoryRoomRepository, createRoomManager,
} from '../src/index.js';
import type { GameSession } from '../src/index.js';
import { createTestGameIds, createTestRandom, createTestRegistry, createTestRoomKeyHasher, TEST_SCRIPT } from './test-kit.js';

const ROOM = '100001' as RoomId;
const GAME = 'game-1' as GameId;

function request() {
  return {
    gameId: GAME,
    script: {
      roles: ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'] as const,
      minPlayers: 5,
      maxPlayers: 5,
    },
    seats: [
      { seat: 1, role: 'washerwoman' },
      { seat: 2, role: 'librarian' },
      { seat: 3, role: 'investigator' },
      { seat: 4, role: 'poisoner' },
      { seat: 5, role: 'imp' },
    ] as const,
    options: { spectatorVisibility: 'public' as const },
  };
}

async function startWithImp(impHook: (ctx: NightContext) => Promise<void>) {
  const registry = createTestRegistry();
  registry.register({ id: 'imp', team: 'demon', firstNightOrder: 1, hooks: { onFirstNight: impHook } });
  const game = createGameSession({ roomId: ROOM, gameId: GAME, registry, random: createTestRandom() });
  await game.start(request());
  const night = game.dispatch({ type: 'enterNight' }, { kind: 'storyteller' });
  await expect.poll(() => game.pending.length).toBe(1);
  return { game, night };
}

function allEntries(game: GameSession, viewer: GameViewer) {
  return game.logView(viewer, { afterOffset: 0, limit: 1000 });
}

describe('game log pages', () => {
  it('delivers a provisional learn first and appends the withheld public entry at commit', async () => {
    const { game, night } = await startWithImp(async (ctx) => {
      await ctx.log({ type: 'nightAction', marker: 'pending' }, 'public');
      await ctx.tell({ seat: 1, alive: true }, { type: 'private-test', marker: 'delivered' });
      await ctx.storyteller.decide({ type: 'freeform', prompt: 'Continue?', schema: { parse: String } });
    });

    const playerOne = allEntries(game, { kind: 'player', seat: 1 });
    expect(JSON.stringify(playerOne.entries)).toContain('delivered');
    expect(JSON.stringify(playerOne.entries)).not.toContain('pending');
    expect(allEntries(game, { kind: 'player', seat: 2 }).entries).toEqual([]);
    const storyteller = allEntries(game, { kind: 'storyteller' });
    expect(JSON.stringify(storyteller.entries)).toContain('delivered');
    expect(JSON.stringify(storyteller.entries)).not.toContain('pending');

    const seathHeadBeforeCommit = playerOne.head;
    game.answer(game.pending[0]!.id, 'yes');
    await night;

    const repaired = game.logView({ kind: 'player', seat: 1 }, { afterOffset: seathHeadBeforeCommit, limit: 500 });
    expect(repaired.entries.map((entry) => entry.type)).toEqual(['nightAction']);
    const tail = allEntries(game, { kind: 'storyteller' }).entries.slice(-2);
    expect(tail.map((entry) => entry.type)).toEqual(['learn', 'nightAction']);
    expect(JSON.stringify(tail[0]!.data)).toContain('delivered');
    expect(tail[0]!.seq).toBeGreaterThan(tail[1]!.seq);

    const head = game.logHead({ kind: 'storyteller' });
    const collected: number[] = [];
    let offset = 0;
    for (;;) {
      const page = game.logView({ kind: 'storyteller' }, { afterOffset: offset, limit: 1 });
      expect(page.head).toBe(head);
      collected.push(...page.entries.map((entry) => entry.seq));
      offset += page.entries.length;
      if (!page.hasMore) break;
      expect(offset).toBeLessThan(head);
    }
    expect(collected).toEqual(allEntries(game, { kind: 'storyteller' }).entries.map((entry) => entry.seq));
    game.close();
  });

  it('re-pulls the whole stream after sealing so previously hidden entries appear once', async () => {
    const { game, night } = await startWithImp(async (ctx) => {
      await ctx.log({ type: 'storytellerSecret', marker: 'hidden' }, 'storyteller');
      await ctx.tell({ seat: 1, alive: true }, { type: 'private-test', marker: 'delivered' });
      await ctx.storyteller.decide({ type: 'freeform', prompt: 'Continue?', schema: { parse: String } });
    });
    game.answer(game.pending[0]!.id, 'yes');
    await night;

    const hiddenHead = game.logHead({ kind: 'player', seat: 1 });
    expect(JSON.stringify(allEntries(game, { kind: 'player', seat: 1 }).entries)).not.toContain('hidden');
    await game.dispatch({ type: 'forceEnd', winner: 'good', reason: 'sealed replay' }, { kind: 'storyteller' });

    const replayed = allEntries(game, { kind: 'player', seat: 1 });
    expect(replayed.head).toBe(game.logHead({ kind: 'storyteller' }));
    expect(replayed.head).toBeGreaterThan(hiddenHead);
    expect(JSON.stringify(replayed.entries)).toContain('hidden');
    expect(new Set(replayed.entries.map((entry) => entry.seq)).size).toBe(replayed.entries.length);
    game.close();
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
    expect(game.snapshot({ kind: 'player', seat: 1 }).logHead).toBe(game.logHead({ kind: 'player', seat: 1 }));
    game.close();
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
      const room = await manager.create({ accountId: host, displayName: 'Host' }, { title: '日志鉴权', roomKey: 'Night-26', seatCount: 5 });
      await manager.setScript(room.id, host, TEST_SCRIPT);
      for (const [index, role] of ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'].entries()) {
        await manager.join(room.id, { accountId: player(index + 1), displayName: `Player ${index + 1}` }, 'Night-26');
        await manager.sit(room.id, player(index + 1), index + 1);
        await manager.presetRole(room.id, host, index + 1, role as RoleId);
      }
      await manager.startGame(room.id, host).completed;
      await manager.dispatch(room.id, host, { type: 'enterNight' }).completed;
      await manager.dispatch(room.id, host, { type: 'enterDay' }).completed;

      const page = await manager.getGameLog(room.id, player(1), 0, 500);
      expect(page.head).toBeGreaterThan(0);
      expect(page.entries).toHaveLength(page.head);
      await expect(manager.getGameLog(room.id, 'stranger' as AccountId, 0, 500)).rejects.toMatchObject({ code: 'not-member' });
      await expect(manager.getGameLog(room.id, host, -1, 500)).rejects.toMatchObject({ code: 'invalid-request' });
    } finally {
      manager.dispose();
    }
  });
});
