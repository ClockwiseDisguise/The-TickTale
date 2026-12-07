// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { SettingsPanel } from '../../src/features/game/preparation/SettingsPanel';
import { PublicSetupPanel } from '../../src/features/game/preparation/PublicSetupPanel';
import { hostSnapshot, playerSnapshot, room } from '../fixtures/snapshots';

afterEach(cleanup);

const delaySection = () => within(screen.getByRole('region', { name: '裁决结果随机延迟' }));
const save = () => delaySection().getByRole<HTMLButtonElement>('button', { name: '保存' });

it('saves the delay range atomically and requires saving it before distribution', () => {
  const send = vi.fn(() => true);
  const snapshot = hostSnapshot({ phase: 'setup', deliveryDelay: { minSeconds: 0, maxSeconds: 0 } });
  const props = { room, send, begin() {}, now: 0, confirm() {}, distribute() {} };
  const view = render(<SettingsPanel {...props} snapshot={snapshot} />);
  const minimum = screen.getByRole('spinbutton', { name: '最短延迟（秒）' });
  const maximum = screen.getByRole('spinbutton', { name: '最长延迟（秒）' });
  fireEvent.change(minimum, { target: { value: '10' } });
  fireEvent.change(maximum, { target: { value: '30' } });
  fireEvent.blur(minimum);
  expect(send).not.toHaveBeenCalled();
  expect((screen.getByRole('button', { name: /核对并分发角色/ }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(save());
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'deliveryDelay', minSeconds: 10, maxSeconds: 30 });
  view.rerender(<SettingsPanel {...props} snapshot={{ ...snapshot, deliveryDelay: { minSeconds: 10, maxSeconds: 30 } }} />);
  expect(save().disabled).toBe(true);
});

it('uses the same range editor for AI hosting and rejects a reversed range', () => {
  const send = vi.fn(() => true);
  render(<PublicSetupPanel send={send} snapshot={playerSnapshot({ phase: 'setup', isRoomHost: true, canStartGame: true,
    deliveryDelay: { minSeconds: 0, maxSeconds: 0 } })} />);
  fireEvent.change(screen.getByRole('spinbutton', { name: '最短延迟（秒）' }), { target: { value: '30' } });
  fireEvent.change(screen.getByRole('spinbutton', { name: '最长延迟（秒）' }), { target: { value: '10' } });
  fireEvent.click(save());
  expect(send).not.toHaveBeenCalled();
  expect(screen.getByRole('alert').textContent).toContain('最短延迟不能大于最长延迟');
  expect((screen.getByRole('button', { name: '开始对局' }) as HTMLButtonElement).disabled).toBe(true);
});
