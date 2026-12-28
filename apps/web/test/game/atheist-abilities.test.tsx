// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { NightAction } from '../../src/features/game/model';
import { DecisionsPanel } from '../../src/features/game/panels/DecisionsPanel';
import { mockDialogMethods } from '../fixtures/dialog';
import { hostSnapshot, room, setup, targetAction } from '../fixtures/snapshots';

beforeEach(mockDialogMethods);
afterEach(cleanup);

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
function show(selected: string[]) {
  const base = targetAction('Atheist');
  const action: NightAction = {
    ...base, stage: 'decision', targetCount: 0, roleCount: 0, eligiblePlayers: [], eligibleRoles: [],
    decision: { ...base.decision!, kind: 'storyteller', type: 'abilitySet', roleId: 'atheist',
      prompt: '选择能力', candidates: [], roles: [], min: 0, max: 1,
      abilitySet: { type: 'abilitySet', selected, allowedRoleIds: ['poisoner', 'imp', 'witch', 'assassin'] } },
  };
  const snapshot = hostSnapshot({ phase: 'night', script: { ...setup.script, roles: ['Atheist', 'Imp', 'Poisoner'] }, queue: [action] });
  const send = vi.fn(() => true);
  render(<DecisionsPanel room={room} snapshot={snapshot} send={send} begin={vi.fn()} now={0} confirm={vi.fn()} />);
  return (answer: string[]) => expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'answer', actionId: action.id, answer });
}

it('说书人可跨剧本多选能力，标出限制，最终一次确认', () => {
  const submitted = show([]);
  click('选择能力');
  const dialog = screen.getByRole('dialog');
  const library = within(dialog);
  expect(within(library.getByRole('region', { name: '本局剧本' })).getAllByRole('button').map(el => el.textContent))
    .toEqual(['小恶魔', '投毒者']);
  expect(library.queryByText('无神论者')).toBeNull();
  expect(library.queryByText('镇民')).toBeNull();
  click('小恶魔');
  click('刺客');
  expect(dialog.textContent).toContain('不会恢复次数');
  click('完成选择（2）');
  click('确认调整');
  submitted(['imp', 'assassin']);
});

it('调整后取消弹窗、保持不变时沿用整组能力', () => {
  const submitted = show(['witch', 'imp']);
  click('调整能力');
  click('女巫');
  click('关闭弹窗');
  click('保持不变');
  submitted(['witch', 'imp']);
});

it('可以主动清空所有能力', () => {
  const submitted = show(['witch', 'poisoner']);
  click('清空');
  click('确认调整');
  submitted([]);
});
