import { expect, it } from 'vitest';
import type { GameId, PendingDecision, QuestionForm, RoomId } from '@ticktale/core';
import { createOfficialRegistry, officialCharacters } from '../../characters/src/registry.js';
import { createGameSession, type GameSession } from '../src/game-session.js';
import { createTestRandom } from './test-kit.js';

const host = { kind: 'storyteller' } as const;
async function pending(game: GameSession) {
  await expect.poll(() => game.pending.length).toBeGreaterThan(0);
  return game.pending[0]!;
}
function answer(game: GameSession, decision: PendingDecision, override?: unknown) {
  const question = decision.question as { type: string; form?: QuestionForm };
  const form = question.form;
  const value = override ?? (question.type === 'choosePlayer' ? [4]
    : form?.type === 'confirmation' ? { confirmed: true }
    : form?.type === 'information' ? form.value
    : form?.type === 'informationPlan' && form.plan.defaultOptionId
      ? { planId: form.plan.id, revision: form.plan.revision, optionId: form.plan.defaultOptionId }
    : form?.type === 'recognition' ? true
    : form?.type === 'bluffs' ? form.roles.slice(0, form.count).map(role => role.id) : undefined);
  if (value === undefined) throw new Error(`Unhandled decision ${JSON.stringify(question)}`);
  game.answer(decision.id, value, decision.kind === 'storyteller');
}
async function finish(game: GameSession, work: Promise<unknown>) {
  let done = false;
  void work.then(() => { done = true; }, () => { done = true; });
  await expect.poll(() => {
    if (game.pending[0]) answer(game, game.pending[0]);
    return done;
  }).toBe(true);
  await work;
}

it('marks the real Ravenkeeper receipt received before later night work completes, without revealing the death', async () => {
  const roles = ['ravenkeeper', 'empath', 'soldier', 'poisoner', 'imp'];
  const game = createGameSession({ roomId: '100001' as RoomId, gameId: 'receipt' as GameId,
    registry: createOfficialRegistry(), random: createTestRandom() });
  await game.start({ gameId: game.gameId, script: { roles: officialCharacters.map(role => role.id), minPlayers: 5, maxPlayers: 15 },
    seats: roles.map((role, index) => ({ seat: index + 1, role })), options: { spectatorVisibility: 'public' } });
  await finish(game, game.dispatch({ type: 'enterNight' }, host));
  await game.dispatch({ type: 'enterDay' }, host);
  const night = game.dispatch({ type: 'enterNight' }, host);
  try {
    for (;;) {
      const decision = await pending(game);
      if (decision.ownerSeat === 5) { answer(game, decision, [1]); break; }
      answer(game, decision);
    }
    answer(game, await pending(game));
    const choice = await pending(game);
    expect(choice.ownerSeat).toBe(1);
    answer(game, choice, [2]);
    const approval = await pending(game);
    expect(game.snapshot({ kind: 'player', seat: 1 }).actions[0]).toMatchObject({ state: 'submitted', targets: [2] });
    answer(game, approval);
    expect((await pending(game)).question).toMatchObject({ roleId: 'empath' });
    const owner = { kind: 'player', seat: 1 } as const;
    const receipts = game.journalPage(owner, { afterOffset: 0, epoch: 'initial', limit: 100 }).entries;
    expect(receipts).toContainEqual(expect.objectContaining({ event: expect.objectContaining({ type: 'information.received', channel: 'ability', actualMessage: { type: 'playerRole', player: { seat: 2 }, role: 'empath' } }) }));
    expect(game.snapshot(owner).actions[0]).toMatchObject({ state: 'received', targets: [2], roleId: 'ravenkeeper' });
    expect(game.snapshot(owner).actions[0]).not.toHaveProperty('results');
    expect(game.snapshot(owner).view!.players[0]!.alive).toBe(true);
    expect(game.snapshot(owner).actions[0]!.state).toBe('received');
    expect(game.snapshot({ kind: 'player', seat: 2 }).actions.some(action => action.actorSeat === 1)).toBe(false);
    expect(game.journalPage({ kind: 'player', seat: 2 }, { afterOffset: 0, epoch: 'initial', limit: 100 }).entries.some(entry => entry.event.type === 'information.received' && entry.event.recipientSeat === 1)).toBe(false);
    await finish(game, night);
  } finally { game.close(); await night.catch(() => {}); }
});
