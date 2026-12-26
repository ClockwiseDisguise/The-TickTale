import { createServer } from 'node:http';
import { expect, it, vi } from 'vitest';
import { testModelConnection } from '@ticktale/llm/client';

import { createModelFetch } from '../../src/infrastructure/model-fetch.js';

it('仅解析一次，发送时使用已经裁决的地址', async () => {
  const lookup = vi.fn()
    .mockResolvedValueOnce([{ address: '10.0.0.8' }])
    .mockResolvedValueOnce([{ address: '169.254.169.254' }]);

  const send = vi.fn(async () => ({
    status: 200,
    ok: true,
    json: async () => ({}),
  }));

  const fetch = createModelFetch(lookup, send);

  const url = 'https://model.internal/v1/chat/completions';
  const signal = new AbortController().signal;
  const prepared = await fetch.prepare!(url, signal);

  await prepared(url, {
    method: 'POST',
    headers: {},
    body: '{}',
    signal,
  });

  expect(lookup).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledTimes(1);

  expect(send).toHaveBeenCalledWith(
    expect.objectContaining({
      address: '10.0.0.8',
    }),
    expect.anything(),
  );
});

it('禁止地址不会进入发送器', async () => {
  const send = vi.fn();

  const fetch = createModelFetch(
    async () => [{ address: '169.254.169.254' }],
    send,
  );

  await expect(fetch(
    'https://model.example/v1/chat/completions',
    {
      method: 'POST',
      headers: {},
      body: '{}',
      signal: new AbortController().signal,
    },
  )).rejects.toThrow();

  expect(send).not.toHaveBeenCalled();
});

it('连通性检测收到重定向后拒绝，禁止向下一跳转发密钥', async () => {
  const send = vi.fn(async () => ({ status: 307, ok: false, json: async () => ({}) }));
  const fetch = createModelFetch(async () => [{ address: '10.0.0.8' }], send);
  await expect(testModelConnection({ baseUrl: 'https://model.internal/v1', apiKey: 'k', model: 'm', fetch }))
    .rejects.toMatchObject({ reason: 'http' });
  expect(send).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ redirect: 'error' }));
});

it('DNS 阻塞时立即响应取消，迟到的解析结果不会触发发送', async () => {
  let resume!: (addresses: { address: string }[]) => void;
  const dns = new Promise<{ address: string }[]>(resolve => { resume = resolve; });
  const send = vi.fn();
  const controller = new AbortController();
  const pending = createModelFetch(() => dns, send)('https://model.internal', {
    method: 'POST', headers: {}, body: '{}', signal: controller.signal,
  });
  controller.abort();
  await expect(pending).rejects.toThrow();
  resume([{ address: '10.0.0.1' }]);
  await dns;
  expect(send).not.toHaveBeenCalled();
});

it('实际连接固定到内网地址且保留原 Host，拒绝跳转、超大和截断响应', async () => {
  const seen: [string | undefined, string | undefined][] = [];
  const server = createServer((req, res) => {
    seen.push([req.url, req.headers.host]);
    if (req.url === '/redirect') res.writeHead(307, { Location: '/forbidden' }).end();
    else if (req.url === '/large') res.end(Buffer.alloc(8 * 1024 * 1024 + 1));
    else if (req.url === '/short') res.writeHead(200, { 'Content-Length': 100 }).end('{}');
    else res.end('{"ok":true}');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('missing test port');
    const host = 'inference.internal:' + address.port;
    const lookup = vi.fn(async () => [{ address: '127.0.0.1' }]);
    const fetch = createModelFetch(lookup);
    const send = (path: string) => fetch('http://' + host + path, {
      method: 'POST', headers: {}, body: '{}', signal: new AbortController().signal,
    });
    expect(await (await send('/ok')).json()).toEqual({ ok: true });
    expect((await send('/redirect')).status).toBe(307);
    await expect(send('/large')).rejects.toThrow();
    await expect(send('/short')).rejects.toThrow();
    expect(seen).toEqual(['/ok', '/redirect', '/large', '/short'].map(path => [path, host]));
    expect(lookup).toHaveBeenCalledTimes(4);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
