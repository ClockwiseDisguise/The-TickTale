// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { NightAction } from '../../src/features/game/model';
import { DecisionsPanel } from '../../src/features/game/panels/DecisionsPanel';
import { AbilityRolePicker } from '../../src/features/game/amnesiac/AbilityRolePicker';
import { LiveProvider } from '../../src/features/single-player/live-storytelling/context';
import { SimulationSession } from '../../src/features/single-player/session';
import { roleById, ROLES } from '../../src/shared/roles/catalog';
import { mockDialogMethods } from '../fixtures/dialog';
import { hostSnapshot, networkSnapshot, playerSnapshot, room, setup, targetAction } from '../fixtures/snapshots';

beforeEach(mockDialogMethods);
afterEach(cleanup);

const script = { ...setup.script, roles: ['Imp', 'Amnesiac', 'Butler', 'Monk'] };
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const open = () => fireEvent.click(button('选择隐藏能力'));

it.each(['setup', 'night'] as const)('说书人在 %s 从剧本外选择隐藏能力，现场说书也仅在行动卡确认后提交', phase => {
  const base = targetAction('Amnesiac');
  const action: NightAction = {
    ...base, targetCount: 0, roleCount: 1, eligiblePlayers: [], eligibleRoles: ['Monk', 'Butler', 'Imp', 'Poisoner', 'Nodashii'],
    decision: { ...base.decision!, kind: 'storyteller', type: 'chooseRole', roleId: 'amnesiac',
      prompt: '失忆者：请选择一项隐藏能力。', min: 1, max: 1, candidates: [], roles: ['monk', 'butler', 'imp', 'poisoner', 'no-dashii'] },
  };
  const snapshot = hostSnapshot({ phase, script, queue: [action] });
  const send = vi.fn(() => true);
  const begin = vi.fn();
  const panel = <DecisionsPanel room={room} snapshot={snapshot} send={send} begin={begin} now={0} confirm={vi.fn()} />;
  const state = { id: 'live', mode: 'live-storytelling' as const, hostId: 'host', actors: [], clockNow: 0, tasks: [], snapshot: networkSnapshot() };
  const session = new SimulationSession(state, vi.fn(async () => ({ state })));
  render(phase === 'night' ? <LiveProvider session={session} state={state}>{panel}</LiveProvider> : panel);
  expect(button('确认行动').disabled).toBe(true);
  open();
  const dialog = screen.getByRole('dialog', { name: '选择隐藏能力' });
  const names = (name: string) => within(within(dialog).getByRole('region', { name })).getAllByRole('button').map(item => item.textContent);
  expect(names('本局剧本')).toEqual(['小恶魔', '管家', '僧侣']);
  expect(names('剧本外角色')).toEqual(['投毒者', '诺·达鲺']);
  fireEvent.click(button('恶魔'));
  expect(screen.queryByText('投毒者')).toBeNull();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '邻近的两名镇民' } });
  expect(screen.queryByRole('region', { name: '本局剧本' })).toBeNull();
  fireEvent.click(button('诺·达鲺'));
  expect(dialog.textContent).toContain(roleById('Nodashii')!.text);
  fireEvent.click(button('确认选择'));
  expect(screen.queryByRole('dialog')).toBeNull();
  open();
  fireEvent.click(button('投毒者'));
  fireEvent.click(button('关闭弹窗'));
  expect(begin).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(button('确认行动'));
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'submitAction', actionId: action.id, roleIds: ['Nodashii'] });
});

it('失忆者猜测使用公开目录，排除自身，不受实际发牌或房间已启用角色限制', () => {
  const snapshot = playerSnapshot({ phase: 'day', script });
  const change = vi.fn();
  render(<AbilityRolePicker snapshot={snapshot} label="选择猜测的能力" onChange={change} />);
  fireEvent.click(button('选择猜测的能力'));
  const dialog = screen.getByRole('dialog');
  const choices = [...dialog.querySelectorAll('section button')].map(element => element.textContent);
  expect(choices.slice(0, 3)).toEqual(['小恶魔', '管家', '僧侣']);
  expect(choices.sort()).toEqual(ROLES.filter(role => role.id !== 'Amnesiac').map(role => role.name).sort());
  expect(dialog.querySelector('[aria-pressed=true][aria-description]')).toBeNull();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Scarlet Woman' } });
  fireEvent.click(button('红唇女郎'));
  fireEvent.click(button('确认选择'));
  expect(change).toHaveBeenCalledExactlyOnceWith({ id: 'Scarletwoman', name: '红唇女郎' });
});

it('候选范围更新后不能确认已失效的能力', () => {
  const change = vi.fn();
  const picker = (eligible: string[]) => <AbilityRolePicker snapshot={hostSnapshot()} label="选择隐藏能力"
    eligible={eligible} onChange={change} />;
  const view = render(picker(['imp', 'no-dashii']));
  open();
  fireEvent.click(button('小恶魔'));
  view.rerender(picker(['no-dashii']));
  expect(button('确认选择').disabled).toBe(true);
  fireEvent.click(button('诺·达鲺'));
  fireEvent.click(button('确认选择'));
  expect(change).toHaveBeenCalledExactlyOnceWith({ id: 'no-dashii', name: '诺·达鲺' });
});
