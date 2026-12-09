import { expect, it } from 'vitest';
import type { GameId, RoomId } from '@ticktale/core';
import { officialCharacters } from '../../characters/src/registry.js';
import { createGameSession } from '../src/game-session.js';
import { createTestRandom, createTestRegistry } from './test-kit.js';

const storyteller = { kind: 'storyteller' } as const;
const cases = [
  { role: 'ogre', answers: [[2]], day: 0 },
  { role: 'philosopher', answers: ['washerwoman'], day: 0 },
  { role: 'organgrinder', answers: [[1]], day: 0 },
  { role: 'nightwatchman', answers: [[2]], day: 0 },
  { role: 'summoner', answers: [[2], 'imp'], day: 2 },
  { role: 'alhadikhia', answers: [[2, 3, 4]], day: 1 },
  { role: 'poisoner', answers: [[2]], day: 0 },
  { role: 'monk', answers: [[2]], day: 1 },
  { role: 'butler', answers: [[2]], day: 0 },
  { role: 'harpy', answers: [[2, 3]], day: 0 },
  { role: 'witch', answers: [[2]], day: 0 },
  { role: 'cerenovus', answers: [[2], 'washerwoman'], day: 0 },
  { role: 'pithag', answers: [[2], 'washerwoman'], day: 1 },
  { role: 'imp', answers: [[2]], day: 1 },
  { role: 'devilsadvocate', answers: [[2]], day: 0 },
  { role: 'fearmonger', answers: [[2]], day: 0 },
  { role: 'exorcist', answers: [[2]], day: 1 },
  { role: 'gambler', answers: [[2], 'washerwoman'], day: 1 },
  { role: 'snakecharmer', answers: [[2]], day: 0 },
  { role: 'courtier', answers: ['washerwoman'], day: 0 },
  { role: 'assassin', answers: [[2]], day: 1 },
  { role: 'pukka', answers: [[2]], day: 0 },
  { role: 'shabaloth', answers: [[2]], day: 1 },
  { role: 'po', answers: [[2]], day: 1 },
  { role: 'fanggu', answers: [[2]], day: 1 },
  { role: 'lordoftyphon', answers: [[2]], day: 1 },
  { role: 'vigormortis', answers: [[2]], day: 1 },
  { role: 'lleech', answers: [[2]], day: 0 },
  { role: 'ojo', answers: ['librarian'], day: 1 },
  { role: 'no-dashii', answers: [[2]], day: 1 },
  { role: 'vortox', answers: [[2]], day: 1 },
  { role: 'acrobat', answers: [[2]], day: 1 },
];

it.each(cases.flatMap(entry => [true, false].map(confirm => ({ ...entry, confirm }))))('$role respects routine confirmation=$confirm before settlement', async ({ role, answers, day, confirm }) => {
  const registry = createTestRegistry();
  registry.register(officialCharacters.find(plugin => plugin.id === role)!);
  const game = createGameSession({ roomId: 'routine-roles' as RoomId, gameId: 'routine-roles' as GameId,
    registry, random: createTestRandom(), confirmRoutineActions: confirm });
  const roles = ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'];
  await game.start({ gameId: game.gameId, script: { roles: [...new Set([...roles, role])], minPlayers: 5, maxPlayers: 5 },
    seats: roles.map((role, index) => ({ seat: index + 1, role })), options: { spectatorVisibility: 'public' } });
  if (day > 0) {
    await game.dispatch({ type: 'enterNight' }, storyteller);
    await game.dispatch({ type: 'enterDay' }, storyteller);
  }
  // Keep setup validation separate from exercising each production night hook.
  game.state.players[0]!.role = role;
  game.state.dayNumber = day;
  if (day > 0) { game.state.phase = 'day'; game.state.dayState.dayEnded = true; }
  const startSeq = game.state.journal.entries.at(-1)!.seq;
  const work = game.dispatch({ type: 'enterNight' }, storyteller);
  void work.catch(() => {});
  try {
    for (const answer of answers) {
      await expect.poll(() => game.pending[0]?.kind).toBe('choose');
      game.answer(game.pending[0]!.id, answer);
    }
    if (!confirm) {
      await expect.poll(() => game.state.journal.entries.some(entry => entry.seq > startSeq && entry.actorSeat === 1
        && entry.event.type === 'ruling.made' && entry.event.role === role && entry.event.answer === true)).toBe(true);
      expect(game.pending.some(decision => (decision.question as {actorSeat?: number;form?: {type: string}}).actorSeat === 1
        && (decision.question as {form?: {type: string}}).form?.type === 'confirmation')).toBe(false);
      return;
    }
    await expect.poll(() => (game.pending[0]?.question as { form?: { type: string } } | undefined)?.form?.type).toBe('confirmation');
    const pending = game.pending[0]!;
    game.tick();
    await Promise.resolve();
    expect(game.pending.map(decision => decision.id)).toContain(pending.id);
    expect(game.snapshot(storyteller).decisions.find(item => item.decision.id === pending.id)?.canAnswer).toBe(true);
    expect(game.state.journal.entries.some(entry => entry.seq > startSeq && entry.actorSeat === 1 && entry.event.type === 'action.resolved' && entry.event.role === role)).toBe(false);
    expect(game.state.journal.entries.some(entry => entry.seq > startSeq && entry.event.type === 'information.received' && entry.event.displayRole === role)).toBe(false);
    expect(game.state.players[1]!.role).toBe('librarian');
    expect(game.state.players[1]!.alive).toBe(true);
    game.answer(pending.id, { confirmed: true }, true);
    await expect.poll(() => game.pending.some(decision => decision.id === pending.id)).toBe(false);
  } finally { game.close(); await work.catch(() => {}); }
});
