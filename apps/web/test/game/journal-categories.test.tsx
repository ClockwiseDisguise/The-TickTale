// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { LogsPanel } from '../../src/features/game/journal/LogsPanel';
import { hostSnapshot, playerSnapshot } from '../fixtures/snapshots';
import { journalEntry, journalSummaryTexts } from '../fixtures/journal';

afterEach(cleanup);
it('keeps all five category filters fixed for every viewer and role action', () => {
  const journal = [journalEntry(1, { type: 'action.started', role: 'pukka', abilityKey: 'settlePoison', mode: 'actual' }), journalEntry(2, { type: 'life.changed', seat: 2, alive: false })];
  render(<LogsPanel snapshot={hostSnapshot({ journal })} />);
  expect(screen.getAllByRole('button').map(button => button.textContent)).toEqual(['全部', '对局进程', '公开行动', '角色行动', '状态变化', '说书裁定']);
  fireEvent.click(screen.getByRole('button', { name: '状态变化' }));
  expect(screen.queryByText(/结算旧中毒/)).toBeNull();
  expect(journalSummaryTexts()).toContain('2号 玩家2死亡。');
});
it('retains categories and phase headings without full-record or detail controls', () => {
  render(<LogsPanel snapshot={playerSnapshot({ journal: [journalEntry(1, { type: 'information.received', recipientSeat: 1, channel: 'ability', displayRole: 'chef', actualMessage: { type: 'evilNeighborPairs', count: 0 } })] })} />);
  expect(screen.getByRole('button', { name: '说书裁定' })).toBeTruthy();
  expect(journalSummaryTexts()).toContain('你得知，场上没有相邻的邪恶玩家。');
  expect(screen.getByRole('heading', { name: '第 1 夜' })).toBeTruthy();
  expect(screen.queryByRole('checkbox', { name: '完整记录' })).toBeNull();
  expect(screen.queryByText(/查看明细/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '说书裁定' }));
  expect(screen.getByText('此分类暂无记录')).toBeTruthy();
});

it('filters a correlated summary by every category without exposing raw facts', () => {
  const action = { actionId: 'poison', actorSeat: 5 };
  const journal = [
    journalEntry(1, { type: 'action.started', role: 'poisoner', abilityKey: 'poison', mode: 'actual' }, action),
    journalEntry(2, { type: 'ruling.made', role: 'poisoner', abilityKey: 'poison', rule: 'freeform', answer: true }, action),
    journalEntry(3, { type: 'effect.changed', effectId: 'poison-effect', sourceSeat: 5, role: 'poisoner', targetSeat: 2, kind: 'poisoned', state: 'active' }, action),
  ];
  render(<LogsPanel snapshot={hostSnapshot({ journal })} />);
  expect(document.querySelectorAll('.journal-row')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: '说书裁定' }));
  expect(journalSummaryTexts()).toContain('5号 玩家5（投毒者）对2号 玩家2的毒生效了。');
  fireEvent.click(screen.getByRole('button', { name: '全部' }));
  expect(document.querySelectorAll('.journal-row')).toHaveLength(1);
  expect(screen.queryByText(/poison-effect/)).toBeNull();
});
