import { request as httpRequest, type RequestOptions } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import { resolveModelTarget, type ModelAddressLookup } from '@ticktale/accounts';
import type { AbortSignalLike, ChatFetch, ChatFetchInit, ChatHttpResponse } from '@ticktale/llm/client';

type Target = Awaited<ReturnType<typeof resolveModelTarget>>;
type PinnedSender = (target: Target, init: ChatFetchInit & { redirect: 'error' }) => Promise<ChatHttpResponse>;
export interface ModelFetch extends ChatFetch {
  prepare(url: string, signal: AbortSignalLike): Promise<ChatFetch>;
}

// 包括诊断响应在内的单次缓冲上限。
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
const aborted = () => new Error('model request aborted');

const sendPinned: PinnedSender = ({ url, address }, init) => new Promise((resolve, reject) => {
  if (init.signal.aborted) return reject(aborted());
  const request = url.protocol === 'https:' ? httpsRequest : httpRequest;
  const family = isIP(address);
  // 保留原域名的 Host、SNI 与证书验证，不复用上次解析的连接，也不跟随 Location。
  const options: RequestOptions & { autoSelectFamily: false } = {
    method: init.method, headers: init.headers, agent: false, family, autoSelectFamily: false,
    lookup: (_host, _options, callback) => callback(null, address, family),
  };
  const req = request(url, options, res => {
    const chunks: Buffer[] = [];
    let size = 0;
    res.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_RESPONSE_BYTES) res.destroy(new Error('model response too large'));
      else chunks.push(chunk);
    });
    res.once('error', reject);
    res.once('aborted', () => reject(aborted()));
    res.once('close', () => { if (!res.complete) reject(aborted()); });
    res.once('end', () => {
      if (!res.complete || init.signal.aborted) return reject(aborted());
      const status = res.statusCode ?? 0;
      const body = Buffer.concat(chunks).toString('utf8');
      resolve({
        status, ok: status >= 200 && status < 300,
        text: async () => body, json: async () => JSON.parse(body) as unknown,
      });
    });
  });
  const abort = () => { req.destroy(aborted()); };
  req.once('error', reject);
  req.once('close', () => init.signal.removeEventListener?.('abort', abort));
  init.signal.addEventListener?.('abort', abort, { once: true });
  if (init.signal.aborted) abort();
  else req.end(init.body);
});

function resolveTarget(url: string, signal: AbortSignalLike, lookup?: ModelAddressLookup): Promise<Target> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(aborted());
    const abort = () => reject(aborted());
    signal.addEventListener?.('abort', abort, { once: true });
    resolveModelTarget(url, lookup).then(resolve, reject)
      .finally(() => signal.removeEventListener?.('abort', abort));
  });
}

export function createModelFetch(lookup?: ModelAddressLookup, send: PinnedSender = sendPinned): ModelFetch {
  const fetch: ModelFetch = async (url, init) => (await fetch.prepare(url, init.signal))(url, init);
  fetch.prepare = async (url, signal) => {
    const target = await resolveTarget(url, signal, lookup);
    if (signal.aborted) throw aborted();
    return async (actual, init) => {
      if (actual !== url || signal.aborted || init.signal.aborted) throw aborted();
      return send(target, { ...init, redirect: 'error' });
    };
  };
  return fetch;
}

export const modelFetch = createModelFetch();
