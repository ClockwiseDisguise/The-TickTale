// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ActionCard } from '../../src/features/game/night/ActionCard';
import { hostSnapshot, pairAction, targetAction } from '../fixtures/snapshots';
import type { DecisionDto } from '@ticktale/protocol';
import type { BeginSelection } from '../../src/features/game/selection/types';

afterEach(cleanup);

function action(patch: Partial<DecisionDto>) {
  const base = targetAction('Grandmother');
  return { ...base, decision: { ...base.decision!, kind: 'storyteller' as const, ownerSeat: undefined, ...patch } };
}
const props = { snapshot: hostSnapshot(), host: true, begin: vi.fn(), now: 0 };

it('keeps a player-owned Fortune Teller choice read-only until the storyteller is explicitly authorized', () => {
  const send = vi.fn(() => true); let request!: Parameters<BeginSelection>[0];
  const action = targetAction('Fortuneteller', false);
  const begin: BeginSelection = value => { request = value; };
  const view = render(<ActionCard {...props} begin={begin} action={action} send={send} />);
  expect(screen.queryByRole('button', { name: '确认选择' })).toBeNull();
  expect(screen.getByText(/等待.*选择占卜目标/)).toBeTruthy();
  view.rerender(<ActionCard {...props} begin={begin} action={{ ...action, canAnswer: true, decision: { ...action.decision!, canAnswer: true } }} send={send} />);
  fireEvent.click(screen.getByRole('button', { name: '选择 2 名玩家' }));
  act(() => request.complete(['s1', 's2']));
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '确认选择' }));
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'submitAction', actionId: action.id, ids: ['s1', 's2'], roleIds: [] });
});

it('identifies the storyteller and recipient for a grandmother assignment', () => {
  render(<ActionCard {...props} action={action({ type: 'choosePlayer', min: 1, max: 1 })} send={() => true} />);
  expect(screen.getByTitle('1号 玩家1').textContent).toContain('1号 玩家1');
  expect(screen.getByRole('button', { name: '确认行动' })).toBeTruthy();
});

it.each([
  { type: 'choosePlayer' as const, min: 1, max: 1 },
  { type: 'chooseRole' as const },
  { type: 'information' as const, information: { type: 'information' as const, shape: 'none' as const, editable: false, targets: [], value: { type: 'evilNeighborCount', count: 1 } } },
  { type: 'artistInformation' as const, artistInformation: { type: 'artistInformation' as const, question: '2号是恶魔吗？', answers: ['yes', 'no'] as ('yes' | 'no')[] } },
])('shows storyteller waiting instead of player waiting or an editor for $type', patch => {
  const item = action({ ...patch, canAnswer: false });
  render(<ActionCard {...props} action={{ ...item, canAnswer: false }} send={() => true} />);
  expect(within(document.querySelector('.action-shell__waiting') as HTMLElement).getByRole('status').textContent).toMatch(/等待.*完成选择/);
  expect(screen.getAllByRole('button')).toEqual([screen.getByRole('button', { name: '技能说明' })]);
});

it('does not mistake an in-flight storyteller submission for waiting on a player', () => {
  render(<ActionCard {...props} action={{ ...action({ type: 'choosePlayer' }), canAnswer: false }} send={() => true} />);
  expect(screen.getByRole('status').textContent).toMatch(/正在提交/);
  expect(screen.queryByText(/等待.*玩家.*选择/)).toBeNull();
});

it('guards recognition submission against repeated clicks until processing completes', () => {
  const send = vi.fn(() => true);
  render(<ActionCard {...props} action={action({ type: 'recognition', reference: { demon: { seat: 7 }, minions: [{ seat: 6 }] } })} send={send} />);
  const button = screen.getByRole('button', { name: '确认发送' });
  fireEvent.click(button);
  fireEvent.click(button);
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'answer', actionId: 'target-1', answer: true });
  expect(screen.getByRole('status').textContent).toMatch(/正在发送/);
});

it('hides a pair information editor when its decision permission is revoked', () => {
  const item = pairAction();
  render(<ActionCard {...props} action={{ ...item, canAnswer: false, decision: { ...item.decision!, canAnswer: false } }} send={() => true} />);
  expect(within(document.querySelector('.action-shell__waiting') as HTMLElement).getByRole('status').textContent).toMatch(/等待.*完成选择/);
  expect(screen.getAllByRole('button')).toEqual([screen.getByRole('button', { name: '技能说明' })]);
});
