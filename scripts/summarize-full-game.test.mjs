import assert from 'node:assert/strict';
import test from 'node:test';
import { summarizeFullGame } from './summarize-full-game.mjs';

test('only cache-reported provider inputs contribute to the hit rate and unavailable days have no inferred outcomes', () => {
  const attempts = [
    { requestId: 'a', day: 2, task: 'ability', kind: 'initial', usage: { inputTokens: 100, cachedInputTokens: 70, outputTokens: 8 }, execution: 'accepted', recovery: [] },
    { requestId: 'b', day: 2, task: 'nomination', kind: 'initial', usage: { inputTokens: 900, outputTokens: 9 }, execution: 'expired', recovery: [] },
    { requestId: 'c', day: 2, task: 'ability', kind: 'initial', usage: null, execution: 'unknown', recovery: [] },
  ];
  const summary = summarizeFullGame({ mode: 'live', reason: 'outcome', attempts, transmissions: 3,
    metrics: [{ day: 2, requestId: 'd', requestTask: 'public-chat', requests: 0, outcome: 'timeout' }], windows: [], nominations: [], publicSpeech: [] });
  assert.deepEqual(summary.usage, { reported: 2, unknown: 1, input: 1000, output: 17, cacheReported: 1, eligibleInput: 100, cached: 70, hitPercent: 70 });
  assert.deepEqual(summary.byDay[2], { tracedAttempts: 3, logicalWithTrace: 3, acceptedOrSilent: 1, successPercent: 33.33, zeroHttpSpeechTimeouts: 1 });
  assert.equal(summary.byDay[3], undefined);
});
