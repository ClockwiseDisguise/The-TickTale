import { expect, it, vi } from 'vitest';
import type { AccountId, StorytellerQuestion } from '@ticktale/core';
import type { AiTrialService, TrialReservationInput } from '@ticktale/accounts';
import { observeModelRequest, requestChatCompletion, type ChatFetch } from '@ticktale/llm/client';
import type { AccountServices } from '../../src/application/accounts/services.js';
import { createOwnerAiCredentials } from '../../src/application/ai-player/runtime/owner-ai-credentials.js';
import { createRoomGameUsage } from '../../src/application/rooms/room-game-usage.js';
import { createRoomLlmStoryteller } from '../../src/application/storyteller/room-llm-storyteller.js';

const ownerId = 'owner' as AccountId;
const credentials = [{ apiKey: 'test', model: 'model', baseUrl: 'https://model.example/v1' }];
const reply = (content = 'ok') => Response.json({
  choices: [{ message: { content } }], usage: { prompt_tokens: 20, completion_tokens: 5, prompt_cache_hit_tokens: 3 },
});

function setup() {
  const fetch = vi.fn<ChatFetch>(async () => reply());
  const reserve = vi.fn<AiTrialService['reserve']>(async () => true);
  const dispatch = vi.fn<AiTrialService['dispatch']>(async () => true);
  const cancel = vi.fn<AiTrialService['cancel']>(async () => {});
  const settle = vi.fn<AiTrialService['settle']>(async () => {});
  const resolveTrialCredentialForAccount = vi.fn(async (_ownerId: AccountId, options: { aiSeatCount: number }) => ({
    source: 'trial', credentials,
    reservation: { accountId: ownerId, configVersion: 1, presetId: 'p', presetRevision: 1, periodKey: '2026-12-26',
      aiSeatCount: options.aiSeatCount, hasPersonalCredentials: true },
  }));
  const services = {
    aiSettings: { credentials: async () => credentials },
    aiTrial: { resolveTrialCredentialForAccount, reserve, dispatch, cancel, settle },
  } as unknown as AccountServices;
  const report = vi.fn();
  const usage = createRoomGameUsage('r', 'g', report);
  const error = vi.fn();
  const owner = createOwnerAiCredentials({ services, ownerId, fetch, aiSeatCount: 3,
    trackSettlement: usage.trackSettlement, logger: { error } });
  const release = vi.fn();
  const gate = owner.wrapReserveAttempt(() => release);
  const observe = owner.wrapOnRequest(usage.observe('bot', 1));
  const call = (beforeDispatch?: () => void) => owner.run(async () => {
    const [credential] = await owner.loadCredentials();
    return requestChatCompletion({ ...credential!, messages: [{ role: 'user', content: 'hello' }],
      fetch: owner.fetch, beforeDispatch, reserveAttempt: (weight, signal) => gate('vote', 'r', weight, signal),
      ...observeModelRequest(observe, { task: 'vote', attempt: 'initial', model: 'model' }),
    });
  });
  return { owner, call, services, reserve, dispatch, cancel, settle, report, usage, error, release, fetch };
}

it('并发争用最后一次额度，资格查询不扣费，仅一个请求到达网络', async () => {
  const f = setup();
  await f.owner.loadCredentials();
  expect(f.reserve).not.toHaveBeenCalled();
  f.reserve.mockResolvedValueOnce(true).mockResolvedValue(false);
  const results = await Promise.allSettled([f.call(), f.call()]);
  expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
  expect(results.find(result => result.status === 'rejected')).toMatchObject({ reason: { reason: 'budget' } });
  expect(f.dispatch).toHaveBeenCalledOnce();
  expect(f.fetch).toHaveBeenCalledOnce();
  expect(f.release).toHaveBeenCalledWith('unused');
  const input = f.reserve.mock.calls[0]![0];
  expect(input.aiSeatCount).toBe(3);
  expect(f.settle).toHaveBeenCalledWith(input.attemptId, { inputTokens: 20, outputTokens: 5, cachedTokens: 3 });
  await f.usage.finish('shutdown');
  expect(f.report).toHaveBeenCalledWith(expect.objectContaining({ requests: 1, receipts: 1 }));
});

