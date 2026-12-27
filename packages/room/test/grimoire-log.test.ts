import { expect, it } from 'vitest';
import { journalCategory, journalEntrySchema, type GameInformation, type JournalEntry, type JournalEvent } from '@ticktale/core';
import { grimoireSchema } from '@ticktale/protocol';
import { projectGrimoireLog } from '../src/grimoire-log.js';

const players = ['fortuneteller', 'soldier', 'mayor', 'spy', 'imp'].map((role, i) => ({
  seat: i + 1, role, alignment: i < 3 ? 'good' as const : 'evil' as const, alive: true, drunk: false,
  poisoned: false, perceivedRole: null, deadVoteAvailable: true,
}));
const make = (seq: number, event: JournalEvent, audience: JournalEntry['audience'] = { kind: 'truth' }, actorSeat = 1, actionId = 'secret-id') =>
  journalEntrySchema.parse({ id: 'raw:' + seq, seq, day: 0, phase: 'night', category: journalCategory(event), event,
    actorSeat, audience, actionId, presentation: { actionId, groupId: 'internal', stepIndex: seq } });
const ability = { role: 'fortuneteller', abilityKey: 'divination' };
const start = make(1, { type: 'action.started', ...ability, mode: 'actual', abilityInstanceId: 'secret-instance' });
const choice = make(2, { type: 'choice.made', chooserSeat: 1, displayRole: 'fortuneteller', choiceKind: 'player',
  selection: { seats: [2, 3] } }, { kind: 'seat', seat: 1 });
const message: GameInformation = { type: 'demonAmongTwo', players: [{ seat: 2 }, { seat: 3 }], yes: true };
const receipt = make(3, { type: 'information.received', channel: 'ability', recipientSeat: 1, actualMessage: message }, { kind: 'seat', seat: 1 });
const result = make(4, { type: 'action.resolved', ...ability, outcome: 'effective', referenceMessage: message,
  consideredSeats: [2, 3, 5], reason: 'secret-reason' });

it('保留行动选择和结果，传输前剔除答案、登记、裁定、内部标识和未结算行动', () => {
  const raw = [start, choice, receipt, result,
    make(5, { type: 'information.rulingRecorded', ...ability, reference: 'private', policy: 'truthful' }),
    make(6, { type: 'ruling.made', ...ability, rule: 'freeform', answer: 'private' }),
    make(7, { type: 'registration.resolved', seat: 2, askerSeat: 1, reading: 'status',
      before: { drunk: false, poisoned: false }, after: { drunk: true, poisoned: false } }),
    make(8, { type: 'phrase.triggered', phraseKey: 'secret', count: 1, channel: 'private', player: 2, intentId: 'private' }),
    { ...start, id: 'pending', seq: 9, actionId: 'pending' }, { ...choice, id: 'pending2', seq: 10, actionId: 'pending' }];
  const original = structuredClone(raw);
  const timeline = projectGrimoireLog(raw, players);
  expect(timeline.map(item => item.event.type)).toEqual(['action.started', 'choice.made', 'action.resolved']);
  expect(timeline[1]!.event).toMatchObject({ selection: { seats: [2, 3] } });
  expect(new Set(timeline.map(item => item.actionId)).size).toBe(1);
  expect(JSON.stringify(timeline)).not.toMatch(/secret|internal|private|consideredSeats|referenceMessage|actualMessage|demonAmongTwo|raw:/);
  const book = { id: 'display', state: 'viewing', actorSeat: 4, players, timeline };
  expect(grimoireSchema.parse(book)).toEqual(book);
  expect(grimoireSchema.safeParse({ ...book, timeline: [receipt] }).success).toBe(false);
  expect(grimoireSchema.safeParse({ ...book, timeline: [result] }).success).toBe(false);
  expect(grimoireSchema.safeParse({ ...book, state: 'ready', players: undefined }).success).toBe(false);
  expect(raw).toEqual(original);
  expect(timeline[1]!.event).not.toBe(choice.event);
});

it('没有单独结束事件时只显示已确认选择，不能用其他行动的确认补齐待定选择', () => {
  const pending = [start, choice];
  expect(projectGrimoireLog(pending, players)).toEqual([]);
  expect(projectGrimoireLog([...pending, { ...receipt, actionId: 'other' }], players)).toEqual([]);
  const timeline = projectGrimoireLog([...pending, receipt], players);
  expect(timeline.map(e => e.event.type)).toEqual(['action.started', 'choice.made']);
  expect(JSON.stringify(timeline)).not.toContain('demonAmongTwo');
});

it('遮挡座位既不能作为来源，也不能通过其他角色的关联行动暴露', () => {
  const raw = [start, choice, receipt, result];
  for (const seat of [1, 2, 3]) {
    const visible = players.map(p => p.seat === seat ? { ...p, role: null, alignment: null } : p);
    expect(projectGrimoireLog(raw, visible)).toEqual([]);
    expect(projectGrimoireLog(raw, visible.filter(p => p.role))).toEqual([]);
  }
});

it('只保留公开报名和投票结论，不发送密封回答、暗票和隐藏票数', () => {
  const group = { type: 'group-choice.resolved' as const, seat: 2, groupId: 'hidden-id' };
  const vote = { type: 'vote.settled' as const, nominator: 1, nominee: 2, threshold: 3, votes: 3, tied: false, invalidated: false, result: 'passed' as const };
  const raw = [
    make(1, { ...group, visibility: 'sealed', value: 'private' }, { kind: 'seat', seat: 2 }),
    make(2, { ...group, visibility: 'public', value: 'attend', optionLabel: '举手报名' }, { kind: 'public' }),
    make(3, { ...vote, visibility: 'blind' }),
    make(4, { ...vote, tallyConcealed: true }),
    make(5, { type: 'vote.completed', nominator: 1, nominee: 2, visibility: 'blind' }, { kind: 'public' }),
    make(6, { type: 'execution.resolved', seat: 2, died: true, concealed: true }),
  ];
  const timeline = projectGrimoireLog(raw, players);
  expect(timeline.map(entry => entry.event.type)).toEqual(['group-choice.resolved', 'vote.completed']);
  expect(JSON.stringify(timeline)).not.toMatch(/private|hidden-id|threshold|votes/);
});

it('疯狂的私下审核不能从行动结果还原，实际选择和公开处决仍可见', () => {
  const power = { role: 'cerenovus', abilityKey: 'madness' };
  const started = make(1, { type: 'action.started', ...power, mode: 'actual' });
  const review = make(2, { type: 'ruling.made', ...power, rule: 'freeform', answer: 'private' });
  const resolved = make(3, { type: 'action.resolved', ...power, targetSeat: 2, outcome: 'scheduled' });
  const execution = make(4, { type: 'execution.resolved', seat: 2, died: true }, { kind: 'public' });
  expect(projectGrimoireLog([started, review, resolved, execution], players).map(r => r.event)).toEqual([execution.event]);
  const pick = make(2, { type: 'choice.made', chooserSeat: 1, displayRole: power.role,
    choiceKind: 'player', selection: { seats: [2] } }, { kind: 'seat', seat: 1 });
  expect(projectGrimoireLog([started, pick, resolved], players).map(r => r.event)).toEqual([started.event, pick.event, resolved.event]);
});
