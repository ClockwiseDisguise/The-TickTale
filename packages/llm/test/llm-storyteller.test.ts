import { describe, expect, it, vi } from 'vitest';
import type { StorytellerQuestion } from '@ticktale/core';
import {
  createLlmStoryteller,
  LlmStorytellerError,
  type ChatFetch,
  type ChatHttpResponse,
  type LlmModelCredential,
} from '../src/index.js';

interface Call {
  readonly model: string;
  readonly messages: readonly { readonly role: string; readonly content: string }[];
  readonly thinking?: { readonly type: string };
  readonly max_tokens?: number;
}

function completion(value: string): ChatHttpResponse {
  return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: value } }] }) };
}

function recorder(...responses: readonly (ChatHttpResponse | Error)[]): {
  readonly fetch: ChatFetch;
  readonly calls: readonly Call[];
} {
  const calls: Call[] = [];
  let index = 0;
  return {
    calls,
    fetch: async (_url, init) => {
      const body = JSON.parse(init.body) as Call;
      calls.push(body);
      const next = responses[Math.min(index, responses.length - 1)];
      index += 1;
      if (next instanceof Error) throw next;
      return next!;
    },
  };
}

const credentials: readonly LlmModelCredential[] = [
  { baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash', apiKey: 'key-1',
    capabilities: { thinking: true, reasoningEfforts: ['low', 'high', 'max'] } },
  { baseUrl: 'https://example.test/v1', model: 'backup', apiKey: 'key-2' },
];

const alignment: StorytellerQuestion = { type: 'chooseAlignment', prompt: '选择阵营' };

const playerChoice: StorytellerQuestion = {
  type: 'choosePlayer',
  prompt: '选择一名玩家',
  candidates: [{ seat: 1, alive: true }, { seat: 2, alive: true }],
  count: { min: 1, max: 1 },
};

