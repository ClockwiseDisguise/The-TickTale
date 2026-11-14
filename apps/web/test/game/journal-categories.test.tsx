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
  expect(screen.getByText(/2号.*死亡/, { selector: 'p' })).toBeTruthy();
});
it('retains empty categories for players and separates category, event, phase and audience metadata', () => {
  render(<LogsPanel snapshot={playerSnapshot({ journal: [journalEntry(1, { type: 'information.received', recipientSeat: 1, channel: 'ability', displayRole: 'chef', actualMessage: { type: 'evilNeighborPairs', count: 0 } })] })} />);
  expect(screen.getByRole('button', { name: '说书裁定' })).toBeTruthy();
  expect(screen.getByText('信息送达')).toBeTruthy();
  expect(screen.getByText(/仅1号/)).toBeTruthy();
  expect(screen.getByText(/第 1 夜/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '说书裁定' }));
  expect(screen.getByText('暂无记录')).toBeTruthy();
});
