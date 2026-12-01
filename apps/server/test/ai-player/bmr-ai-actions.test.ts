import { expect, it } from 'vitest';
import { createOfficialRegistry } from '@ticktale/characters';
import type { SnapshotDto } from '@ticktale/protocol';
import { actionCommand, defaultAnswer, planPlayerActions } from '../../src/application/ai-player/runtime/room-ai-actions.js';

function snapshot(): SnapshotDto {
  return {
    room: { status: 'playing' }, setup: { script: { roles: createOfficialRegistry().all().map(role => role.id) } },
    game: { id: 'gossip-game', lifecycle: 'running', busy: false, phase: 'day', dayNumber: 1, dayStage: 'chat',
      self: { seat: 1, role: 'gossip', alignment: 'good', usedDeclarationsToday: [] },
      players: [{ seat: 1, alive: true }, { seat: 2, alive: true }, { seat: 3, alive: false }],
      journalHead: 0, journalEpoch: 'public', actions: [], decisions: [], voting: null, nominations: [],
      pendingExecution: null, executionResolved: false, verdict: null },
  } as unknown as SnapshotDto;
}

it('offers a living perceived Gossip a stable daytime ability task using only public seat propositions', () => {
  const current = snapshot();
  const plan = planPlayerActions(current, false, 1000).find(plan => plan.ability === 'gossip');
  expect(plan).toBeDefined();
  expect(plan!.task).toMatchObject({ kind: 'ability', allowSkip: true });
  if (plan!.task.kind !== 'ability') throw Error('expected ability');
  expect(plan!.task.options).toContainEqual({ id: 'seat-2-evil', description: '2号是邪恶阵营。', targetSeats: [2] });
  expect(plan!.task.options).toContainEqual({ id: 'seat-2-good', description: '2号是善良阵营。', targetSeats: [2] });
  // 公开座位不含身份；提供同一座位的两个命题，不由真实阵营决定哪个选项出现。
  expect(plan!.task.options.some(option => option.description.includes('undefined'))).toBe(false);
  current.game!.dayStage = 'nominations';
  const later = planPlayerActions(current, false, 1000).find(plan => plan.ability === 'gossip');
  expect(later?.key).toBe(plan!.key);
  expect(later?.task).toEqual(plan!.task);
});

it('turns only a listed Gossip option into a formal custom claim with its complete statement text', () => {
  const plan = planPlayerActions(snapshot(), false, 1000).find(plan => plan.ability === 'gossip');
  expect(plan).toBeDefined();
  expect(actionCommand(plan!, { kind: 'ability', optionId: 'seat-2-evil' }, 'gossip-operation')).toEqual({
    type: 'publicClaim', claim: { type: 'custom', tag: 'gossip', text: '2号是邪恶阵营。' }, intentId: 'gossip-operation',
  });
  for (const optionId of ['999', '2号是邪恶阵营。', 'seat-100-evil']) {
    expect(() => actionCommand(plan!, { kind: 'ability', optionId }, 'invalid')).toThrow();
  }
});

it('allows skipping Gossip without manufacturing a command or a default statement', () => {
  const plan = planPlayerActions(snapshot(), false, 1000).find(plan => plan.ability === 'gossip');
  expect(plan).toBeDefined();
  expect(plan!.task).toMatchObject({ allowSkip: true });
  expect(defaultAnswer(plan!.task)).toBeUndefined();
  expect(() => actionCommand(plan!, { kind: 'skip' }, 'skip')).toThrow();
});

it('does not plan again after the room marks a formal Gossip declaration used that day', () => {
  const current = snapshot();
  current.game!.self!.usedDeclarationsToday = ['gossip'];
  expect(planPlayerActions(current, false, 1000).some(plan => plan.ability === 'gossip')).toBe(false);
  current.game!.dayNumber = 2;
  current.game!.self!.usedDeclarationsToday = [];
  expect(planPlayerActions(current, false, 1000).find(plan => plan.ability === 'gossip')?.key).toBe('gossip-2');
});

it('other custom declarations do not consume the canonical Gossip declaration opportunity', () => {
  const current = snapshot();
  current.game!.self!.usedDeclarationsToday = ['custom'];
  expect(planPlayerActions(current, false, 1000).some(plan => plan.ability === 'gossip')).toBe(true);
});

it.each(['night', 'dead', 'other-role', 'execution', 'complete', 'busy'] as const)('offers no Gossip entry during %s', blocked => {
  const current = snapshot();
  if (blocked === 'night') current.game!.phase = 'night';
  else if (blocked === 'dead') current.game!.players[0]!.alive = false;
  else if (blocked === 'other-role') current.game!.self!.role = 'minstrel';
  else if (blocked === 'busy') current.game!.busy = true;
  else current.game!.dayStage = blocked;
  expect(planPlayerActions(current, false, 1000).some(plan => plan.ability === 'gossip')).toBe(false);
});
