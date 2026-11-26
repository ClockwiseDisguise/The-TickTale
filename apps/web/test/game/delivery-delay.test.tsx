// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { SettingsPanel } from '../../src/features/game/preparation/SettingsPanel';
import { PublicSetupPanel } from '../../src/features/game/preparation/PublicSetupPanel';
import { SCRIPTS } from '../../src/shared/roles/catalog';
import { hostSnapshot, playerSnapshot, room } from '../fixtures/snapshots';

afterEach(cleanup);

it('saves the delay range atomically and requires saving it before distribution', () => {
  const send = vi.fn(() => true);
  const snapshot = hostSnapshot({ phase: 'setup', deliveryDelay: { minSeconds: 0, maxSeconds: 0 } });
  const props = { room, send, begin() {}, now: 0, confirm() {}, distribute() {} };
  const view = render(<SettingsPanel {...props} snapshot={snapshot} />);
  const summary = screen.getByText('时间与播报延迟').closest('summary')!;
  expect(summary.textContent).toContain('夜45s · 聊300s · 投3s');
  expect(summary.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(summary);
  const minimum = screen.getByRole('spinbutton', { name: '最短延迟（秒）' });
  const maximum = screen.getByRole('spinbutton', { name: '最长延迟（秒）' });
  fireEvent.change(minimum, { target: { value: '10' } });
  fireEvent.change(maximum, { target: { value: '30' } });
  fireEvent.blur(minimum);
  fireEvent.click(summary);
  expect(summary.getAttribute('aria-expanded')).toBe('true');
  expect(send).not.toHaveBeenCalled();
  expect((screen.getByRole('button', { name: /核对并分发角色/ }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '保存随机延迟' }));
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'deliveryDelay', minSeconds: 10, maxSeconds: 30 });
  view.rerender(<SettingsPanel {...props} snapshot={{ ...snapshot, deliveryDelay: { minSeconds: 10, maxSeconds: 30 } }} />);
  expect((screen.getByRole('button', { name: '保存随机延迟' }) as HTMLButtonElement).disabled).toBe(true);
});

it('uses the same range editor for AI hosting and rejects a reversed range', () => {
  const send = vi.fn(() => true);
  render(<PublicSetupPanel send={send} snapshot={playerSnapshot({ phase: 'setup', isRoomHost: true, canStartGame: true,
    deliveryDelay: { minSeconds: 0, maxSeconds: 0 } })} />);
  fireEvent.click(screen.getByText('时间与播报延迟'));
  fireEvent.change(screen.getByRole('spinbutton', { name: '最短延迟（秒）' }), { target: { value: '30' } });
  fireEvent.change(screen.getByRole('spinbutton', { name: '最长延迟（秒）' }), { target: { value: '10' } });
  fireEvent.click(screen.getByRole('button', { name: '保存随机延迟' }));
  expect(send).not.toHaveBeenCalled();
  expect(screen.getByRole('alert').textContent).toContain('最短延迟不能大于最长延迟');
  expect((screen.getByRole('button', { name: '开始对局' }) as HTMLButtonElement).disabled).toBe(true);
});

it('uses accessible script cards and commits seat steps only after confirmation', () => {
  const send = vi.fn(() => true);
  const snapshot = playerSnapshot({ phase: 'setup', isRoomHost: true,
    network: { ...playerSnapshot().network, enabledRoleIds: SCRIPTS.flatMap(script => script.roles) } });
  render(<PublicSetupPanel send={send} snapshot={snapshot} />);
  const scripts = within(screen.getByRole('group', { name: '公开剧本' }));
  const nextScript = SCRIPTS.find(script => script.id !== snapshot.scriptId)!;
  expect(scripts.getAllByRole('button')).toHaveLength(SCRIPTS.length);
  fireEvent.click(scripts.getByRole('button', { name: nextScript.name }));
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'script', id: nextScript.id });
  send.mockClear();
  fireEvent.click(screen.getByRole('button', { name: '增加座位人数' }));
  expect((screen.getByRole('spinbutton', { name: '玩家人数' }) as HTMLInputElement).value).toBe('8');
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '设置人数' }));
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'setSeatCount', value: 8 });
});
