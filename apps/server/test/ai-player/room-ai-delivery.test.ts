import { describe, expect, it, vi } from 'vitest';
import type { JournalEntry } from '@ticktale/core';
import { requestChatCompletion, type ChatFetch, type PlayerContext } from '@ticktale/llm';
import { createRoomAiBudget, tacticalWhisper, createTableReadingWindow, speechRevision } from '../../src/application/ai-player/runtime/room-ai-delivery.js';

describe('room model budget at the physical transport boundary', () => {
  it('reserves a single two-member conversation per day including retry and fallback', async () => {
    const budget = createRoomAiBudget();
    expect(budget.openWhisper(1, 'a', 'b', 'first')).toBe(true);
    expect(budget.openWhisper(1, 'b', 'c', 'other')).toBe(false);
    expect(budget.replyWhisper(1, 'b', 'a', 'response')).toBe(true);
    const fetch = vi.fn<ChatFetch>(async () => ({ ok: true, status: 200, json: async () => ({choices: [{message: {content: '{}'}}]}) }));
    const attempt = (actor: string, requestId: string) => requestChatCompletion({baseUrl: 'https://unused.invalid',
      model: 'm', apiKey: 'fake', messages: [{role:'user',content:'test'}], fetch,
      reserveAttempt: weight => budget.reserve(actor, 1, 'ai-private-chat', requestId, weight) });
    await attempt('a', 'first');
    await expect(attempt('c', 'response')).rejects.toThrow();
    await attempt('a', 'first');
    await expect(attempt('b', 'response')).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(budget.statistics()).toMatchObject({admitted:2, denied:2, aiWhisperDays:1, aiWhisperAttempts:2});
    expect(budget.openWhisper(2, 'c', 'a', 'fresh')).toBe(true);
  });
  it('keeps capacity for a required action while optional calls are in flight', () => {
    const limit = createRoomAiBudget();
    const weight = { estimatedInputTokens: 500, maxOutputTokens: 64 };
    const a = limit.reserve('a', 1, 'public-chat', '1', weight);
    const b = limit.reserve('b', 1, 'public-chat', '2', weight);
    expect(typeof a).toBe('function'); expect(typeof b).toBe('function');
    expect(limit.reserve('c', 1, 'public-chat', '3', weight)).toBe(false);
    const vote = limit.reserve('d', 1, 'vote', '4', weight);
    expect(typeof vote).toBe('function');
    if (a) { a(); a(); }
    expect(typeof limit.reserve('c', 1, 'public-chat', '5', weight)).toBe('function');
  });
});

it('opens tactical contact only for a current public action and a privately recognized AI teammate', () => {
  const claim = { id: 'j3', day: 1, audience: {kind:'public'}, event:{type:'public.claim',seat:3,claim:{type:'slayer',target:4,intentId:'claim'}} } as JournalEntry;
  const recognition = { id: 'j1', day: 0, audience:{kind:'seat',seat:5}, event:{type:'information.received',recipientSeat:5,
    actualMessage:{type:'evilRecognition',demon:{seat:4},minions:[{seat:5}]}} } as JournalEntry;
  const rows = [recognition, claim];
  expect(tacticalWhisper(rows, 5, 1, new Set([4, 5]))).toMatchObject({ peerSeat: 4, evidenceId: 'j3' });
  expect(tacticalWhisper(rows, 4, 1, new Set([4, 5]))).toBeUndefined();
  expect(tacticalWhisper(rows, 5, 1, new Set([5]))).toBeUndefined();
  expect(tacticalWhisper(rows, 5, 2, new Set([4, 5]))).toBeUndefined();
  expect(tacticalWhisper([recognition], 5, 1, new Set([4, 5]))).toBeUndefined();
});

it('bounds optional public reading delays using delivered code points and releases expired samples', () => {
  let clock = 1000;
  const window = createTableReadingWindow(() => clock);
  window.record('🎲线索', true);
  expect(window.readyAt()).toBe(1995);
  window.record('线'.repeat(1000), true);
  expect(window.readyAt()).toBe(16000);
  clock += 20000;
  expect(window.readyAt()).toBe(0);
});

it('queues mandatory ballots fairly and removes cancelled waiters before any transport starts', async () => {
  const budget = createRoomAiBudget();
  const weight = {estimatedInputTokens:100, maxOutputTokens:32};
  const active = Array.from({length:6}, (_, index) => budget.reserve('p'+index, 1, 'vote', 'v', weight));
  const obsolete = new AbortController(), live = new AbortController();
  const first = budget.admit('p7', 1, 'vote', 'v', weight, obsolete.signal);
  const second = budget.admit('p8', 1, 'vote', 'v', weight, live.signal);
  expect(second).toBeInstanceOf(Promise);
  obsolete.abort();
  expect(await first).toBe(false);
  if (active[0]) active[0]();
  const reservation = await second;
  expect(typeof reservation).toBe('function');
  if (reservation) reservation();
  for (const done of active) if (done) done();
});

it('keeps a pending public draft or private reply when an unrelated chat arrives', () => {
  const input: PlayerContext = {gameId:'g', playerId:'a', seat:2, day:1, phase:'day', self:{role:null,alignment:null}, players:[], chat:[]};
  const message = {gameId:'g',seq:1,day:1,phase:'day' as const,senderId:'b',body:'你还没回答。'};
  const publicTurn = {id:'q',kind:'public' as const,reason:'reply'};
  const privateTurn = {id:'d',kind:'reply' as const,peerId:'c',reason:'reply'};
  const direct = {...input,chat:[{...message,recipientId:'a'}]};
  expect(speechRevision(input, publicTurn)).toBe(speechRevision(direct, publicTurn));
  expect(speechRevision(input, privateTurn)).toBe(speechRevision(direct, privateTurn));
  expect(speechRevision(input, privateTurn)).toBe(speechRevision({...input,chat:[message]}, privateTurn));
  expect(speechRevision(input, publicTurn)).not.toBe(speechRevision({...input,chat:[message]}, publicTurn));
  expect(speechRevision(input, privateTurn)).not.toBe(speechRevision({...input,chat:[{...message,senderId:'c',recipientId:'a'}]}, privateTurn));
});
