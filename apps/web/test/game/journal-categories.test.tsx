// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { LogsPanel } from '../../src/features/game/journal/LogsPanel';
import { hostSnapshot, playerSnapshot } from '../fixtures/snapshots';
import { journalEntry } from '../fixtures/journal';

afterEach(cleanup);
it('keeps all five category filters fixed for every viewer and role action', () => {
  const journal = [journalEntry(1, { type: 'action.started', role: 'pukka', abilityKey: 'settlePoison', mode: 'actual' }), journalEntry(2, { type: 'life.changed', seat: 2, alive: false })];
  render(<LogsPanel snapshot={hostSnapshot({ journal })} />);
  expect(screen.getAllByRole('button').map(button => button.textContent)).toEqual(['全部', '对局进程', '公开行动', '角色行动', '状态变化', '说书裁定']);
  fireEvent.click(screen.getByRole('button', { name: '状态变化' }));
  expect(screen.queryByText(/结算旧中毒/)).toBeNull();
  expect(screen.getByText('2号死亡。', { selector: '.journal-summary' })).toBeTruthy();
});
it('retains empty categories, shows one phase heading and exposes metadata in full records', () => {
  render(<LogsPanel snapshot={playerSnapshot({ journal: [journalEntry(1, { type: 'information.received', recipientSeat: 1, channel: 'ability', displayRole: 'chef', actualMessage: { type: 'evilNeighborPairs', count: 0 } })] })} />);
  expect(screen.getByRole('button', { name: '说书裁定' })).toBeTruthy();
  expect(screen.getByText('你得知，场上没有相邻的邪恶玩家。', { selector: '.journal-summary' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: '第 1 夜' })).toBeTruthy();
  fireEvent.click(screen.getByRole('checkbox', { name: '完整记录' }));
  expect(screen.getByText('信息送达')).toBeTruthy();
  expect(screen.getByText(/仅1号/)).toBeTruthy();
  expect(screen.getByText(/第 1 夜/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '说书裁定' }));
  expect(screen.getByText('此分类暂无记录')).toBeTruthy();
});

it('filters a correlated action by every category and restores raw facts through the full-record switch', () => {
  const action = { actionId: 'poison', actorSeat: 5 };
  const journal = [
    journalEntry(1, { type: 'action.started', role: 'poisoner', abilityKey: 'poison', mode: 'actual' }, action),
    journalEntry(2, { type: 'ruling.made', role: 'poisoner', abilityKey: 'poison', rule: 'freeform', answer: true }, action),
    journalEntry(3, { type: 'effect.changed', effectId: 'poison-effect', sourceSeat: 5, role: 'poisoner', targetSeat: 2, kind: 'poisoned', state: 'active' }, action),
  ];
  render(<LogsPanel snapshot={hostSnapshot({ journal })} />);
  expect(document.querySelectorAll('.journal-row')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: '说书裁定' }));
  expect(screen.getByText('5号投毒者对2号的毒生效了。', { selector: '.journal-summary' })).toBeTruthy();
  fireEvent.click(screen.getByRole('checkbox', { name: '完整记录' }));
  expect(document.querySelectorAll('.journal-row')).toHaveLength(1);
  expect(screen.getByText('说书裁定', { selector: 'b' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '全部' }));
  expect(document.querySelectorAll('.journal-row')).toHaveLength(3);
});
