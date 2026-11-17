import { describe, expect, it, vi, afterEach } from 'vitest';
import { createSoloGameUsage, type SoloGameUsageSummary } from '../src/application/services/solo-game-usage.js';

afterEach(() => vi.useRealTimers());

describe('solo game request accounting', () => {
  it('distinguishes one delivered generation from its two visible bubbles', () => {
    const summaries: SoloGameUsageSummary[] = [];
    const usage = createSoloGameUsage('group-one', summary => summaries.push(summary));
    usage.noteSpeech('opportunities');
    usage.noteSpeech('delivered-group');
    usage.noteSpeech('delivered');
    usage.noteSpeech('delivered');
    usage.finish('finished');
    expect(summaries[0]).toMatchObject({ requests: 0, deliveredGroups: 1, deliveredBubbles: 2,
      speech: { opportunities: 1, delivered: 2 } });
  });
  it('counts repair requests and missing receipts without double counting a closed game', () => {
    const summaries: unknown[] = [];
    const usage = createSoloGameUsage('solo-one', value => summaries.push(value));
    const first = usage.onRequest({ model: 'test', task: 'public-chat', attempt: 'initial' });
    const repair = usage.onRequest({ model: 'test', task: 'public-chat', attempt: 'repair' });
    const missing = usage.onRequest({ model: 'test', task: 'vote', attempt: 'initial' });
    first({ usage: { inputTokens: 120, outputTokens: 8 }, durationMs: 2 });
    repair({ usage: { inputTokens: 150, outputTokens: 10 }, durationMs: 3 });
    missing({ usage: null, durationMs: 5 });
    usage.finish('finished');
    usage.finish('restart');
    expect(summaries).toHaveLength(1);
    expect(summaries[0]).toMatchObject({ soloId: 'solo-one', requests: 3, receipts: 2,
      unknownUsageRequests: 1, inputTokens: 270, outputTokens: 18, coverage: 2 / 3, pendingRequests: 0 });
  });

  it('drains in-flight calls for at most one second and isolates simultaneous games', () => {
    vi.useFakeTimers();
    const summaries: SoloGameUsageSummary[] = [];
    const first = createSoloGameUsage('one', value => summaries.push(value));
    const second = createSoloGameUsage('two', value => summaries.push(value));
    const pending = first.onRequest({ model: 'test', task: 'storyteller', attempt: 'initial' });
    const done = second.onRequest({ model: 'test', task: 'vote', attempt: 'initial' });
    done({ usage: { inputTokens: 0, outputTokens: 0 }, durationMs: 1 });
    first.finish('restart'); second.finish('finished');
    expect(summaries.map(value => value.soloId)).toEqual(['two']);
    vi.advanceTimersByTime(1000);
    expect(summaries[1]).toMatchObject({ soloId: 'one', requests: 1, receipts: 0, unknownUsageRequests: 1, pendingRequests: 1 });
    pending({ usage: { inputTokens: 999, outputTokens: 999 }, durationMs: 2000 });
    expect(summaries[1]!.inputTokens).toBe(0);
    expect(summaries).toHaveLength(2);
  });
});