describe('LLM storyteller provider', () => {
  it.each([
    { name: 'default non-thinking budget permits a 25-second decision', delay: 25_000, thinking: 'disabled' as const, timeoutMs: undefined, thinkingTimeoutMs: undefined, totalBudgetMs: undefined, abortAt: undefined },
    { name: 'default thinking budget permits a 40-second decision', delay: 40_000, thinking: 'enabled' as const, timeoutMs: undefined, thinkingTimeoutMs: undefined, totalBudgetMs: undefined, abortAt: undefined },
    { name: 'explicit timeout stops the request', delay: 15_827, thinking: 'enabled' as const, timeoutMs: 12_000, thinkingTimeoutMs: undefined, totalBudgetMs: undefined, abortAt: 12_000 },
    { name: 'explicit thinkingTimeoutMs overrides MIN_TIMEOUT_MS_WITH_THINKING', delay: 50_000, thinking: 'enabled' as const, timeoutMs: 12_000, thinkingTimeoutMs: 55_000, totalBudgetMs: undefined, abortAt: undefined },
    { name: 'explicit totalBudgetMs caps a longer explicit timeout', delay: 30_100, thinking: 'enabled' as const, timeoutMs: 60_000, thinkingTimeoutMs: undefined, totalBudgetMs: 30_000, abortAt: 30_000 },
  ])('$name', async ({ delay, thinking, timeoutMs, thinkingTimeoutMs, totalBudgetMs, abortAt }) => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    try {
      const aborted: number[] = [];
      const provider = createLlmStoryteller({ timeoutMs, thinkingTimeoutMs, totalBudgetMs, thinking, loadCredentials: async () => [credentials[0]!],
        fetch: (_url, init) => new Promise((resolve, reject) => {
          const response = setTimeout(() => resolve(completion('{"answer":"good"}')), delay);
          init.signal.addEventListener?.('abort', () => {
            aborted.push(Date.now());
            clearTimeout(response);
            reject(new Error('Request was aborted'));
          });
        }),
      });
      const result = provider.decide(alignment).catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(Math.max(delay, abortAt ?? 0));
      if (abortAt === undefined) {
        expect(aborted).toEqual([]);
        expect(await result).toBe('good');
      } else {
        expect(aborted).toEqual([abortAt]);
        expect(await result).toBeInstanceOf(LlmStorytellerError);
      }
    } finally { vi.useRealTimers(); }
  });
  it('adapts its default output budget to the live preset maximum', async () => {
    const fake = recorder(completion('{"answer":"good"}'));
    const provider = createLlmStoryteller({ fetch: fake.fetch, loadCredentials: async () => [{
      baseUrl: 'https://proxy.test/chat/completions', model: 'alias', apiKey: 'k', reasoningEffort: 'low',
      capabilities: { thinking: true, reasoningEfforts: ['low'], maxOutputTokens: 800 },
    }] });
    await expect(provider.decide(alignment)).resolves.toBe('good');
    expect(fake.calls[0]).toMatchObject({ max_tokens: 800, reasoning_effort: 'low' });
  });

  it('uses per-entry generation settings on the initial request and format repair', async () => {
    const fake = recorder(completion('not JSON'), completion('{"answer":"good"}'));
    const provider = createLlmStoryteller({ fetch: fake.fetch, loadCredentials: async () => [{
      baseUrl: 'https://api.deepseek.com/chat/completions', model: 'deepseek-flash', apiKey: 'k',
      thinking: 'enabled', reasoningEffort: 'low', maxTokens: 2048,
      capabilities: { thinking: true, reasoningEfforts: ['low'] },
    }] });
    await expect(provider.decide(alignment)).resolves.toBe('good');
    expect(fake.calls).toHaveLength(2);
    for (const call of fake.calls) expect(call).toMatchObject({ max_tokens: 2048, reasoning_effort: 'low' });
  });

  it('answers explicit fixed forms without credentials, context or HTTP at the package entry point', async () => {
    const forbidden = () => { throw new Error('fixed answer performed an external read'); };
    const metrics: unknown[] = [];
    const provider = createLlmStoryteller({ loadCredentials: forbidden, context: forbidden, fetch: forbidden, onRequest: forbidden,
      now: () => 10, onCall: metric => metrics.push(metric) });
    const question: StorytellerQuestion = { type: 'freeform', prompt: 'confirm', form: { type: 'confirmation' },
      schema: { parse: value => value } };
    await expect(provider.decide(question)).resolves.toEqual({ confirmed: true });
    expect(metrics).toEqual([{ route: 'fixed', questionType: 'freeform', outcome: 'success', attempts: 0,
      requests: 0, inputChars: 0, durationMs: 0 }]);
  });

  it('honors cancellation before returning a fixed answer', async () => {
    const provider = createLlmStoryteller({ loadCredentials: async () => [], signal: { aborted: true } });
    await expect(provider.decide({ type: 'freeform', prompt: 'confirm', form: { type: 'confirmation' },
      schema: { parse: value => value } })).rejects.toMatchObject({ reason: 'cancelled', requests: 0 });
  });

  it('sends the storyteller prompt and returns the parsed answer', async () => {
    const { fetch, calls } = recorder(completion('{"answer":"evil"}'));
    const provider = createLlmStoryteller({ loadCredentials: async () => credentials, fetch });

    await expect(provider.decide(alignment)).resolves.toBe('evil');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.model).toBe('deepseek-flash');
    expect(calls[0]!.messages[0]!.role).toBe('system');
    expect(calls[0]!.messages[1]!.role).toBe('user');
    expect(calls[0]!.messages[1]!.content).toContain('选择阵营');
  });

  it('includes the injected prompt context and optional thinking mode', async () => {
    const { fetch, calls } = recorder(completion('{"answer":"evil"}'));
    const provider = createLlmStoryteller({
      loadCredentials: async () => credentials,
      fetch,
      thinking: 'disabled',
      context: () => ({ phase: 'night', night: 2 }),
    });

    await expect(provider.decide(alignment)).resolves.toBe('evil');
    expect(calls[0]!.messages[1]!.content).toContain('"phase":"night"');
    expect(calls[0]!.thinking).toEqual({ type: 'disabled' });
  });

  it('uses the credential thinking mode and lets the provider option override it', async () => {
    const perCredential = [
      { ...credentials[0]!, thinking: 'enabled' as const },
      credentials[1]!,
    ];

    const fromCredential = recorder(completion('{"answer":"evil"}'));
    await createLlmStoryteller({ loadCredentials: async () => perCredential, fetch: fromCredential.fetch })
      .decide(alignment);
    expect(fromCredential.calls[0]!.thinking).toEqual({ type: 'enabled' });
    expect(fromCredential.calls[0]!.max_tokens).toBe(4_096);

    const overridden = recorder(completion('{"answer":"evil"}'));
    await createLlmStoryteller({
      loadCredentials: async () => perCredential, fetch: overridden.fetch, thinking: 'disabled',
    }).decide(alignment);
    expect(overridden.calls[0]!.thinking).toEqual({ type: 'disabled' });
    expect(overridden.calls[0]!.max_tokens).toBe(1_024);
  });

  it('awaits prompt context before loading credentials or requesting the model', async () => {
    let release!: (context: { day: number }) => void;
    const context = new Promise<{ day: number }>(resolve => { release = resolve; });
    const loadCredentials = vi.fn(async () => credentials);
    const { fetch, calls } = recorder(completion('{"answer":"good"}'));
    const provider = createLlmStoryteller({ context: () => context, loadCredentials, fetch });

    const pending = provider.decide(alignment);
    expect(loadCredentials).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);
    release({ day: 2 });
    await expect(pending).resolves.toBe('good');
    expect(calls[0]!.messages[1]!.content).toContain('"day":2');
  });

  it('cancels even if the asynchronous context loader is still pending', async () => {
    const controller = new AbortController();
    let release!: (context: { day: number }) => void;
    const context = vi.fn(() => new Promise<{ day: number }>(resolve => { release = resolve; }));
    const loadCredentials = vi.fn(async () => credentials);
    const { fetch, calls } = recorder(completion('{"answer":"good"}'));
    const provider = createLlmStoryteller({ context, signal: controller.signal, loadCredentials, fetch });
    const pending = provider.decide(alignment);
    const cancelled = expect(pending).rejects.toMatchObject({ reason: 'cancelled', requests: 0 });

    expect(context).toHaveBeenCalledOnce();
    controller.abort();
    await cancelled;
    release({ day: 2 });
    await Promise.resolve();
    expect(loadCredentials).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);
  });

  it('includes a pending context load in the total decision deadline', async () => {
    vi.useFakeTimers();
    try {
      const loadCredentials = vi.fn(async () => credentials);
      const { fetch, calls } = recorder(completion('{"answer":"good"}'));
      const provider = createLlmStoryteller({ context: () => new Promise(() => {}),
        loadCredentials, fetch, totalBudgetMs: 10 });
      const pending = provider.decide(alignment).catch((error: unknown) => error);

      await vi.advanceTimersByTimeAsync(10);
      expect(await pending).toMatchObject({ reason: 'timeout', requests: 0 });
      expect(loadCredentials).not.toHaveBeenCalled();
      expect(calls).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('spends one deadline across context and credential loading', async () => {
    vi.useFakeTimers();
    try {
      const loadCredentials = vi.fn(() => new Promise<readonly LlmModelCredential[]>(resolve =>
        setTimeout(() => resolve(credentials), 6)));
      const { fetch, calls } = recorder(completion('{"answer":"good"}'));
      const provider = createLlmStoryteller({ context: () => new Promise<{ day: number }>(resolve =>
        setTimeout(() => resolve({ day: 1 }), 6)), loadCredentials, fetch, totalBudgetMs: 10 });
      const pending = provider.decide(alignment).catch((error: unknown) => error);

      await vi.advanceTimersByTimeAsync(10);
      expect(await pending).toMatchObject({ reason: 'timeout', requests: 0 });
      expect(loadCredentials).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(2);
      expect(calls).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('captures per-question context before credential waits and reuses it after external mutation', async () => {
    const context = { day: 1, publicFacts: ['before'] };
    const calls: Call[] = [];
    const provider = createLlmStoryteller({
      loadCredentials: async () => { context.day = 9; context.publicFacts[0] = 'during credential wait'; return credentials; },
      context: received => { expect(received).toBe(alignment); return context; },
      fetch: async (_url, init) => {
        calls.push(JSON.parse(init.body) as Call);
        context.day = 99; context.publicFacts[0] = 'during request';
        return completion(calls.length === 1 ? 'broken' : '{"answer":"good"}');
      },
    });
    await expect(provider.decide(alignment)).resolves.toBe('good');
    expect(calls[0]!.messages[1]!.content).toContain('"day":1');
    expect(calls[1]!.messages[1]!.content).toBe(calls[0]!.messages[1]!.content);
  });

  it('captures synchronous context before returning control to the caller', async () => {
    const context = { day: 1 };
    const { fetch, calls } = recorder(completion('{"answer":"good"}'));
    const provider = createLlmStoryteller({ context: () => context, loadCredentials: async () => credentials, fetch });
    const pending = provider.decide(alignment);
    context.day = 2;

    await expect(pending).resolves.toBe('good');
    expect(calls[0]!.messages[1]!.content).toContain('"day":1');
  });

  it('reports only sanitized numeric call metrics for repair success and credential failure', async () => {
    const metrics: unknown[] = [];
    const { fetch } = recorder(completion('broken'), completion('{"answer":"good"}'));
    const provider = createLlmStoryteller({ loadCredentials: async () => credentials, fetch,
      onCall: metric => { metrics.push(metric); }, now: () => 100 });
    await provider.decide(alignment);
    const empty = createLlmStoryteller({ loadCredentials: async () => [], onCall: metric => { metrics.push(metric); }, now: () => 100 });
    await expect(empty.decide(alignment)).rejects.toMatchObject({ reason: 'no-credentials' });
    expect(metrics).toEqual([
      { route: 'model', questionType: 'chooseAlignment', outcome: 'success', attempts: 1, requests: 2, durationMs: 0, inputChars: expect.any(Number) },
      { route: 'model', questionType: 'chooseAlignment', outcome: 'no-credentials', attempts: 0, requests: 0, durationMs: 0, inputChars: expect.any(Number) },
    ]);
    expect(JSON.stringify(metrics)).not.toContain('key-');
  });

  it('repairs an unparsable answer once before falling back', async () => {
    const { fetch, calls } = recorder(completion('not json'), completion('{"answer":"good"}'));
    const provider = createLlmStoryteller({ loadCredentials: async () => credentials, fetch });

    await expect(provider.decide(alignment)).resolves.toBe('good');
    expect(calls).toHaveLength(2);
    expect(calls[1]!.messages).toHaveLength(4);
    expect(calls[1]!.messages[2]).toEqual({ role: 'assistant', content: 'not json' });
    expect(calls[1]!.messages[3]!.content).toContain('上一次回答无法解析');
  });

  it('falls back to the next credential after an HTTP failure', async () => {
    const { fetch, calls } = recorder(
      { ok: false, status: 500, json: async () => ({}) },
      completion('{"answer":"evil"}'),
    );
    const provider = createLlmStoryteller({ loadCredentials: async () => credentials, fetch });

    await expect(provider.decide(alignment)).resolves.toBe('evil');
    expect(calls.map((call) => call.model)).toEqual(['deepseek-flash', 'backup']);
  });

  it('stops immediately when the caller aborts instead of trying the next credential', async () => {
    const { fetch, calls } = recorder(completion('{"answer":"evil"}'));
    const provider = createLlmStoryteller({
      loadCredentials: async () => credentials,
      fetch,
      signal: { aborted: true },
    });

    const error = await provider.decide(alignment).catch((failure: unknown) => failure);
    expect(error).toBeInstanceOf(LlmStorytellerError);
    expect((error as LlmStorytellerError).reason).toBe('cancelled');
    expect((error as LlmStorytellerError).requests).toBe(0);
    expect(calls).toHaveLength(0);
  });

  it('treats an abort during a request as cancellation, not as a reason to fall back', async () => {
    const controller = { aborted: false };
    const fetch: ChatFetch = async () => {
      controller.aborted = true;
      throw new Error('aborted');
    };
    const provider = createLlmStoryteller({
      loadCredentials: async () => credentials,
      fetch,
      signal: controller,
    });

    const error = await provider.decide(alignment).catch((failure: unknown) => failure);
    expect(error).toBeInstanceOf(LlmStorytellerError);
    expect((error as LlmStorytellerError).reason).toBe('cancelled');
    expect((error as LlmStorytellerError).attempts).toBe(1);
  });

  it('returns the schema-parsed freeform answer', async () => {
    const question: StorytellerQuestion = {
      type: 'freeform',
      prompt: '返回数量',
      schema: {
        parse(value: unknown) {
          if (typeof value !== 'number') throw new Error('expected a number');
          return { count: value };
        },
      },
    };
    const { fetch } = recorder(completion('{"answer":3}'));
    const provider = createLlmStoryteller({ loadCredentials: async () => credentials, fetch });

    await expect(provider.decide(question)).resolves.toEqual({ count: 3 });
  });

  it('normalizes a role id to the candidate role object', async () => {
    const question: StorytellerQuestion = {
      type: 'chooseRole',
      prompt: '选择角色',
      candidates: [
        { id: 'empath', name: '共情者', team: 'townsfolk' },
        { id: 'imp', name: '小恶魔', team: 'demon' },
      ],
    };
    const { fetch } = recorder(completion('{"answer":"imp"}'));
    const provider = createLlmStoryteller({ loadCredentials: async () => credentials, fetch });

    await expect(provider.decide(question)).resolves
      .toEqual({ id: 'imp', name: '小恶魔', team: 'demon' });
  });

  it('repairs an answer that fails the question shape', async () => {
    const { fetch, calls } = recorder(completion('{"answer":[99]}'), completion('{"answer":[1]}'));
    const provider = createLlmStoryteller({ loadCredentials: async () => credentials, fetch });

    await expect(provider.decide(playerChoice)).resolves.toEqual([{ seat: 1, alive: true }]);
    expect(calls).toHaveLength(2);
    expect(calls[1]!.messages[3]!.content).toContain('seat 99 不在 candidates 中');
  });

  it('repairs a disallowed intermediate count before returning an optional pair', async () => {
    const { fetch, calls } = recorder(completion('{"answer":[1]}'), completion('{"answer":[1,2]}'));
    const provider = createLlmStoryteller({ loadCredentials: async () => credentials, fetch });
    await expect(provider.decide({ ...playerChoice, count: { min: 0, max: 2, allowedCounts: [0, 2] } }))
      .resolves.toEqual(playerChoice.candidates);
    expect(calls).toHaveLength(2);
  });

  it('repairs an invalid registration team even when allowed is empty', async () => {
    const question: StorytellerQuestion = {
      type: 'registerPlayer',
      prompt: '登记玩家',
      player: { seat: 1, alive: true },
      allowed: [],
    };
    const { fetch, calls } = recorder(
      completion('{"answer":{"team":"wizard"}}'),
      completion('{"answer":{"team":"minion"}}'),
    );
    const provider = createLlmStoryteller({ loadCredentials: async () => credentials, fetch });

    await expect(provider.decide(question)).resolves.toEqual({ team: 'minion' });
    expect(calls).toHaveLength(2);
    expect(calls[1]!.messages[3]!.content).toContain('team 必须是合法的队伍');
  });

  it('fails after every credential and repair attempt is exhausted', async () => {
    const { fetch, calls } = recorder(completion('not json'));
    const provider = createLlmStoryteller({ loadCredentials: async () => credentials, fetch });

    const error = await provider.decide(alignment).catch((failure: unknown) => failure);
    expect(error).toBeInstanceOf(LlmStorytellerError);
    expect((error as LlmStorytellerError).reason).toBe('failed');
    expect((error as LlmStorytellerError).attempts).toBe(2);
    expect((error as LlmStorytellerError).requests).toBe(4);
    expect(calls).toHaveLength(4);
  });

  it('stops when the decision budget is exhausted', async () => {
    let clock = 0;
    const fetch: ChatFetch = async () => {
      clock += 100;
      throw new Error('network down');
    };
    const provider = createLlmStoryteller({
      loadCredentials: async () => credentials,
      fetch,
      now: () => clock,
      totalBudgetMs: 10,
    });

    const error = await provider.decide(alignment).catch((failure: unknown) => failure);
    expect(error).toBeInstanceOf(LlmStorytellerError);
    expect((error as LlmStorytellerError).reason).toBe('timeout');
    expect((error as LlmStorytellerError).requests).toBe(1);
  });

  it('fails early when no credential can be used', async () => {
    const provider = createLlmStoryteller({
      loadCredentials: async () => [{ baseUrl: 'https://api.deepseek.com', model: 'm', apiKey: '' }],
      fetch: recorder(completion('{"answer":"good"}')).fetch,
    });
    const error = await provider.decide(alignment).catch((failure: unknown) => failure);
    expect(error).toBeInstanceOf(LlmStorytellerError);
    expect((error as LlmStorytellerError).reason).toBe('no-credentials');
    expect((error as LlmStorytellerError).attempts).toBe(0);
  });

  it('trims credentials and ignores entries that are only whitespace', async () => {
    const { fetch, calls } = recorder(completion('{"answer":"evil"}'));
    const provider = createLlmStoryteller({
      loadCredentials: async () => [
        { baseUrl: '  ', model: 'm', apiKey: 'k' },
        { baseUrl: ' https://api.deepseek.com ', model: ' backup ', apiKey: ' key-2 ' },
      ],
      fetch,
    });

    await expect(provider.decide(alignment)).resolves.toBe('evil');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.model).toBe('backup');
  });

  it('wraps credential loading failures for the control plane', async () => {
    const provider = createLlmStoryteller({
      loadCredentials: async () => { throw new Error('decrypt failed'); },
      fetch: recorder(completion('{"answer":"good"}')).fetch,
    });

    const error = await provider.decide(alignment).catch((failure: unknown) => failure);
    expect(error).toBeInstanceOf(LlmStorytellerError);
    expect((error as LlmStorytellerError).reason).toBe('unavailable');
    expect((error as LlmStorytellerError).message).toContain('decrypt failed');
  });

  it('wraps question preparation failures for the control plane', async () => {
    const { fetch, calls } = recorder(completion('{"answer":"evil"}'));
    const provider = createLlmStoryteller({
      loadCredentials: async () => credentials,
      fetch,
      context: () => { throw new Error('context exploded'); },
    });

    const error = await provider.decide(alignment).catch((failure: unknown) => failure);
    expect(error).toBeInstanceOf(LlmStorytellerError);
    expect((error as LlmStorytellerError).reason).toBe('failed');
    expect((error as LlmStorytellerError).message).toContain('context exploded');
    expect(calls).toHaveLength(0);
  });

  it('validates factory options at construction time', () => {
    expect(() => createLlmStoryteller({ loadCredentials: async () => credentials, totalBudgetMs: 0 }))
      .toThrow(RangeError);
    expect(() => createLlmStoryteller({ loadCredentials: async () => credentials, maxTokens: 0 }))
      .toThrow(RangeError);
    expect(() => createLlmStoryteller({ loadCredentials: async () => credentials, temperature: 2.5 }))
      .toThrow(RangeError);
  });
});

it('observes storyteller repairs and fallback without changing adjudication', async () => {
  const infos: unknown[] = [], receipts: unknown[] = [];
  let index = 0;
  const provider = createLlmStoryteller({ loadCredentials: async () => credentials,
    onRequest: info => { infos.push(info); return receipt => { receipts.push(receipt); throw new Error('observer'); }; },
    fetch: async () => { index++; return completion(index < 3 ? 'invalid' : '{"answer":"good"}'); } });
  await expect(provider.decide(alignment)).resolves.toBe('good');
  expect(infos).toEqual([
    { model: 'deepseek-flash', task: 'storyteller', attempt: 'initial' },
    { model: 'deepseek-flash', task: 'storyteller', attempt: 'repair' },
    { model: 'backup', task: 'storyteller', attempt: 'fallback' },
  ]);
  expect(receipts).toEqual(Array.from({ length: 3 }, () => ({ usage: null, durationMs: expect.any(Number) })));
});

it('keeps concurrent logical decisions isolated through parse failure, repair and fallback', async () => {
  let next = 0;
  const events: { id: string; attempt: string; role?: string | null; status?: string; result?: unknown }[] = [];
  const counts = new Map<string, number>();
  const provider = createLlmStoryteller({ loadCredentials: async () => credentials,
    traceRequestId: () => 'decision-' + ++next, context: { day: 4 },
    onTrace(info) {
      const row = { id: info.requestId, role: info.roleId, attempt: info.attempt };
      events.push(row);
      return { complete() {}, parsed(outcome) { Object.assign(row, outcome); } };
    }, fetch: async (_url, init) => {
      const second = init.body.includes('second-question');
      const key = second ? 'second' : 'first';
      const count = (counts.get(key) ?? 0) + 1;
      counts.set(key, count);
      return completion(second ? '{"answer":"good"}' : count < 3 ? '{"answer":"invalid"}' : '{"answer":"evil"}');
    } });
  const values = await Promise.all([provider.decide({ ...alignment, prompt: 'first-question', roleId: 'imp' }),
    provider.decide({ ...alignment, prompt: 'second-question', roleId: 'empath' })]);
  expect(values).toEqual(['evil', 'good']);
  expect(events.filter(row => row.id === 'decision-1')).toEqual([
    { id: 'decision-1', role: 'imp', attempt: 'initial', status: 'failed' },
    { id: 'decision-1', role: 'imp', attempt: 'repair', status: 'failed' },
    { id: 'decision-1', role: 'imp', attempt: 'fallback', status: 'succeeded', result: 'evil' },
  ]);
  expect(events.filter(row => row.id === 'decision-2')).toEqual([
    { id: 'decision-2', role: 'empath', attempt: 'initial', status: 'succeeded', result: 'good' },
  ]);
});
