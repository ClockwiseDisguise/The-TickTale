// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { DeclarationPanel } from '../../src/features/game/day/DeclarationPanel';
import type { BeginSelection } from '../../src/features/game/selection/types';
import type { Command } from '../../src/features/game/model';
import { playerSnapshot, room } from '../fixtures/snapshots';

afterEach(() => { cleanup(); sessionStorage.clear(); });
function snapshot() {
  const value = playerSnapshot({ phase: 'day', dayStage: 'chat' });
  value.roles = [...value.roles, { id: 'gossip', name: '造谣者', icon: 'Gossip', team: 'townsfolk', enabled: true }];
  value.script = { ...value.script!, roles: [...value.script!.roles, 'Gossip'] };
  return value;
}

it('剧本中的造谣者声明可被任意存活玩家表演，文字提交沿用同一重试标识', () => {
  const value = snapshot();
  const send = vi.fn((_command: Command) => true);
  let selection: Parameters<BeginSelection>[0] | undefined;
  const props = { snapshot: value, room, send, begin: (request: Parameters<BeginSelection>[0]) => { selection = request; }, now: 0 };
  const view = render(<DeclarationPanel {...props} />);
  fireEvent.click(screen.getByRole('button', { name: '公开声明角色' }));
  expect(selection?.eligible).toContain('Gossip');
  act(() => selection!.complete(['Gossip']));
  expect((screen.getByRole('button', { name: '确认公开造谣' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByRole('textbox', { name: '造谣者声明' }), { target: { value: '  2号是邪恶阵营  ' } });
  fireEvent.click(screen.getByRole('button', { name: '确认公开造谣' }));
  expect(send).toHaveBeenCalledWith({ type: 'publicClaim', text: '2号是邪恶阵营', intentId: expect.any(String) });
  const submitted = send.mock.calls[0]![0];
  view.unmount();
  render(<DeclarationPanel {...props} />);
  fireEvent.click(screen.getByRole('button', { name: '重试同一声明' }));
  expect(send.mock.calls.at(-1)![0]).toEqual(submitted);
});

it.each(['dead', 'used', 'outside'] as const)('%s 时不开放造谣者声明', scope => {
  const value = snapshot();
  if (scope === 'dead') value.seats[0]!.alive = false;
  if (scope === 'used') value.usedDeclarationsToday = ['gossip'];
  if (scope === 'outside') value.script = { ...value.script!, roles: value.script!.roles.filter(role => role !== 'Gossip') };
  let selection: Parameters<BeginSelection>[0] | undefined;
  render(<DeclarationPanel snapshot={value} room={room} send={() => true} begin={request => { selection = request; }} now={0} />);
  fireEvent.click(screen.getByRole('button', { name: '公开声明角色' }));
  expect(selection?.eligible).not.toContain('Gossip');
});
