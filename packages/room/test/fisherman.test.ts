import { expect, it } from 'vitest';
import type { GameId, GameViewer, RoomId } from '@ticktale/core';
import { fisherman } from '../../characters/src/townsfolk/fisherman.js';
import { createGameSession, type GameSession } from '../src/game-session.js';
import { createTestRandom, createTestRegistry } from './test-kit.js';

const host = { kind: 'storyteller' } as const;
const owner = { kind: 'player', seat: 1 } as const;
const command = { type: 'privateVisit', request: { type: 'fisherman' }, intentId: 'fisherman-once' } as const;

async function day() {
  const registry = createTestRegistry(); registry.register(fisherman);
  const game = createGameSession({ roomId: 'fisherman-room' as RoomId, gameId: 'fisherman-game' as GameId,
    registry, random: createTestRandom(), manualProgression: true, deliveryDelay: { minSeconds: 0, maxSeconds: 0 } });
  const roles = ['fisherman', 'washerwoman', 'librarian', 'poisoner', 'imp'];
  await game.start({ gameId: game.gameId, script: { roles, minPlayers: 5, maxPlayers: 5 },
    seats: roles.map((role, index) => ({ seat: index + 1, role })), options: { spectatorVisibility: 'public' } });
  await game.dispatch({ type: 'enterNight' }, host);
  await game.dispatch({ type: 'enterDay' }, host);
  return game;
}

function receipts(game: GameSession, viewer: GameViewer) {
  const snapshot = game.snapshot(viewer);
  return game.journalPage(viewer, { afterOffset: 0, epoch: snapshot.journalEpoch, limit: 100 }).entries
    .filter(entry => entry.event.type === 'information.received' && entry.event.actualMessage.type === 'fishermanAdvice');
}

it('真实房间渔夫私访只交给本人，等待中与完成后的重复请求均只裁决一次', async () => {
  const game = await day();
  const visit = game.dispatch(command, owner);
  const cleanup: Promise<unknown>[] = [visit];
  try {
    await expect.poll(() => game.pending.length).toBe(1);
    const pending = game.pending[0]!;
    expect(pending.kind).toBe('storyteller');
    expect(game.snapshot(host).decisions).toHaveLength(1);
    expect(game.snapshot(owner).decisions).toEqual([]);
    expect(game.snapshot({ kind: 'player', seat: 2 }).decisions).toEqual([]);
    expect(game.snapshot({ kind: 'spectator' }).decisions).toEqual([]);
    const duplicate = game.dispatch(command, owner); cleanup.push(duplicate);
    expect(game.pending.map(decision => decision.id)).toEqual([pending.id]);
    game.answer(pending.id, { type: 'fishermanAdvice', advice: '先听2号的推理，再决定今天的处决。', helpsTeamWin: true }, true);
    await Promise.all([visit, duplicate]);
    await game.dispatch(command, owner);
    await game.dispatch({ ...command, intentId: 'new-intent-same-ability' }, owner);
    expect(game.pending).toEqual([]);
    expect(receipts(game, owner)).toHaveLength(1);
    expect(receipts(game, owner)[0]).toMatchObject({ audience: { kind: 'seat', seat: 1 }, event: { channel: 'ability',
      actualMessage: { type: 'fishermanAdvice', advice: '先听2号的推理，再决定今天的处决。' } } });
    expect(receipts(game, host)).toHaveLength(1);
    expect(receipts(game, { kind: 'player', seat: 2 })).toEqual([]);
    expect(receipts(game, { kind: 'spectator' })).toEqual([]);
    expect(game.snapshot(owner).dayAbilities).toMatchObject([{ role: 'fisherman', remaining: 0 }]);
    expect(JSON.stringify(game.snapshot({ kind: 'player', seat: 2 }))).not.toContain('先听2号的推理');
    expect(game.state.journal.entries.filter(entry => entry.event.type === 'rule.applied' && entry.event.rule === 'abilityConsumed')).toHaveLength(1);
  } finally { game.close(); await Promise.allSettled(cleanup); }
});

it('真实房间禁止说书人冒充渔夫本人发起私访，夜间与死者也不能私访', async () => {
  const game = await day();
  try {
    await expect(game.dispatch(command, host)).rejects.toThrow();
    await game.dispatch({ type: 'enterNight' }, host);
    await expect(game.dispatch(command, owner)).rejects.toThrow();
    await game.dispatch({ type: 'enterDay' }, host);
    await game.dispatch({ type: 'storytellerKill', target: 1 }, host);
    await expect(game.dispatch(command, owner)).rejects.toThrow();
    expect(game.pending).toEqual([]);
    expect(receipts(game, owner)).toEqual([]);
  } finally { game.close(); }
});