it('预占后本地校验失败只退未发送的请求，派发被拒绝时不会进入发送器', async () => {
  const f = setup();
  await expect(f.call(() => { throw new Error('expired'); })).rejects.toThrow();
  expect(f.dispatch).not.toHaveBeenCalled();
  expect(f.cancel).toHaveBeenCalledWith(f.reserve.mock.calls[0]![0].attemptId);
  f.dispatch.mockResolvedValueOnce(false);
  await expect(f.call()).rejects.toThrow();
  expect(f.release).toHaveBeenLastCalledWith('unused');
  expect(f.fetch).not.toHaveBeenCalled();
  expect(f.settle).not.toHaveBeenCalled();
  await f.usage.finish('restart');
  expect(f.report).toHaveBeenCalledWith(expect.objectContaining({ requests: 0 }));
});

it('发送结果不明不退款，结算失败只重试账本且退役等待结算', async () => {
  const f = setup();
  let resume!: () => void;
  const retry = new Promise<void>(resolve => { resume = resolve; });
  f.fetch.mockRejectedValueOnce(new Error('lost'));
  f.settle.mockRejectedValueOnce(new Error('sql with secret')).mockReturnValueOnce(retry);
  const result = expect(f.call()).rejects.toMatchObject({ reason: 'network' });
  await vi.waitFor(() => expect(f.settle).toHaveBeenCalledTimes(2));
  const drained = f.usage.finish('finished');
  expect(f.report).not.toHaveBeenCalled();
  resume();
  await Promise.all([result, drained]);
  expect(f.cancel).not.toHaveBeenCalled();
  expect(f.settle.mock.calls[0]).toEqual(f.settle.mock.calls[1]);
  expect(f.fetch).toHaveBeenCalledOnce();
  expect(f.error).toHaveBeenCalledOnce();
  expect(JSON.stringify(f.error.mock.calls)).not.toContain('secret');
  expect(f.report).toHaveBeenCalledOnce();
});

it('并发取得个人凭据不会改变另一个调用的试用来源', async () => {
  const f = setup();
  let resume!: (allow: boolean) => void;
  f.reserve.mockReturnValueOnce(new Promise(resolve => { resume = resolve; }));
  const trial = f.call();
  await vi.waitFor(() => expect(f.reserve).toHaveBeenCalledOnce());
  vi.mocked(f.services.aiTrial.resolveTrialCredentialForAccount).mockResolvedValueOnce({ source: 'personal', credentials: [] });
  await f.call();
  expect(f.settle).not.toHaveBeenCalled();
  resume(true);
  await trial;
  expect(f.fetch).toHaveBeenCalledTimes(2);
  expect(f.reserve).toHaveBeenCalledOnce();
  expect(f.settle).toHaveBeenCalledOnce();
});

it('说书人首次与修复请求独立预占，修复被拒绝时不再联网', async () => {
  for (const allowed of [true, false]) {
    const f = setup();
    f.reserve.mockResolvedValueOnce(true).mockResolvedValueOnce(allowed);
    f.fetch.mockResolvedValueOnce(reply('bad')).mockResolvedValueOnce(reply('{"answer":"good"}'));
    const storyteller = createRoomLlmStoryteller({
      ownerId, services: f.services, fetch: f.fetch, aiSeatCount: 4, trackSettlement: f.usage.trackSettlement,
      getSnapshot: () => ({ gameId: 'g', phase: 'night', day: 1, players: [], scriptRoles: [], journal: [], releasedJournalSeqs: [] }),
    });
    const question: StorytellerQuestion = { type: 'chooseAlignment', prompt: 'choose', actorSeat: 2, roleId: 'investigator' };
    const answer = storyteller.decide(question);
    if (allowed) await expect(answer).resolves.toBe('good');
    else await expect(answer).rejects.toThrow();
    const attempts = f.reserve.mock.calls.map(([attempt]) => attempt);
    expect(new Set(attempts.map(a => a.attemptId)).size).toBe(2);
    expect(attempts.every((a: TrialReservationInput) => a.aiSeatCount === 4)).toBe(true);
    expect(f.fetch).toHaveBeenCalledTimes(allowed ? 2 : 1);
    expect(f.settle).toHaveBeenCalledTimes(allowed ? 2 : 1);
    await f.usage.finish('shutdown');
  }
});
