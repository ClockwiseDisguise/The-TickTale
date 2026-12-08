import { expect, it } from 'vitest';
import type { SnapshotDto } from '@ticktale/protocol';
import { actionCommand, planPlayerActions } from '../../src/application/ai-player/runtime/room-ai-actions.js';

function snapshot() {
  return { room: { status: 'playing' }, setup: { script: { roles: ['puzzlemaster', 'damsel', 'imp'] } }, roles: [], game: {
    id: 'game', lifecycle: 'running', phase: 'day', dayNumber: 1, dayStage: 'chat', busy: false,
    self: { seat: 1, role: 'puzzlemaster', alignment: 'good', dayAbilities: [{ role: 'puzzlemaster', epoch: 'initial', remaining: 1 }], usedDeclarationsToday: [] },
    players: [{ seat: 1, alive: true }, { seat: 2, alive: false }, { seat: 3, alive: true }],
    decisions: [], nominations: [], journal: [],
  } } as unknown as SnapshotDto;
}
it('offers a private Puzzlemaster guess from delivered ability metadata including dead seats', () => {
  const current = snapshot();
  const plan = planPlayerActions(current, false, 0).find(plan => plan.ability === 'puzzlemaster');
  expect(plan?.task).toMatchObject({ kind: 'ability', options: expect.arrayContaining([expect.objectContaining({ targetSeats: [2] })]) });
  expect(actionCommand(plan!, { kind: 'ability', optionId: '2' }, 'puzzle-1')).toEqual({ type: 'privateVisit', intentId: 'puzzle-1', request: { type: 'puzzlemaster', question: '2' } });
  current.game!.self!.dayAbilities = [];
  expect(planPlayerActions(current, false, 0).some(plan => plan.ability === 'puzzlemaster')).toBe(false);
});
it('offers Damsel bluff declarations from the public script without learning actual Minions or the Damsel', () => {
  const current = snapshot();
  const plan = planPlayerActions(current, false, 0).find(plan => plan.ability === 'damsel');
  expect(plan?.task).toMatchObject({ kind: 'ability', options: expect.arrayContaining([expect.objectContaining({ targetSeats: [3] })]) });
  expect(actionCommand(plan!, { kind: 'ability', optionId: '3' }, 'damsel-1')).toEqual({ type: 'publicClaim', intentId: 'damsel-1', claim: { type: 'roleGuess', ability: 'damsel', guesses: [{ target: 3, role: 'damsel' }] } });
  current.game!.self!.usedDeclarationsToday = ['damselGuess'];
  expect(planPlayerActions(current, false, 0).some(plan => plan.ability === 'damsel')).toBe(false);
});
