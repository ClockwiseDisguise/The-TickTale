// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { LogsPanel } from '../../src/features/game/journal/LogsPanel';
import { hostSnapshot, playerSnapshot } from '../fixtures/snapshots';
import { journalEntry, journalSummaryTexts } from '../fixtures/journal';

afterEach(cleanup);
it('renders a correlated summary without exposing raw facts', () => {
  const action = { actionId: 'poison', actorSeat: 5 };
  const journal = [
    journalEntry(1, { type: 'action.started', role: 'poisoner', abilityKey: 'poison', mode: 'actual' }, action),
    journalEntry(2, { type: 'ruling.made', role: 'poisoner', abilityKey: 'poison', rule: 'freeform', answer: true }, action),
    journalEntry(3, { type: 'effect.changed', effectId: 'poison-effect', sourceSeat: 5, role: 'poisoner', targetSeat: 2, kind: 'poisoned', state: 'active' }, action),
  ];
  const host = hostSnapshot({ journal });
  host.secretSeats[4]!.trueRole = 'Poisoner';
  render(<LogsPanel snapshot={host} />);
  expect(document.querySelectorAll('.journal-row')).toHaveLength(1);
  expect(journalSummaryTexts()).toContain('5号 玩家5（投毒者）对2号 玩家2（图书管理员）的毒已施加。');
  expect(screen.queryByText(/poison-effect/)).toBeNull();
});

it('collapses opening identities and unifies own action truth in LogsPanel after game reveal or full-truth spectating', () => {
  const action = { actionId: 'div-1', actorSeat: 1 };
  const journal = [
    journalEntry(1, { type: 'information.received', recipientSeat: 1, channel: 'setup', actualMessage: { type: 'identity', role: 'fortuneteller', alignment: 'good' } }),
    journalEntry(2, { type: 'information.received', recipientSeat: 2, channel: 'setup', actualMessage: { type: 'identity', role: 'vortox', alignment: 'evil' } }),
    journalEntry(3, { type: 'action.started', role: 'fortuneteller', abilityKey: 'divination', mode: 'actual' }, action),
    journalEntry(4, { type: 'choice.made', chooserSeat: 1, displayRole: 'fortuneteller', choiceKind: 'player', selection: { seats: [2, 3] } }, action),
    journalEntry(5, { type: 'information.received', recipientSeat: 1, displayRole: 'fortuneteller', channel: 'ability', actualMessage: { type: 'demonAmongTwo', players: [{ seat: 2 }, { seat: 3 }], yes: false } }, action),
    journalEntry(6, { type: 'action.resolved', role: 'fortuneteller', abilityKey: 'divination', outcome: 'ineffective', reason: 'vortox', referenceMessage: { type: 'demonAmongTwo', players: [{ seat: 2 }, { seat: 3 }], yes: true } }, action),
  ];
  render(<LogsPanel snapshot={playerSnapshot({ phase: 'finished', journal })} />);
  const texts = journalSummaryTexts();
  expect(texts).toHaveLength(3);
  expect(texts[0]).toBe('所有玩家都获知了身份。');
  expect(texts[1]).toBe('涡流在场，所有的镇民都会获得错误信息。');
  expect(texts[2]).toBe('1号 玩家1（占卜师）选择占卜2号 玩家2（涡流）和3号 玩家3，得知他们之中没有恶魔。');
});
