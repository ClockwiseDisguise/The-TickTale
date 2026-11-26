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

it('collapses opening identities and unifies own action truth in LogsPanel after game reveal or full-truth spectating', () => {
  const action = { actionId: 'div-1', actorSeat: 1 };
  const journal = [
    journalEntry(1, { type: 'information.received', recipientSeat: 1, channel: 'setup', actualMessage: { type: 'identity', role: 'fortuneteller', alignment: 'good' } }),
    journalEntry(2, { type: 'information.received', recipientSeat: 2, channel: 'setup', actualMessage: { type: 'identity', role: 'imp', alignment: 'evil' } }),
    journalEntry(3, { type: 'action.started', role: 'fortuneteller', abilityKey: 'divination', mode: 'actual' }, action),
    journalEntry(4, { type: 'choice.made', chooserSeat: 1, displayRole: 'fortuneteller', choiceKind: 'player', selection: { seats: [2, 3] } }, action),
    journalEntry(5, { type: 'information.received', recipientSeat: 1, displayRole: 'fortuneteller', channel: 'ability', actualMessage: { type: 'demonAmongTwo', players: [{ seat: 2 }, { seat: 3 }], yes: false } }, action),
    journalEntry(6, { type: 'action.resolved', role: 'fortuneteller', abilityKey: 'divination', outcome: 'ineffective', reason: 'vortox', referenceMessage: { type: 'demonAmongTwo', players: [{ seat: 2 }, { seat: 3 }], yes: true } }, action),
  ];
  render(<LogsPanel snapshot={playerSnapshot({ phase: 'finished', journal })} />);
  const texts = journalSummaryTexts();
  expect(texts).toHaveLength(2);
  expect(texts[0]).toBe('各玩家均已得知自己视角下的身份');
  expect(texts[1]).toContain('受涡流影响，实际告知「没有恶魔」');
});
