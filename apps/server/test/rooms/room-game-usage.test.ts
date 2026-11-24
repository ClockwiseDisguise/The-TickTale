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

it('links delivered and silent completions to physical requests via the bound request ID', async () => {
  const reports: RoomGameUsageSummary[] = [];
  const usage = createRoomGameUsage('r', 'g', row => reports.push(row));
  for (const [actor, kind] of [['A', 'speech-ready'], ['B', 'silent']] as const) {
    usage.onSchedule();
    const receipt = usage.observe(actor, 1)({ model: 'm', task: 'public-chat', attempt: 'initial' },
      { day: 1, speechOpportunityId: 'physical-request' });
    const completion = { playerId: actor, requestId: 'physical-request', opportunityId: 'raw-opportunity', kind };
    usage.onComplete(completion);
    usage.onComplete(completion);
    receipt({ usage: { inputTokens: 9, outputTokens: 3 }, durationMs: 2 });
  }
  await usage.finish('finished');
  expect(reports[0]).toMatchObject({ speech: { opportunities: 2, delivered: 1, silent: 1 },
    speechCost: { delivered: { requests: 1, inputTokens: 9 }, silent: { requests: 1, outputTokens: 3 }, unconfirmed: { requests: 0 } } });
});

it('waits for the last physical receipt while an independent game can drain', async () => {
  vi.useFakeTimers();
  try {
    const reports: RoomGameUsageSummary[] = [];
    const one = createRoomGameUsage('r', 'g1', row => reports.push(row));
    const two = createRoomGameUsage('r', 'g2', row => reports.push(row));
    const receipt = one.observe('storyteller', 1)({ model: 'm', task: 'storyteller', attempt: 'initial' });
    const done = one.finish('shutdown');
    await two.finish('finished');
    await vi.advanceTimersByTimeAsync(5000);
    expect(reports.map(row => row.gameId)).toEqual(['g2']);
    receipt({ usage: { inputTokens: 10, outputTokens: 5 }, durationMs: 5000 });
    await done;
    expect(reports[1]).toMatchObject({ gameId: 'g1', pendingRequests: 0, requests: 1, receipts: 1 });
  } finally { vi.useRealTimers(); }
});
