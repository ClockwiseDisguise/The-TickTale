import { expect, it } from 'vitest';
import type { GameInformation } from '@ticktale/core';
import { journalEntry } from '../fixtures/journal';
import { informationReceipt } from '../../src/features/game/journal/journalRendering';
import { informationText } from '../../src/features/game/journal/summaryText';
import { journalSeats } from '../../src/features/game/journal/journalSeats';
import { summarizeJournal } from '../../src/features/game/journal/journalSummary';

it.each<[GameInformation, string, number[]]>([
  [{ type: 'dreamerRoles', player: { seat: 2 }, goodRole: 'monk', evilRole: 'imp' }, '2号是僧侣或小恶魔', [1, 2]],
  [{ type: 'abilityMalfunctionCount', count: 2 }, '有2名玩家的能力', [1]],
  [{ type: 'demonVoted', yes: true }, '有恶魔投过票', [1]],
  [{ type: 'minionNominated', yes: false }, '没有爪牙发起过提名', [1]],
  [{ type: 'sameAlignment', players: [{ seat: 2 }, { seat: 3 }], yes: false }, '属于不同阵营', [1, 2, 3]],
  [{ type: 'artistAnswer', question: '恶魔在偶数座位吗？', answer: 'unknown' }, '我不知道', [1]],
  [{ type: 'savantStatements', statements: ['2号是善良的', '3号是善良的'] }, '第一条「2号是善良的」，第二条「3号是善良的」', [1]],
  [{ type: 'jugglerCount', count: 5 }, '有5次正确', [1]],
  [{ type: 'demonKillerAmongTwo', players: [{ seat: 2 }, { seat: 3 }] }, '杀死你的恶魔', [1, 2, 3]],
  [{ type: 'madness', source: 'cerenovus', role: 'monk', untilDawn: 2 }, '疯狂地证明自己是僧侣', [1]],
])('renders %j privately and retains its referenced seats', (message, expected, seats) => {
  const entry = journalEntry(1, { type: 'information.received', recipientSeat: 1, displayRole: 'dreamer', channel: 'ability', actualMessage: message });
  expect(informationText(message)).toContain(expected);
  expect(summarizeJournal([entry], { selfSeat: 1 })[0]!.text).toContain(expected);
  expect(journalSeats([entry])).toEqual(seats);
  const receipt = informationReceipt(entry as typeof entry & { event: Extract<typeof entry.event, { type: 'information.received' }> }, 'epoch');
  expect(receipt.messageType).toBe(message.type);
  expect(receipt.text).not.toContain('undefined');
});

it('Dreamer cards retain both candidate roles and the selected player', () => {
  const entry = journalEntry(1, { type: 'information.received', recipientSeat: 1, displayRole: 'dreamer', channel: 'ability', actualMessage: { type: 'dreamerRoles', player: { seat: 2 }, goodRole: 'monk', evilRole: 'imp' } });
  const receipt = informationReceipt(entry as typeof entry & { event: Extract<typeof entry.event, { type: 'information.received' }> }, 'epoch');
  expect(receipt).toMatchObject({ playerIds: ['2'], roleIds: ['Monk', 'Imp'] });
});
