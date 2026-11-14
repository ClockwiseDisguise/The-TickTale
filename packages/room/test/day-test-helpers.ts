import { expect } from 'vitest';
import type { CommandActor } from '@ticktale/core';
import type { GameSession } from '../src/game-session.js';
import type { RoomGameCommand } from '../src/game-command.js';

export async function reviewDeclarationForTest(game: GameSession, allow = true) {
  const storyteller = { kind: 'storyteller' } as const;
  await expect.poll(() => game.snapshot(storyteller).pendingDeclarationReview?.id).toBeTruthy();
  const review = game.snapshot(storyteller).pendingDeclarationReview!;
  await game.dispatch({ type: 'reviewDeclaration', id: review.id, actor: review.actor, day: review.day, allow }, storyteller);
  return review;
}

export async function reviewDeclarationInRoomForTest(manager: import('../src/index.js').RoomManager, roomId: import('@ticktale/core').RoomId, host: import('@ticktale/core').AccountId, allow = true) {
  await expect.poll(async () => (await manager.getGameSnapshot(roomId, host)).pendingDeclarationReview?.id).toBeTruthy();
  const review = (await manager.getGameSnapshot(roomId, host)).pendingDeclarationReview!;
  await manager.dispatch(roomId, host, { type: 'reviewDeclaration', id: review.id, actor: review.actor, day: review.day, allow }).completed;
  return review;
}

export async function confirmNominationForTest(game: GameSession) {
  await expect.poll(() => game.pending.find(p => (p.question as { prompt?: string }).prompt === '确认受理本次提名')?.id).toBeTruthy();
  const question = game.pending.find(p => (p.question as { prompt?: string }).prompt === '确认受理本次提名')!;
  game.answer(question.id, { confirmed: true }, true);
}
export async function nominateForTest(game: GameSession, command: RoomGameCommand, actor: CommandActor) {
  const work = game.dispatch(command, actor);
  await confirmNominationForTest(game);
  return work;
}

export async function nominateInRoomForTest(manager: import('../src/index.js').RoomManager, roomId: import('@ticktale/core').RoomId, host: import('@ticktale/core').AccountId, actor: import('@ticktale/core').AccountId, nominee: number) {
  const work = manager.dispatch(roomId, actor, { type: 'nominate', nominee });
  await work.accepted;
  await expect.poll(async () => (await manager.pendingDecisions(roomId, host)).find(p => (p.question as { prompt?: string }).prompt === '确认受理本次提名')?.id).toBeTruthy();
  const question = (await manager.pendingDecisions(roomId, host)).find(p => (p.question as { prompt?: string }).prompt === '确认受理本次提名')!;
  await manager.answerDecision(roomId, host, question.id, { confirmed: true });
  return work.completed;
}
