import { expect, it, vi } from 'vitest';
import type { GameId, RoomId } from '@ticktale/core';
import { createInMemoryGameArchiveRepository, createInMemoryLlmRequestRepository } from '@ticktale/persistence';
import { createModelTrace, requestChatCompletion, type ChatHttpResponse } from '@ticktale/llm';
import { createLlmRequestRecorder } from '../../src/application/records/llm-request-recorder.js';

async function setup(response: ChatHttpResponse, timeoutMs = 1000) {
  const archive = createInMemoryGameArchiveRepository();
  const gameId = 'trace-game' as GameId, roomId = '222222' as RoomId;
  await archive.start({ gameId, roomId, title: 'test', startedAt: 1, source: 'room', roster: 'ai', storytellerType: 'ai', participants: [] });
  const repository = createInMemoryLlmRequestRepository(archive);
  const recorder = createLlmRequestRecorder(repository, () => 10, async () => {});
  const actor = recorder.bind({ gameId, roomId, actorId: 'storyteller', actorKind: 'storyteller', seat: null });
  function send(attempt: 'initial' | 'fallback', transport: ChatHttpResponse) {
    const trace = createModelTrace(actor.observe, { model: 'model', task: 'storyteller', attempt,
      requestId: 'decision', day: 1 }, ['test-key']);
    return requestChatCompletion({ model: 'model', apiKey: 'test-key', baseUrl: 'https://model.test',
      messages: [], trace, timeoutMs, fetch: async () => transport }).catch((error: unknown) => error);
  }
  async function detail(kind: 'initial' | 'fallback' = 'initial') {
    const row = (await repository.list({ limit: 2 })).items.find(item => item.kind === kind);
    return row && repository.detail(row.attemptId);
  }
  return { recorder, repository, send, responseResult: send('initial', response), detail };
}

it.each(['{broken', '{ "choices": [] }'])('separates a completely received HTTP 200 body from a failed parse', async wire => {
  const run = await setup(new Response(wire));
  expect(await run.responseResult).toMatchObject({ reason: 'invalid-response' });
  await run.recorder.flush();
  expect(await run.detail()).toMatchObject({ status: 'succeeded', parseStatus: 'failed', executionStatus: 'unknown',
    responseBody: wire, error: { code: 'invalid-response' } });
});

it('marks interrupted reads as failed transport with no successful parse', async () => {
  const run = await setup({ ok: true, status: 200, text: async () => { throw Error('body truncated'); }, json: async () => null });
  expect(await run.responseResult).toMatchObject({ reason: 'invalid-response' });
  await run.recorder.flush();
  expect(await run.detail()).toMatchObject({ status: 'failed', parseStatus: 'skipped', responseBody: null });
});

it.each([false, true])('drains late HTTP error text for its attempt and respects expiry (%s)', async expire => {
  let release!: (text: string) => void;
  const pending = new Promise<string>(resolve => { release = resolve; });
  const run = await setup({ ok: false, status: 503, text: () => pending, json: async () => null });
  let failed = false;
  void run.responseResult.then(() => { failed = true; });
  try {
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(failed).toBe(true);
    expect(await run.detail()).toMatchObject({ status: 'failed', responseBody: null, error: { code: 'http' } });
    const good = '{"choices":[{"message":{"content":"answer"}}]}';
    expect(await run.send('fallback', new Response(good))).toBe('answer');
    let flushed = false;
    const flush = run.recorder.flush().then(() => { flushed = true; });
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(flushed).toBe(false);
    if (expire) await run.repository.expireBodies(2000, 1);
    release('unavailable test-key');
    await flush;
    const original = await run.detail();
    const fallback = await run.detail('fallback');
    expect(fallback?.attemptId).not.toBe(original?.attemptId);
    expect(fallback).toMatchObject({ requestId: original!.requestId, status: 'succeeded', responseBody: expire ? null : good });
    expect(original).toMatchObject({ status: 'failed', expired: expire,
      responseBody: expire ? null : 'unavailable [REDACTED]' });
  } finally { release('done'); }
});

it('finishes draining at the diagnostic deadline if an HTTP error body ignores cancellation', async () => {
  vi.useFakeTimers();
  let release!: (text: string) => void;
  try {
    const body = new Promise<string>(resolve => { release = resolve; });
    const run = await setup({ ok: false, status: 503, text: () => body, json: async () => null }, 25);
    let failed = false;
    void run.responseResult.then(() => { failed = true; });
    await vi.advanceTimersByTimeAsync(0);
    expect(failed).toBe(true);
    let flushed = false;
    void run.recorder.flush().then(() => { flushed = true; });
    await vi.advanceTimersByTimeAsync(26);
    expect(flushed).toBe(true);
    release('too late');
    await vi.advanceTimersByTimeAsync(0);
    expect(await run.detail()).toMatchObject({ status: 'failed', responseBody: null, error: { code: 'http' } });
  } finally { release?.('done'); vi.useRealTimers(); }
});
