import type { ChatCompletionFailure, ModelRequestInfo, RequestReceipt } from './chat-completion.js';

export interface ModelTraceOrigin extends ModelRequestInfo {
  readonly requestId: string;
  readonly day: number;
  readonly roleId?: string | null;
  readonly promptDigest?: string;
  readonly contentDigest?: string;
}

export interface ModelTraceCompletion extends RequestReceipt {
  readonly responseBody?: string;
  readonly responseText?: string;
  readonly reason?: ChatCompletionFailure;
  readonly httpStatus?: number;
}

export interface ModelTraceSink {
  interrupted?(reason: 'aborted' | 'timeout'): void;
  complete(receipt: ModelTraceCompletion): void;
  parsed(outcome: { status: 'failed' | 'succeeded' | 'skipped'; result?: unknown }): void;
}
export type ModelTraceObserver = (start: ModelTraceOrigin & { requestBody: string }) => ModelTraceSink;

/** Only the detached observation copy is scrubbed. Never pass headers or credential objects to the observer. */
export function createModelTrace(observer: ModelTraceObserver | undefined, origin: ModelTraceOrigin, keys: readonly string[]) {
  if (!observer) return undefined;
  const secrets = [...new Set(keys.filter(Boolean).flatMap(key => [key, JSON.stringify(key).slice(1, -1)]))]
    .sort((a, b) => b.length - a.length);
  function redact(text: string): string {
    // Message content can itself be JSON. Preserve every original literal unless its decoded value contains a key.
    const scrubbed = text.includes('\\') ? text.replace(/"(?:[^"\\]|\\.)*"/gs, literal => {
      if (!literal.includes('\\')) return literal;
      let decoded: string;
      try { decoded = JSON.parse(literal) as string; } catch { return literal; }
      const safe = redact(decoded);
      return safe === decoded ? literal : JSON.stringify(safe);
    }) : text;
    return secrets.reduce((value, secret) => value.replaceAll(secret, '[REDACTED]'), scrubbed);
  }
  function clean(value: unknown): unknown {
    if (typeof value === 'string') return redact(value);
    if (Array.isArray(value)) return value.map(clean);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [redact(k), clean(v)]));
    return value;
  }
  let sink: ModelTraceSink | undefined;
  const notify = (callback: () => void) => {
    try { void Promise.resolve(callback()).catch(() => {}); } catch { /* Recording is best effort. */ }
  };
  return {
    start(body: string) { notify(() => (sink = observer({ ...origin, model: redact(origin.model), requestBody: redact(body) }))); },
    interrupt(reason: 'aborted' | 'timeout') { notify(() => sink?.interrupted?.(reason)); },
    complete(receipt: ModelTraceCompletion) {
      notify(() => sink?.complete({ ...receipt, usage: receipt.usage && { ...receipt.usage },
        responseBody: receipt.responseBody === undefined ? undefined : redact(receipt.responseBody),
        responseText: receipt.responseText === undefined ? undefined : redact(receipt.responseText) }));
    },
    parsed(status: 'failed' | 'succeeded' | 'skipped', result?: unknown) {
      notify(() => sink?.parsed({ status, ...(result === undefined ? {} : { result: clean(result) }) }));
    },
  };
}
