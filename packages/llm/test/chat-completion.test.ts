import { describe, expect, it, vi } from 'vitest';
import {
  ChatCompletionError,
  requestChatCompletion,
  testModelConnection,
  type ChatFetch,
  type ChatFetchInit,
  type ChatHttpResponse,
} from '@ticktale/llm/client';

interface Call {
  readonly url: string;
  readonly init: ChatFetchInit;
}
const declaredCapabilities = { thinking: true, reasoningEfforts: ['low', 'high', 'max'] as const };

function recorder(...responses: readonly (ChatHttpResponse | Error)[]): {
  readonly fetch: ChatFetch;
  readonly calls: readonly Call[];
} {
  const calls: Call[] = [];
  let index = 0;
  return {
    calls,
    fetch: async (url, init) => {
      calls.push({ url, init });
      const next = responses[Math.min(index, responses.length - 1)];
      index += 1;
      if (next instanceof Error) throw next;
      return next!;
    },
  };
}

function content(value: string): ChatHttpResponse {
  return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: value } }] }) };
}

describe('OpenAI-compatible chat completion client', () => {
  it('uses declared preset capabilities for a custom endpoint and arbitrary model alias', async () => {
    const { fetch, calls } = recorder(content('{"ok":true}'));
    await requestChatCompletion({ baseUrl: 'https://proxy.example/chat/completions', model: 'my-ds-alias', apiKey: 'k',
      messages: [], thinking: 'enabled', reasoningEffort: 'low', maxTokens: 1200,
      capabilities: { thinking: true, reasoningEfforts: ['low'], maxOutputTokens: 1500 }, fetch });
    expect(JSON.parse(calls[0]!.init.body)).toMatchObject({
      thinking: { type: 'enabled' }, reasoning_effort: 'low', max_tokens: 1200,
    });
  });

  it('does not infer vendor capabilities from an official hostname or model name', async () => {
    const { fetch, calls } = recorder(content('{"ok":true}'));
    await requestChatCompletion({ baseUrl: 'https://api.deepseek.com/chat/completions', model: 'deepseek-flash', apiKey: 'k',
      messages: [], thinking: 'enabled', reasoningEffort: 'low', fetch });
    expect(JSON.parse(calls[0]!.init.body)).not.toHaveProperty('thinking');
    expect(JSON.parse(calls[0]!.init.body)).not.toHaveProperty('reasoning_effort');
  });

  it('can send supported effort without sending an unsupported thinking extension', async () => {
    const { fetch, calls } = recorder(content('{"ok":true}'));
    await requestChatCompletion({ baseUrl: 'https://proxy.example/chat/completions', model: 'alias', apiKey: 'k',
      messages: [], thinking: 'disabled', reasoningEffort: 'low',
      capabilities: { thinking: false, reasoningEfforts: ['low'] }, fetch });
    expect(JSON.parse(calls[0]!.init.body)).toHaveProperty('reasoning_effort', 'low');
    expect(JSON.parse(calls[0]!.init.body)).not.toHaveProperty('thinking');
  });

  it('enforces the preset output limit before dispatching a request', async () => {
    const { fetch, calls } = recorder(content('{"ok":true}'));
    await expect(requestChatCompletion({ baseUrl: 'https://proxy.example/chat/completions', model: 'alias', apiKey: 'k',
      messages: [], maxTokens: 1200, capabilities: { thinking: false, reasoningEfforts: [], maxOutputTokens: 1000 }, fetch }))
      .rejects.toMatchObject({ reason: 'invalid-request' });
    expect(calls).toHaveLength(0);
  });

  it('adapts the default output budget to a smaller preset maximum', async () => {
    const { fetch, calls } = recorder(content('{"ok":true}'));
    await requestChatCompletion({ baseUrl: 'https://proxy.example/chat/completions', model: 'alias', apiKey: 'k',
      messages: [], capabilities: { thinking: false, reasoningEfforts: [], maxOutputTokens: 128 }, fetch });
    expect(JSON.parse(calls[0]!.init.body)).toHaveProperty('max_tokens', 128);
  });

  it('sends supported DeepSeek effort and preserves an explicit total output cap below the thinking default', async () => {
    const { fetch, calls } = recorder(content('{"ok":true}'));
    await requestChatCompletion({
      baseUrl: 'https://api.deepseek.com/chat/completions', apiKey: 'k', model: 'deepseek-flash',
      messages: [], thinking: 'enabled', reasoningEffort: 'low', maxTokens: 2048, fetch,
      capabilities: declaredCapabilities,
    });
    expect(JSON.parse(calls[0]!.init.body)).toMatchObject({
      thinking: { type: 'enabled' }, reasoning_effort: 'low', max_tokens: 2048,
    });
  });

  it.each([
    ['https://api.deepseek.com/chat/completions', 'deepseek-flash', 'disabled'],
    ['https://proxy.example/chat/completions', 'deepseek-flash', 'enabled'],
    ['https://api.deepseek.com/chat/completions', 'unknown-model', 'enabled'],
  ] as const)('omits unsupported or disabled effort for %s / %s / %s', async (baseUrl, model, thinking) => {
    const { fetch, calls } = recorder(content('{"ok":true}'));
    await requestChatCompletion({ baseUrl, apiKey: 'k', model, messages: [], thinking, reasoningEffort: 'low', fetch });
    expect(JSON.parse(calls[0]!.init.body)).not.toHaveProperty('reasoning_effort');
  });

  it('uses the configured cap and supported effort in connection tests', async () => {
    const { fetch, calls } = recorder(content('{"ok":true}'));
    await testModelConnection({
      baseUrl: 'https://api.deepseek.com/chat/completions', apiKey: 'k', model: 'deepseek-flash',
      thinking: 'enabled', reasoningEffort: 'low', maxTokens: 1500, fetch,
      capabilities: declaredCapabilities,
    });
    expect(JSON.parse(calls[0]!.init.body)).toMatchObject({ reasoning_effort: 'low', max_tokens: 1500 });
  });

  it('checks connectivity with a single short request and discards the response text', async () => {
    const { fetch, calls } = recorder(content('model output'));
    await expect(testModelConnection({
      baseUrl: 'https://example.test/chat/completions', apiKey: 'test-key', model: 'test-model', fetch,
    })).resolves.toBeUndefined();

    expect(calls).toHaveLength(1);
    expect(JSON.parse(calls[0]!.init.body)).toMatchObject({
      model: 'test-model', max_tokens: 256, temperature: 0, response_format: { type: 'json_object' },
    });
  });

  it('posts the configured body to the configured URL', async () => {
    const { fetch, calls } = recorder(content('{"answer":"good"}'));
    const result = await requestChatCompletion({
      baseUrl: 'https://api.deepseek.com/chat/completions',
      apiKey: 'test-key',
      model: 'deepseek-flash',
      messages: [{ role: 'user', content: 'Say hello.' }],
      maxTokens: 32,
      capabilities: declaredCapabilities,
      thinking: 'disabled',
      fetch,
    });

    expect(result).toBe('{"answer":"good"}');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://api.deepseek.com/chat/completions');
    expect(calls[0]!.init.method).toBe('POST');
    expect(calls[0]!.init.headers.Authorization).toBe('Bearer test-key');
    expect(calls[0]!.init.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(calls[0]!.init.body)).toEqual({
      model: 'deepseek-flash',
      messages: [{ role: 'user', content: 'Say hello.' }],
      max_tokens: 32,
      temperature: 0.7,
      thinking: { type: 'disabled' },
      stream: false,
      response_format: { type: 'json_object' },
    });
  });

  it('allows overriding temperature and sends to the exact configured URL', async () => {
    const { fetch, calls } = recorder(content('{"answer":true}'));
    await requestChatCompletion({
      baseUrl: 'https://example.test/v1/chat/completions', apiKey: 'k', model: 'm', messages: [], temperature: 1.1, fetch,
    });
    expect(calls[0]!.url).toBe('https://example.test/v1/chat/completions');
    expect(JSON.parse(calls[0]!.init.body).temperature).toBe(1.1);
    expect(JSON.parse(calls[0]!.init.body)).not.toHaveProperty('thinking');
  });

  it.each(['https://api.deepseek.com/v1/chat/completions', 'https://proxy.example/chat/completions', 'http://127.0.0.1:11434/v1'])('uses declared non-thinking defaults at %s without spending the short output budget on reasoning', async baseUrl => {
    await expect(requestChatCompletion({
      baseUrl, apiKey: 'test-key', model: 'custom-alias', messages: [], capabilities: declaredCapabilities,
      fetch: async (_url, init) => {
        const body = JSON.parse(init.body);
        const nonThinking = body.thinking?.type === 'disabled';
        return { ok: true, status: 200, json: async () => ({ choices: [{ finish_reason: nonThinking ? 'stop' : 'length',
          message: { content: nonThinking ? '{"answer":true}' : '', reasoning_content: nonThinking ? undefined : 'reasoning consumed the token budget' } }] }) };
      },
    })).resolves.toBe('{"answer":true}');
  });

  it('keeps explicitly supported thinking choices and omits undeclared extensions regardless of hostname', async () => {
    for (const input of [
      { baseUrl: 'https://api.deepseek.com/chat/completions', thinking: 'enabled' as const, capabilities: declaredCapabilities },
      { baseUrl: 'https://example.test/chat/completions' },
      { baseUrl: 'https://api.deepseek.com.example.test/chat/completions' },
    ]) {
      const { fetch, calls } = recorder(content('{"answer":true}'));
      await requestChatCompletion({ ...input, model: 'deepseek-flash', apiKey: 'test-key', messages: [], fetch });
      const body = JSON.parse(calls[0]!.init.body);
      if (input.thinking) expect(body.thinking).toEqual({ type: 'enabled' });
      else expect(body).not.toHaveProperty('thinking');
    }
  });

  it('defaults the thinking output budget and preserves explicit output caps', async () => {
    const enabled = recorder(content('{"answer":true}'));
    await requestChatCompletion({
      baseUrl: 'https://example.test/chat/completions', apiKey: 'k', model: 'm', messages: [],
      thinking: 'enabled', fetch: enabled.fetch,
      capabilities: declaredCapabilities,
    });
    expect(JSON.parse(enabled.calls[0]!.init.body)).toMatchObject({
      thinking: { type: 'enabled' }, max_tokens: 4096,
    });

    const roomy = recorder(content('{"answer":true}'));
    await requestChatCompletion({
      baseUrl: 'https://example.test/chat/completions', apiKey: 'k', model: 'm', messages: [],
      maxTokens: 8_192, thinking: 'enabled', fetch: roomy.fetch,
      capabilities: declaredCapabilities,
    });
    expect(JSON.parse(roomy.calls[0]!.init.body)).toMatchObject({ max_tokens: 8_192 });

    const disabled = recorder(content('{"answer":true}'));
    await requestChatCompletion({
      baseUrl: 'https://example.test/chat/completions', apiKey: 'k', model: 'm', messages: [],
      maxTokens: 64, thinking: 'disabled', fetch: disabled.fetch,
      capabilities: declaredCapabilities,
    });
    expect(JSON.parse(disabled.calls[0]!.init.body)).toMatchObject({
      thinking: { type: 'disabled' }, max_tokens: 64,
    });
  });

  it('reports HTTP failures without exposing the upstream body', async () => {
    const { fetch } = recorder({
      ok: false,
      status: 401,
      json: async () => ({ error: { message: 'secret upstream detail' } }),
    });
    const error = await requestChatCompletion({
      baseUrl: 'https://api.deepseek.com', apiKey: 'k', model: 'm', messages: [], fetch,
    }).catch((failure: unknown) => failure);

    expect(error).toBeInstanceOf(ChatCompletionError);
    expect((error as ChatCompletionError).reason).toBe('http');
    expect((error as ChatCompletionError).status).toBe(401);
    expect((error as Error).message).not.toContain('secret upstream detail');
  });

  it('rejects malformed responses', async () => {
    for (const payload of [null, {}, { choices: [] }, { choices: [{ message: {} }] }]) {
      const { fetch } = recorder({ ok: true, status: 200, json: async () => payload });
      await expect(requestChatCompletion({
        baseUrl: 'https://api.deepseek.com', apiKey: 'k', model: 'm', messages: [], fetch,
      })).rejects.toMatchObject({ reason: 'invalid-response' });
    }
  });

  it('aborts the request when the timeout expires', async () => {
    const receipts: unknown[] = [];
    const fetch: ChatFetch = (_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener?.('abort', () => reject(new Error('aborted')));
    });
    await expect(requestChatCompletion({
      baseUrl: 'https://api.deepseek.com', apiKey: 'k', model: 'm', messages: [], timeoutMs: 5, fetch, onRequestFinished: receipt => receipts.push(receipt),
    })).rejects.toMatchObject({ reason: 'timeout' });
    expect(receipts).toEqual([{ usage: null, durationMs: expect.any(Number) }]);
  });

  it.each(['timeout', 'aborted'] as const)('reports %s while waiting for a late reservation and refunds it', async reason => {
    vi.useFakeTimers();
    try {
      const external = new AbortController();
      const release = vi.fn(), onRequestStarted = vi.fn(), onRequestFinished = vi.fn();
      const transport = recorder(content('{}'));
      const result = requestChatCompletion({ baseUrl: 'https://fixture.invalid/chat', apiKey: 'k', model: 'm', messages: [],
        timeoutMs: reason === 'timeout' ? 5 : 100, signal: external.signal, fetch: transport.fetch, onRequestStarted, onRequestFinished,
        reserveAttempt: async () => { await new Promise(resolve => setTimeout(resolve, 30)); return release; },
      }).catch((failure: unknown) => failure);
      if (reason === 'aborted') external.abort();
      await vi.advanceTimersByTimeAsync(30);
      expect(await result).toMatchObject({ reason });
      expect(release.mock.calls).toEqual([['unused']]);
      expect(transport.calls).toHaveLength(0);
      expect(onRequestStarted).not.toHaveBeenCalled();
      expect(onRequestFinished).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });

  it('classifies a timeout while reading the body as timeout, not invalid-response', async () => {
    const fetch: ChatFetch = (_url, init) => Promise.resolve({
      ok: true,
      status: 200,
      json: () => new Promise((_resolve, reject) => {
        init.signal.addEventListener?.('abort', () => reject(new Error('aborted')));
      }),
    });
    await expect(requestChatCompletion({
      baseUrl: 'https://api.deepseek.com', apiKey: 'k', model: 'm', messages: [], timeoutMs: 5, fetch,
    })).rejects.toMatchObject({ reason: 'timeout' });
  });

  it('rejects invalid base urls and model parameters before calling out', async () => {
    const fetch: ChatFetch = async () => {
      throw new Error('must not be called');
    };
    await expect(requestChatCompletion({
      baseUrl: 'file:///etc/passwd', apiKey: 'k', model: 'm', messages: [], fetch,
    })).rejects.toMatchObject({ reason: 'invalid-request' });
    await expect(requestChatCompletion({
      baseUrl: 'https://api.deepseek.com', apiKey: '', model: 'm', messages: [], fetch,
    })).rejects.toMatchObject({ reason: 'invalid-request' });
    await expect(requestChatCompletion({
      baseUrl: 'https://api.deepseek.com', apiKey: 'k', model: 'm', messages: [], temperature: 2.1, fetch,
    })).rejects.toMatchObject({ reason: 'invalid-request' });
  });
});

