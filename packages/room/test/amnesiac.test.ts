import { expect, it } from 'vitest';
import { journalEntriesFor, type GameId, type RoomId } from '@ticktale/core';
import { amnesiac } from '../../characters/src/amnesiac/index.js';
import { officialCharacters } from '../../characters/src/registry.js';
import { createGameSession } from '../src/game-session.js';
import { projectGrimoireLog } from '../src/grimoire-log.js';
import { createTestRandom, createTestRegistry } from './test-kit.js';

const host = { kind: 'storyteller' } as const;
const player = { kind: 'player', seat: 1 } as const;
const roles = ['amnesiac', 'washerwoman', 'librarian', 'poisoner', 'imp'];

async function session() {
  const registry = createTestRegistry();
  for (const plugin of officialCharacters) if (!registry.has(plugin.id) || plugin.id === 'artist') registry.register(plugin);
  registry.register(amnesiac);
  const game = createGameSession({ registry, roomId: 'masked-room' as RoomId, gameId: 'masked-game' as GameId,
    random: createTestRandom(), confirmRoutineActions: false, deliveryDelay: { minSeconds: 0, maxSeconds: 0 } });
  await game.start({ gameId: game.gameId, script: { roles, minPlayers: 5, maxPlayers: 5 },
    seats: roles.map((role, index) => ({ role, seat: index + 1 })), options: { spectatorVisibility: 'public' } });
  return game;
}

it('剧本外能力只在说书人端实名展示，行动、回看、魔典及揭晓后的玩家日志都保密', async () => {
  const game = await session();
  const work = game.dispatch({ type: 'enterNight' }, host);
  const page = () => game.journalPage(player, { epoch: 'initial', afterOffset: 0, limit: 500 }).entries;
  const assertPrivate = () => expect(JSON.stringify([game.snapshot(player), page()])).not.toMatch(/snakecharmer|舞蛇人|交换|exchange/);
  try {
    await expect.poll(() => game.pending[0]?.kind).toBe('storyteller');
    const setup = game.pending[0]!;
    const ids = (setup.question as { candidates: { id: string }[] }).candidates.map(p => p.id);
    expect(ids.slice(0, 4)).toEqual(roles.slice(1));
    expect(ids).toEqual(expect.arrayContaining(['snakecharmer', 'drunk', 'spy', 'vortox']));
    expect(ids).not.toContain('amnesiac');
    expect(new Set(ids).size).toBe(officialCharacters.length - 1);
    assertPrivate();
    game.answer(setup.id, 'snakecharmer', true);
    await expect.poll(() => game.pending[0]?.kind).toBe('choose');
    const choice = game.pending[0]!;
    expect(choice.question).toMatchObject({ roleId: 'amnesiac', type: 'choosePlayer' });
    assertPrivate();
    game.answer(choice.id, [3], false);
    await work;
    assertPrivate();
    expect(page().some(({event}) => event.type === 'choice.made' && event.displayRole === 'amnesiac')).toBe(true);
    expect(JSON.stringify(game.snapshot(host))).toContain('snakecharmer');
    const journal = { ...game.state.journal, revealed: true };
    expect(JSON.stringify(journalEntriesFor(journal, host))).toContain('snakecharmer');
    expect(JSON.stringify(journalEntriesFor(journal, player))).not.toContain('snakecharmer');
    const grimoire = projectGrimoireLog(journal.entries, game.state.players.map(p => ({
      seat: p.seat, role: p.role, alive: p.alive, alignment: p.alignment, perceivedRole: null, drunk: false, poisoned: false, deadVoteAvailable: true,
    })));
    expect(JSON.stringify(grimoire)).not.toContain('snakecharmer');
  } finally { game.close(); await work.catch(() => {}); }
});

it('只向本人提供额外私下操作，房间回执没有原问题和能力名', async () => {
  const game = await session();
  const night = game.dispatch({ type: 'enterNight' }, host);
  try {
    await expect.poll(() => game.pending[0]?.kind).toBe('storyteller');
    game.answer(game.pending[0]!.id, 'artist', true);
    await night;
    await game.dispatch({ type: 'enterDay' }, host);
    expect(game.snapshot(player).dayAbilities).toMatchObject([{ role: 'amnesiac' }, { role: 'privateQuestion' }]);
    expect(game.snapshot({ kind: 'player', seat: 2 }).dayAbilities).toEqual([]);
    const question = '今天会下雨吗？';
    const visit = game.dispatch({ type: 'privateVisit', intentId: 'ask', request: { type: 'privateQuestion', question } }, player);
    await expect.poll(() => game.pending[0]?.kind).toBe('storyteller');
    const message = { type: 'artistAnswer', question, answer: 'no' };
    game.answer(game.pending[0]!.id, { message, reference: message }, true);
    await visit;
    const snapshot = game.snapshot(player);
    expect(snapshot.dayAbilities).toMatchObject([{ remaining: 1 }, { remaining: 0 }]);
    expect(JSON.stringify(snapshot)).not.toMatch(/artist|艺术家|今天会下雨吗/);
    expect(JSON.stringify(snapshot.actionCards)).toContain('amnesiacClue');
  } finally { game.close(); await night.catch(() => {}); }
});
