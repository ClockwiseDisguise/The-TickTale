import { setTimeout as delay } from 'node:timers/promises';
import type { ChatFetch } from '@ticktale/llm';
import { expect, it } from 'vitest';
import { sampleFiveSeat, scriptPlayerTurn, type QualityInput } from '../support/room-ai-quality-fixture.js';

function transport(options: { delayChoice?: boolean; failNomination?: boolean; nominate?: number } = {}): ChatFetch {
  return async (_url, request) => {
    const messages = JSON.parse(request.body).messages;
    const input = JSON.parse(messages[1].content) as QualityInput;
    if (input.task.kind === 'choosePlayers' && options.delayChoice) await delay(300);
    if (input.task.kind === 'nominate' && options.failNomination) throw Error('synthetic transport failure');
    const output = input.task.kind === 'nominate' && options.nominate
      ? { update: {}, answer: { kind: 'nominate', targetSeat: options.nominate } } : scriptPlayerTurn(input);
    return Response.json({ choices: [{ message: { content: JSON.stringify(output) } }],
      usage: { prompt_tokens: 31, completion_tokens: 7 } });
  };
}

it('records a 300 ms reply and a legal silence and nomination skip from the current bound room', async () => {
  const report = await sampleFiveSeat({ fetch: transport({ delayChoice: true }) });
  expect(report).toMatchObject({ mode: 'live', status: 'sampled', verdict: null });
  const choice = report.calls.find(call => call.input.task.kind === 'choosePlayers');
  expect(choice).toMatchObject({ durationMs: expect.any(Number), usage: { prompt_tokens: 31, completion_tokens: 7 } });
  expect(choice!.durationMs).toBeGreaterThanOrEqual(290);
  expect(choice!.messages.map(message => message.role)).toEqual(['system', 'user']);
  expect(choice!.binding).toMatchObject({ gameId: report.gameId, requestId: expect.any(String), playerId: expect.any(String) });
  expect(report.calls.some(call => call.input.task.kind === 'speech' && JSON.parse(String(call.output)).answer.silent)).toBe(true);
  expect(report.calls.some(call => call.input.task.kind === 'nominate' && JSON.parse(String(call.output)).answer.kind === 'skip')).toBe(true);
}, 20_000);

it('allows the sampled seat to nominate a legal target of its own', async () => {
  const report = await sampleFiveSeat({ fetch: transport({ nominate: 5 }) });
  expect(report).toMatchObject({ status: 'sampled', pendingNomination: { nominator: 4, nominee: 5 } });
}, 20_000);

it('keeps successful and failed physical attempts when the controlled sample cannot finish', async () => {
  const report = await sampleFiveSeat({ fetch: transport({ failNomination: true }) });
  expect(report).toMatchObject({ mode: 'live', status: 'failed', failure: 'model-call-failed',
    summary: { pendingRequests: 0 } });
  expect(report.calls.some(call => call.input.task.kind === 'choosePlayers' && call.output)).toBe(true);
  const failed = report.calls.filter(call => call.input.task.kind === 'nominate');
  expect(failed).toHaveLength(2);
  for (const call of failed) expect(call).toMatchObject({ output: null, usage: null, transportError: 'network' });
  expect(report.summary?.requests).toBe(report.calls.length);
  expect(report.summary?.unknownUsageRequests).toBe(2);
}, 20_000);
