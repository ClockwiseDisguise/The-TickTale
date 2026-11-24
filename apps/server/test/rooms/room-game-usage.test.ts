import { expect, it, vi } from 'vitest';
import { createRoomGameUsage, type RoomGameUsageSummary } from '../../src/application/rooms/room-game-usage.js';

it('groups physical attempts by game, participant and day, and reconciles late and duplicate receipts', () => {
  const reports: RoomGameUsageSummary[] = [];
  const game = createRoomGameUsage('room-A', 'game-1', value => reports.push(value));
  const first = game.observe('member-A', 1)({ model: 'm', task: 'public-chat', attempt: 'initial' });
  const repair = game.observe('member-A', 1)({ model: 'm', task: 'public-chat', attempt: 'repair' });
  const other = game.observe('member-B', 2)({ model: 'm', task: 'vote', attempt: 'initial' });
  first({ usage: { inputTokens: 331, outputTokens: 9 }, durationMs: 90 });
  first({ usage: { inputTokens: 331, outputTokens: 9 }, durationMs: 90 });
  game.finish('finished');
  other({ usage: null, durationMs: 200 });
  expect(reports).toEqual([]);
  repair({ usage: { inputTokens: 420, outputTokens: 15 }, durationMs: 200 });
  game.finish('shutdown');
  expect(reports).toHaveLength(1);
  expect(reports[0]).toMatchObject({ roomId: 'room-A', gameId: 'game-1', requests: 3, receipts: 2, unknownUsageRequests: 1,
    inputTokens: 751, outputTokens: 24, coverage: 2 / 3, pendingRequests: 0 });
  expect(reports[0]!.buckets.map(b => [b.actorId, b.day, b.attempt])).toEqual([
    ['member-A', 1, 'initial'], ['member-A', 1, 'repair'], ['member-B', 2, 'initial'],
  ]);
});

it('counts missed human questions and measures latency only on confirmed first bubbles', () => {
  const rows: RoomGameUsageSummary[] = [];
  const usage = createRoomGameUsage('r','g', row => rows.push(row));
  for (const id of ['a','b','c']) usage.noteHumanQuestion(id, 1000);
  usage.noteHumanResponse('a', 1400); usage.noteHumanResponse('a', 1500);
  usage.noteHumanQuestion('a', 1600); usage.noteHumanResponse('a', 2000);
  usage.noteHumanResponse('b', 6000);
  usage.finish('finished');
  expect(rows[0]!.humanQuestions).toEqual({asked:3, answered:2, unanswered:1, latencySamples:2, p50Ms:400, p90Ms:5000});
});


it('reconciles physical chat costs with actual prefixes, silence and absent acknowledgements per seat', () => {
  const reports: RoomGameUsageSummary[] = [];
  const game = createRoomGameUsage('r', 'g', row => reports.push(row));
  const begin = (actor: string, id: string, attempt: 'initial' | 'repair' = 'initial') =>
    game.observe(actor, 1)({model:'m', task:'public-chat', attempt}, {day:1, speechOpportunityId:id});
  const known = {usage:{inputTokens:15,outputTokens:4},durationMs:1};
  const a = begin('A', 'same');
  const repair = begin('A', 'same', 'repair');
  begin('B', 'same')(known);
  begin('C', 'quiet')(known);
  begin('D', 'lost')({usage:null,durationMs:3});
  game.observe('old-adapter',1)({model:'m',task:'human-private-chat',attempt:'initial'})(known);
  game.observe('host',1)({model:'m',task:'storyteller',attempt:'initial'})(known);
  game.noteSpeechOutcome('A','same','partial');
  game.noteSpeechOutcome('A','same','partial');
  game.noteSpeechOutcome('B','same','partial');
  game.noteSpeechOutcome('B','same','complete');
  game.noteSpeechOutcome('C','quiet','silent');
  game.noteSpeechOutcome('A','same','silent');
  game.noteSpeechOutcome('no-physical-request','never','complete');
  a(known); game.finish('finished'); repair(known); repair(known);
  const report = reports[0]!;
  expect(report.speechCost).toEqual({
    complete:{requests:1,receipts:1,inputTokens:15,outputTokens:4},
    partial:{requests:2,receipts:2,inputTokens:30,outputTokens:8},
    silent:{requests:1,receipts:1,inputTokens:15,outputTokens:4},
    unconfirmed:{requests:1,receipts:0,inputTokens:0,outputTokens:0},
    unlinked:{requests:1,receipts:1,inputTokens:15,outputTokens:4},
  });
  expect(report.requests).toBe(7);
  expect(JSON.stringify(report)).not.toContain('never');
});

it('counts one delivered speech group separately from its two bubbles', () => {
  const reports: RoomGameUsageSummary[] = [];
  const usage = createRoomGameUsage('room', 'game', summary => reports.push(summary));
  usage.noteSpeech('opportunities');
  usage.noteSpeech('delivered-group');
  usage.noteSpeech('delivered');
  usage.noteSpeech('delivered');
  usage.finish('finished');
  expect(reports).toMatchObject([{ requests: 0, deliveredGroups: 1, deliveredBubbles: 2,
    speech: { opportunities: 1, delivered: 2 } }]);
});

it('bounds the wait for an outstanding receipt without delaying another game', () => {
  vi.useFakeTimers();
  try {
    const reports: RoomGameUsageSummary[] = [];
    const first = createRoomGameUsage('room-1', 'game-1', value => reports.push(value));
    const second = createRoomGameUsage('room-2', 'game-2', value => reports.push(value));
    const pending = first.observe('storyteller', 0)({ model: 'm', task: 'storyteller', attempt: 'initial' });
    first.finish('shutdown');
    second.finish('finished');
    expect(reports.map(value => value.gameId)).toEqual(['game-2']);
    vi.advanceTimersByTime(1000);
    expect(reports[1]).toMatchObject({ roomId: 'room-1', gameId: 'game-1', requests: 1, receipts: 0,
      unknownUsageRequests: 1, pendingRequests: 1 });
    pending({ usage: { inputTokens: 999, outputTokens: 999 }, durationMs: 2000 });
    expect(reports[1]!.inputTokens).toBe(0);
    expect(reports).toHaveLength(2);
  } finally { vi.useRealTimers(); }
});
