// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ScriptEditor } from '../../src/features/scripts/ScriptEditor';
import { SetupIssues } from '../../src/features/game/preparation/SetupFeedback';
import { hostSnapshot } from '../fixtures/snapshots';

afterEach(cleanup);

const occupied = ['Soldier', 'Mayor', 'Monk', 'Slayer', 'Virgin', 'Poisoner', 'Imp'];

it('工坊的最高人数随导入和选角自动增减，超出上限的人数不再列为选项', () => {
  const roles = [...occupied, 'Saint', 'Chef'].map(id => id.toLowerCase());
  render(<ScriptEditor script={null} draft={{ name: '小镇', roles }} defaultName="新剧本"
    onBack={vi.fn()} onRemoved={vi.fn()} onSaved={vi.fn()} />);
  const max = screen.getByRole('spinbutton', { name: /最多人数/ }) as HTMLInputElement;
  const hints = within(screen.getByRole('region', { name: '开局提示' }));
  expect(max.readOnly).toBe(true);
  expect(max.value).toBe('6');
  expect(hints.queryByText('7 人')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '共情者' }));
  expect(max.value).toBe('7');
  expect(hints.getByText('7 人')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '共情者' }));
  expect(max.value).toBe('6');
  expect(hints.queryByText(/伪装/)).toBeNull();
});

it('已配好角色的旧房间不再显示伪装提示', () => {
  const host = hostSnapshot({ phase: 'setup' });
  const secretSeats = host.secretSeats.map((seat, i) => ({ ...seat, presetRole: occupied[i]! }));
  const { container } = render(<SetupIssues snapshot={{ ...host, script: { ...host.script!, roles: occupied }, secretSeats }} />);
  expect(container.childElementCount).toBe(0);
});

it('分开显示有间隔的可配人数，按缺口返回角色库并保留正在试算的人数', () => {
  const roles = [...occupied, 'Chef', 'Empath', 'Ravenkeeper'].map(id => id.toLowerCase());
  render(<ScriptEditor script={null} draft={{ name: '小镇', roles }} defaultName="新剧本"
    onBack={vi.fn()} onRemoved={vi.fn()} onSaved={vi.fn()} />);
  const hints = within(screen.getByRole('region', { name: '开局提示' }));
  expect(hints.getByText(/5、7 人可配/)).toBeTruthy();
  fireEvent.click(hints.getByRole('button', { name: '补选外来者' }));
  expect(screen.queryByRole('button', { name: '士兵' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '圣徒' }));
  expect(hints.getByText(/5–8 人可配/)).toBeTruthy();
  fireEvent.click(hints.getByRole('button', { name: /试算更多人数/ }));
  fireEvent.click(hints.getByText('9 人'));
  expect(hints.getByRole('button', { name: '补选外来者' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '陌客' }));
  expect(hints.getByRole('button', { name: /9 人可配/ }).getAttribute('aria-pressed')).toBe('true');
  fireEvent.change(screen.getByRole('spinbutton', { name: /最少人数/ }), { target: { value: '16' } });
  expect(hints.queryByText(/人可配/)).toBeNull();
  expect(hints.queryByText(/均可开局/)).toBeNull();
});
