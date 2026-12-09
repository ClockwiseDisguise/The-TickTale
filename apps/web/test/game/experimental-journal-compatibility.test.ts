import { expect, it } from 'vitest';
import type { GameInformation, JournalEvent } from '@ticktale/core';
import { journalEntry } from '../fixtures/journal';
import { informationReceipt, JOURNAL_EVENT_NAMES } from '../../src/features/game/journal/journalRendering';
import { informationText, compactEntry } from '../../src/features/game/journal/summaryText';
import { journalSeats } from '../../src/features/game/journal/journalSeats';
import { summarizeJournal } from '../../src/features/game/journal/journalSummary';

it.each<[GameInformation, string, number[], { playerIds: string[]; roleId?: string; roleIds?: string[] }]>([
  [{type:'madnessAlignment',player:{seat:2},alignment:'evil'},'疯狂地证明2号',[1,2],{playerIds:['2']}],
  [{ type: 'kingRole', role: 'monk' }, '僧侣', [1], { playerIds: [], roleId: 'Monk' }],
  [{ type: 'kingKnown', player: { seat: 2 } }, '2号是国王', [1, 2], { playerIds: ['2'] }],
  [{ type: 'choirboyDemon', player: { seat: 2 } }, '2号是杀死国王的恶魔', [1, 2], { playerIds: ['2'] }],
  [{ type: 'noblePlayers', players: [{ seat: 2 }, { seat: 3 }, { seat: 4 }] }, '恰有一名邪恶玩家', [1, 2, 3, 4], { playerIds: ['2', '3', '4'] }],
  [{ type: 'stewardPlayer', player: { seat: 2 } }, '2号是善良玩家', [1, 2], { playerIds: ['2'] }],
  [{ type: 'knightPlayers', players: [{ seat: 2 }, { seat: 3 }] }, '都不是恶魔', [1, 2, 3], { playerIds: ['2', '3'] }],
  [{ type: 'shugenjaDirection', direction: 'counterclockwise' }, '逆时针', [1], { playerIds: [] }],
  [{ type: 'generalAdvantage', advantage: 'neither' }, '双方均势', [1], { playerIds: [] }],
  [{ type: 'highPriestessPlayer', player: { seat: 2 } }, '与2号交谈', [1, 2], { playerIds: ['2'] }],
  [{ type: 'nightwatchmanKnown', player: { seat: 2 } }, '2号是守夜人', [1, 2], { playerIds: ['2'] }],
  [{ type: 'fishermanAdvice', advice: '留意今天的提名' }, '留意今天的提名', [1], { playerIds: [] }],
  [{ type: 'lunaticChoice', player: { seat: 2 }, targets: [], roles: ['monk'] }, '僧侣', [1, 2], { playerIds: ['2'], roleIds: ['Monk'] }],
])('keeps delivered %j usable in existing receipts and journal summaries', (message, expected, seats, receiptFields) => {
  const entry = journalEntry(1, { type: 'information.received', recipientSeat: 1, displayRole: 'monk', channel: 'ability', actualMessage: message });
  expect(informationText(message)).toContain(expected);
  expect(summarizeJournal([entry], { selfSeat: 1 })[0]!.text).toContain(expected);
  expect(journalSeats([entry])).toEqual(seats);
  const receipt = informationReceipt(entry as typeof entry & { event: Extract<JournalEvent, { type: 'information.received' }> }, 'epoch');
  expect(receipt).toMatchObject({ messageType: message.type, ...receiptFields });
  expect(receipt.text).toContain(expected);
});

it.each<[JournalEvent, string, number[]]>([
  [{ type: 'interaction.applied', ruleId: 'cerenovus-goblin', revision: '1', stage: 'characterCandidates' }, '角色相克效果已触发', [1]],
  [{ type: 'attack.declared', role: 'imp', abilityKey: 'kill', abilityInstanceId: 'opaque-instance', sourceRole: 'imp', mode: 'actual', batchId: 'opaque-batch', night: 1, kind: 'attack', targets: [3, 2] }, '本次选择3号和2号', [1, 2, 3]],
  [{ type: 'ability.announced', text: '1号宣称自己是哥布林。' }, '1号宣称自己是哥布林', [1]],
])('retains %j as a readable and locatable journal fact', (event, expected, seats) => {
  const entry = journalEntry(1, event, { actorSeat: 1, actionId: 'opaque-action' });
  expect(JOURNAL_EVENT_NAMES[event.type]).toMatch(/[\u4e00-\u9fff]/u);
  expect(compactEntry(entry, {})).toContain(expected);
  expect(compactEntry(entry, {})).not.toMatch(/opaque-instance|opaque-action|undefined/);
  expect(journalSeats([entry])).toEqual(seats);
});

it('keeps structured type guesses visible without substituting character names',()=>{
  const entry=journalEntry(1,{type:'public.claim',seat:1,claim:{type:'teamGuess',guesses:[{target:{seat:2},team:'minion'},{target:{seat:3},team:'demon'}]}});
  expect(compactEntry(entry,{})).toContain('2号是爪牙');
  expect(compactEntry(entry,{})).toContain('3号是恶魔');
  expect(journalSeats([entry])).toEqual([1,2,3]);
});
