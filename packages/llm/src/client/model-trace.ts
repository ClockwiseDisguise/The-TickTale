import type { ChatCompletionFailure, ModelRequestInfo, RequestReceipt } from './chat-completion.js';

export interface ModelTraceOrigin extends ModelRequestInfo {
  readonly provider?: string | null;
  readonly requestId: string;
  readonly day: number;
  readonly roleId?: string | null;
  readonly promptDigest?: string;
  readonly contentDigest?: string;
}

/** 优先使用预设名；未传入时回退到接口主机名，便于在调试界面识别服务来源。 */
export function resolveTraceProvider(credential: { readonly provider?: string; readonly baseUrl: string }): string | undefined {
  const named = credential.provider?.trim();
  if (named) return named;
  try {
    return new URL(credential.baseUrl).host || undefined;
  } catch {
    return undefined;
  }
}

export interface ModelTraceCompletion extends RequestReceipt {
  readonly transportStatus: 'succeeded' | 'failed' | 'cancelled';
  readonly responseBody?: string;
  /** Bounded, detached error-body read. The observer may drain it without holding up fallback or usage release. */
  readonly pendingResponseBody?: Promise<string | undefined>;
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

/** Decode one escape layer at a time, mapping matches back to the original wire offsets.
 * No surrounding quotes or complete JSON envelope are required. Only matching spans change. */
function redactEscapedSecrets(text: string, secrets: readonly string[]): string {
  const matches: { start: number; end: number }[] = [];
  // Ordinary token alphabets survive JSON quoting verbatim unless Unicode escapes are present.
  const scanEscapes = text.includes('\\u') || secrets.some(key => /["\\/\b\f\n\r\t]/.test(key));
  let view = text;
  let offsets: Uint32Array | undefined;
  for (;;) {
    for (const key of secrets) {
      for (let at = view.indexOf(key); at >= 0; at = view.indexOf(key, at + 1)) {
        matches.push({ start: offsets?.[at] ?? at, end: offsets?.[at + key.length] ?? at + key.length });
      }
    }
    if (!scanEscapes) break;
    const escapes = /\\(?:["\\/bfnrt]|u[\da-fA-F]{4})/g;
    if (!escapes.test(view)) break;
    escapes.lastIndex = 0;
    const next = new Uint32Array(view.length + 1);
    let cursor = 0, written = 0;
    const decoded = view.replace(escapes, (escape: string, at: number) => {
      while (cursor < at) { next[written++] = offsets?.[cursor] ?? cursor; cursor++; }
      next[written++] = offsets?.[at] ?? at;
      cursor = at + escape.length;
      return JSON.parse('"' + escape + '"') as string;
    });
    while (cursor <= view.length) { next[written++] = offsets?.[cursor] ?? cursor; cursor++; }
    offsets = next;
    view = decoded;
  }
  if (!matches.length) return text;
  matches.sort((a, b) => a.start - b.start || b.end - a.end);
  const parts: string[] = [];
  let end = 0;
  for (const span of matches) {
    if (span.start >= end) parts.push(text.slice(end, span.start), '[REDACTED]');
    end = Math.max(end, span.end);
  }
  return parts.join('') + text.slice(end);
}

/** Only the detached observation copy is scrubbed. Never pass headers or credential objects to the observer. */
export function createModelTrace(observer: ModelTraceObserver | undefined, origin: ModelTraceOrigin, keys: readonly string[]) {
  if (!observer) return undefined;
  const secrets = [...new Set(keys.filter(Boolean))];
  const redact = (text: string) => redactEscapedSecrets(text, secrets);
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
    start(body: string) {
      const provider = origin.provider == null ? origin.provider : redact(origin.provider);
      notify(() => (sink = observer({
        ...origin,
        ...(provider === undefined ? {} : { provider }),
        model: redact(origin.model),
        requestBody: redact(body),
      })));
    },
    interrupt(reason: 'aborted' | 'timeout') { notify(() => sink?.interrupted?.(reason)); },
    complete(receipt: ModelTraceCompletion) {
      notify(() => sink?.complete({ ...receipt, usage: receipt.usage && { ...receipt.usage },
        responseBody: receipt.responseBody === undefined ? undefined : redact(receipt.responseBody),
        pendingResponseBody: receipt.pendingResponseBody?.then(body => body === undefined ? undefined : redact(body)).catch(() => undefined),
        responseText: receipt.responseText === undefined ? undefined : redact(receipt.responseText) }));
    },
    parsed(status: 'failed' | 'succeeded' | 'skipped', result?: unknown) {
      notify(() => sink?.parsed({ status, ...(result === undefined ? {} : { result: clean(result) }) }));
    },
  };
}
