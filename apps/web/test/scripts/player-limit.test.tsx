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