it('observes usage before rejecting invalid content and isolates observer failures', async () => {
  const events: unknown[] = [];
  await expect(requestChatCompletion({ baseUrl: 'https://example.test', apiKey: 'key', model: 'm', messages: [],
    onRequestStarted: () => { events.push('start'); throw new Error('observer'); },
    onRequestFinished: receipt => { events.push(receipt); throw new Error('observer'); },
    fetch: async () => { events.push('fetch'); return { ok: true, status: 200,
      json: async () => ({ usage: { prompt_tokens: 120, completion_tokens: 8 }, choices: [] }) }; },
  })).rejects.toMatchObject({ reason: 'invalid-response' });
  expect(events).toEqual(['start', 'fetch', { usage: { inputTokens: 120, outputTokens: 8 }, durationMs: expect.any(Number) }]);
});

it.each([undefined, { prompt_tokens: -1, completion_tokens: 8 }, { prompt_tokens: 1.2, completion_tokens: 8 },
  { prompt_tokens: '120', completion_tokens: 8 }, { prompt_tokens: 120 }])('reports malformed usage as unknown %#', async usage => {
  const receipts: unknown[] = [];
  await requestChatCompletion({ baseUrl: 'https://example.test', apiKey: 'key', model: 'm', messages: [],
    onRequestFinished: receipt => receipts.push(receipt), fetch: async () => ({ ok: true, status: 200,
      json: async () => ({ usage, choices: [{ message: { content: 'answer' } }] }) }) });
  expect(receipts).toEqual([{ usage: null, durationMs: expect.any(Number) }]);
});

