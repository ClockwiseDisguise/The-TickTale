import { expect, it } from 'vitest';
import { createRoomGameUsage, type RoomGameUsageSummary } from '../src/application/services/room-game-usage.js';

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
    inputTokens: 751, outputTokens: 24, pendingRequests: 0 });
  expect(reports[0]!.buckets.map(b => [b.actorId, b.day, b.attempt])).toEqual([
    ['member-A', 1, 'initial'], ['member-A', 1, 'repair'], ['member-B', 2, 'initial'],
  ]);
});

it('counts missed human questions and measures latency only on confirmed first bubbles', () => {
  const rows: RoomGameUsageSummary[] = [];
  const usage = createRoomGameUsage('r','g', row => rows.push(row));
  for (const id of ['a','b','c']) usage.noteHumanQuestion(id, 1000);
  usage.noteHumanResponse('a', 1400); usage.noteHumanResponse('a', 1500);
  usage.noteHumanResponse('b', 6000);
  usage.finish('finished');
  expect(rows[0]!.humanQuestions).toEqual({asked:3, answered:2, unanswered:1, latencySamples:2, p50Ms:400, p90Ms:5000});
});
