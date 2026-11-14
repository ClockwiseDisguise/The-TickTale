// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ActionCard } from '../../src/features/game/night/ActionCard';
import type { BeginSelection } from '../../src/features/game/selection/types';
import { playerSnapshot, targetAction } from '../fixtures/snapshots';

afterEach(cleanup);

it.each(['Fortuneteller', 'Imp'])('%s selects and replaces individual slots without duplicating another target', role => {
  let request: Parameters<BeginSelection>[0] | undefined;
  const send = vi.fn(() => true);
  render(<ActionCard action={targetAction(role)} snapshot={playerSnapshot()} host={false} begin={value => { request = value; }} send={send} now={0} />);
  const first = screen.getByRole('button', { name: '选择第 1 名玩家' });
  const second = screen.getByRole('button', { name: '选择第 2 名玩家' });
  const confirm = screen.getByRole('button', { name: '确认选择' }) as HTMLButtonElement;

  fireEvent.click(second);
  expect(request).toMatchObject({ kind: 'players', count: 1, eligible: ['s1', 's2', 's3'] });
  act(() => request!.complete(['s2']));
  expect(second.textContent).toContain('2号 · 玩家2');
  expect(first.querySelector('.game-seat--empty')).toBeTruthy();
  expect(confirm.disabled).toBe(true);

  fireEvent.click(first);
  expect(request?.eligible).toEqual(['s1', 's3']);
  act(() => request!.complete(['s2']));
  expect(first.querySelector('.game-seat--empty')).toBeTruthy();
  act(() => request!.complete(['s3']));
  expect(first.textContent).toContain('3号 · 玩家3');
  expect(second.textContent).toContain('2号 · 玩家2');
  expect(confirm.disabled).toBe(false);

  fireEvent.click(second);
  expect(request?.eligible).toEqual(['s1', 's2']);
  act(() => request!.complete(['s1']));
  expect(first.textContent).toContain('3号 · 玩家3');
  expect(second.textContent).toContain('1号 · 玩家1');
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(confirm);
  expect(send).toHaveBeenCalledWith({ type: 'submitAction', actionId: 'target-1', ids: ['s3', 's1'], ...(role === 'Fortuneteller' ? { roleIds: [] } : {}) });
});

it.each(['Fortuneteller', 'Imp'])('%s clears a revoked target without moving the other slot', role => {
  let request: Parameters<BeginSelection>[0] | undefined;
  const send = vi.fn(() => true);
  const action = { ...targetAction(role), targets: ['s1', 's2'] };
  const props = { action, snapshot: playerSnapshot(), host: false, begin: (value: Parameters<BeginSelection>[0]) => { request = value; }, send, now: 0 };
  const view = render(<ActionCard {...props} />);
  view.rerender(<ActionCard {...props} action={{ ...action, eligiblePlayers: ['s2', 's3'] }} />);
  const first = screen.getByRole('button', { name: '选择第 1 名玩家' });
  const second = screen.getByRole('button', { name: '选择第 2 名玩家' });
  expect(first.querySelector('.game-seat--empty')).toBeTruthy();
  expect(second.textContent).toContain('2号 · 玩家2');
  expect((screen.getByRole('button', { name: '确认选择' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(first);
  expect(request?.eligible).toEqual(['s3']);
  act(() => request!.complete(['s3']));
  expect(second.textContent).toContain('2号 · 玩家2');
});

it('merges a delayed slot choice with the latest sibling and rejects a sibling duplicate', () => {
  let request: Parameters<BeginSelection>[0] | undefined;
  render(<ActionCard action={targetAction()} snapshot={playerSnapshot()} host={false} begin={value => { request = value; }} send={() => true} now={0} />);
  const first = screen.getByRole('button', { name: '选择第 1 名玩家' });
  const second = screen.getByRole('button', { name: '选择第 2 名玩家' });
  fireEvent.click(first);
  const earlier = request!;
  fireEvent.click(second);
  act(() => request!.complete(['s2']));
  act(() => earlier.complete(['s2']));
  expect(first.querySelector('.game-seat--empty')).toBeTruthy();
  act(() => earlier.complete(['s3']));
  expect(first.textContent).toContain('3号 · 玩家3');
  expect(second.textContent).toContain('2号 · 玩家2');
});

it('submits a variable-size target list without leaking empty slots', () => {
  let request: Parameters<BeginSelection>[0] | undefined;
  const send = vi.fn(() => true);
  const action = { ...targetAction('Imp'), targetCount: 3, decision: { ...targetAction().decision!, min: 2, max: 3 } };
  render(<ActionCard action={action} snapshot={playerSnapshot()} host={false} begin={value => { request = value; }} send={send} now={0} />);
  fireEvent.click(screen.getByRole('button', { name: '选择第 3 名玩家' }));
  act(() => request!.complete(['s3']));
  expect((screen.getByRole('button', { name: '确认选择' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '选择第 2 名玩家' }));
  expect(request?.eligible).toEqual(['s1', 's2']);
  act(() => request!.complete(['s2']));
  fireEvent.click(screen.getByRole('button', { name: '确认选择' }));
  expect(send).toHaveBeenCalledWith({ type: 'submitAction', actionId: action.id, ids: ['s2', 's3'] });
});

it('drops targets from removed slots when the decision maximum shrinks', () => {
  let request: Parameters<BeginSelection>[0] | undefined;
  const send = vi.fn(() => true);
  const action = { ...targetAction('Imp'), targetCount: 3, targets: ['s1', 's2', 's3'], decision: { ...targetAction().decision!, min: 2, max: 3 } };
  const props = { action, snapshot: playerSnapshot(), host: false, begin: (value: Parameters<BeginSelection>[0]) => { request = value; }, send, now: 0 };
  const view = render(<ActionCard {...props} />);
  view.rerender(<ActionCard {...props} action={{ ...action, targetCount: 2, decision: { ...action.decision, max: 2 } }} />);
  fireEvent.click(screen.getByRole('button', { name: '选择第 1 名玩家' }));
  expect(request?.eligible).toEqual(['s1', 's3']);
  fireEvent.click(screen.getByRole('button', { name: '确认选择' }));
  expect(send).toHaveBeenCalledWith({ type: 'submitAction', actionId: action.id, ids: ['s1', 's2'] });
});

it('clears only the chosen slot and frees that player for another slot', () => {
  let request: Parameters<BeginSelection>[0] | undefined;
  const send = vi.fn(() => true);
  const action = { ...targetAction('Imp'), targetCount: 3, targets: ['s1', 's2', 's3'], decision: { ...targetAction().decision!, min: 2, max: 3 } };
  render(<ActionCard action={action} snapshot={playerSnapshot()} host={false} begin={value => { request = value; }} send={send} now={0} />);
  fireEvent.click(screen.getByRole('button', { name: '清除第 3 名玩家' }));
  expect(screen.getByRole('button', { name: '选择第 1 名玩家' }).textContent).toContain('1号 · 玩家1');
  expect(screen.getByRole('button', { name: '选择第 2 名玩家' }).textContent).toContain('2号 · 玩家2');
  expect(screen.getByRole('button', { name: '选择第 3 名玩家' }).querySelector('.game-seat--empty')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '选择第 1 名玩家' }));
  expect(request?.eligible).toEqual(['s1', 's3']);
  fireEvent.click(screen.getByRole('button', { name: '确认选择' }));
  expect(send).toHaveBeenCalledWith({ type: 'submitAction', actionId: action.id, ids: ['s1', 's2'] });
});