it.each([
  [{ prompt_tokens_details: { cached_tokens: 80 } }, 80],
  [{ prompt_cache_hit_tokens: 64 }, 64],
  [{ prompt_tokens_details: { cached_tokens: 0 } }, 0],
  [{ prompt_tokens_details: { cached_tokens: 121 } }, undefined],
  [{ prompt_cache_hit_tokens: -1 }, undefined],
])('retains valid cached input usage without inventing missing cache data %#', async (cache, expected) => {
  const receipts: unknown[] = [];
  await requestChatCompletion({ baseUrl: 'https://example.test', apiKey: 'key', model: 'm', messages: [],
    onRequestFinished: receipt => receipts.push(receipt), fetch: async () => ({ ok: true, status: 200,
      json: async () => ({ usage: { prompt_tokens: 120, completion_tokens: 8, ...cache }, choices: [{ message: { content: 'ok' } }] }) }) });
  expect(receipts).toEqual([{ durationMs: expect.any(Number), usage: { inputTokens: 120, outputTokens: 8,
    ...(expected === undefined ? {} : { cachedInputTokens: expected }) } }]);
});

it('accepts zero token counts and reports network failure once', async () => {
  const receipts: unknown[] = [];
  const request = { baseUrl: 'https://example.test', apiKey: 'key', model: 'm', messages: [],
    onRequestFinished: (receipt: unknown) => receipts.push(receipt) };
  await requestChatCompletion({ ...request, fetch: async () => ({ ok: true, status: 200,
    json: async () => ({ usage: { prompt_tokens: 0, completion_tokens: 0 }, choices: [{ message: { content: 'ok' } }] }) }) });
  await expect(requestChatCompletion({ ...request, fetch: async () => { throw new Error('network'); } })).rejects.toMatchObject({ reason: 'network' });
  expect(receipts).toEqual([{ usage: { inputTokens: 0, outputTokens: 0 }, durationMs: expect.any(Number) },
    { usage: null, durationMs: expect.any(Number) }]);
});

it('uses max_completion_tokens and omits temperature and thinking for OpenAI GPT-5/GPT-6 reasoning models', async () => {
  const bodies: Record<string, unknown>[] = [];
  await requestChatCompletion({
    baseUrl: 'https://api.openai.com/v1/chat/completions',
    apiKey: 'sk-test',
    model: 'gpt-6-luna',
    messages: [{ role: 'user', content: 'hi' }],
    thinking: 'enabled',
    reasoningEffort: 'low',
    capabilities: { thinking: true, reasoningEfforts: ['low', 'high'] },
    fetch: async (_url, init) => {
      bodies.push(JSON.parse(init.body));
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '{"ok":true}' } }] }) };
    },
  });
  expect(bodies[0]).toMatchObject({
    model: 'gpt-6-luna',
    max_completion_tokens: 4096,
    reasoning_effort: 'low',
    response_format: { type: 'json_object' },
  });
  expect(bodies[0]).not.toHaveProperty('max_tokens');
  expect(bodies[0]).not.toHaveProperty('temperature');
  expect(bodies[0]).not.toHaveProperty('thinking');
});
