import type { createModelTrace } from './model-trace.js';
import { DEFAULT_AI_MODEL_CAPABILITIES, type AiModelCapabilities, type AiReasoningEffort } from '@ticktale/core';

export interface RequestUsage { readonly inputTokens: number; readonly outputTokens: number; readonly cachedInputTokens?: number }
export interface RequestReceipt { readonly usage: RequestUsage | null; readonly durationMs: number }
export type RequestTask = 'public-chat' | 'human-private-chat' | 'ai-private-chat' | 'ability' | 'nomination' | 'vote' | 'storyteller';
export type RequestAttempt = 'initial' | 'repair' | 'fallback';
export interface ModelRequestInfo { readonly model: string; readonly task: RequestTask; readonly attempt: RequestAttempt }
interface PlayerRequestOrigin { readonly day: number; readonly speechOpportunityId?: string }
export type ModelRequestObserver = (info: ModelRequestInfo, origin?: PlayerRequestOrigin) => (receipt: RequestReceipt) => void;

/** Each invocation owns its completion callback, including concurrent requests. */
export function observeModelRequest(observer: ModelRequestObserver | undefined, info: ModelRequestInfo, origin?: PlayerRequestOrigin): {
  onRequestStarted: () => void; onRequestFinished: (receipt: RequestReceipt) => void;
} {
  let finished: ((receipt: RequestReceipt) => void) | undefined;
  return {
    onRequestStarted: () => { finished = origin ? observer?.(info, origin) : observer?.(info); },
    onRequestFinished: receipt => { finished?.(receipt); },
  };
}

export interface PromptMessage {
  readonly role: 'system' | 'user' | 'assistant';
  readonly content: string;
}

export const DEFAULT_CHAT_TIMEOUT_MS = 15_000;
export const DEFAULT_CHAT_MAX_TOKENS = 1_024;
/** 裁决需要一定变化，固定 0 会让谎言与选择高度重复。 */
export const DEFAULT_CHAT_TEMPERATURE = 0.7;

/** 本包不依赖 Node 类型；这里只声明 fetch 与取消信号用到的结构。 */
export interface AbortSignalLike {
  readonly aborted: boolean;
  readonly reason?: unknown;
  addEventListener?(type: 'abort', listener: () => void, options?: { readonly once?: boolean }): void;
  removeEventListener?(type: 'abort', listener: () => void): void;
}

export interface ChatHttpResponse {
  readonly ok: boolean;
  readonly status: number;
  text?(): Promise<string>;
  json(): Promise<unknown>;
}

export interface ChatFetchInit {
  readonly method: 'POST';
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  readonly signal: AbortSignalLike;
}

export type ChatFetch = (url: string, init: ChatFetchInit) => Promise<ChatHttpResponse>;

export type ChatCompletionFailure =
  | 'invalid-request'
  | 'timeout'
  | 'aborted'
  | 'budget'
  | 'network'
  | 'http'
  | 'invalid-response';

/** 供应商扩展字段；仅部分 OpenAI 兼容服务支持。 */
export type ChatThinkingMode = 'enabled' | 'disabled';

/** 开启思考后思考内容会挤占输出预算；短裁决至少保留这么多 token。 */
export const MIN_MAX_TOKENS_WITH_THINKING = 4_096;
/** 开启思考后单次推理耗时明显拉长，未显式指定超时时至少给予 45 秒。 */
export const MIN_TIMEOUT_MS_WITH_THINKING = 45_000;

export class ChatCompletionError extends Error {
  readonly reason: ChatCompletionFailure;
  readonly status?: number;

  constructor(reason: ChatCompletionFailure, message: string, status?: number, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'ChatCompletionError';
    this.reason = reason;
    if (status !== undefined) this.status = status;
  }
}

export interface LlmModelCredential {
  /** 服务预设名或来源标签，仅用于调试记录展示，不参与请求发送。 */
  readonly provider?: string;
  /** 管理员预设的 OpenAI 兼容接口完整地址，例如 https://api.deepseek.com/chat/completions。 */
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly model: string;
  /** 账号条目上的显式选择；省略时由端点默认规则决定。 */
  readonly thinking?: ChatThinkingMode;
  readonly reasoningEffort?: Exclude<AiReasoningEffort, 'auto'>;
  readonly maxTokens?: number;
  /** 管理员服务预设声明；不得从账号自填的模型名或地址猜测。 */
  readonly capabilities?: AiModelCapabilities;
}

export interface ModelAttemptWeight { readonly estimatedInputTokens: number; readonly maxOutputTokens: number }
/** Release after settlement. An unused reservation must also refund its request and token allowance. */
export type ModelAttemptReservation = false | ((status?: 'unused') => void);
export type ModelAttemptGate = (weight: ModelAttemptWeight, signal: AbortSignalLike) => ModelAttemptReservation | Promise<ModelAttemptReservation>;

export interface ChatCompletionRequest extends LlmModelCredential {
  /** Reserve capacity before a physical request. Denial never emits usage. */
  readonly reserveAttempt?: ModelAttemptGate;
  readonly beforeDispatch?: (signal: AbortSignalLike) => void;
  readonly trace?: ReturnType<typeof createModelTrace>;
  readonly onRequestStarted?: () => void;
  readonly onRequestFinished?: (receipt: RequestReceipt) => void;
  readonly messages: readonly PromptMessage[];
  readonly maxTokens?: number;
  readonly temperature?: number;
  /** 省略时不发送该字段，保持对未知参数敏感的端点兼容。 */
  readonly thinking?: ChatThinkingMode;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignalLike;
  /** 测试或宿主可注入受出站策略约束的实现。 */
  readonly fetch?: ChatFetch;
}

interface TimerApi {
  setTimeout(handler: () => void, timeout: number): unknown;
  clearTimeout(handle: unknown): void;
}

interface AbortControllerLike {
  readonly signal: AbortSignalLike;
  abort(): void;
}

type AbortControllerConstructor = new () => AbortControllerLike;

const runtime = globalThis as unknown as TimerApi & {
  fetch?: ChatFetch;
  AbortController?: AbortControllerConstructor;
};

const OPENAI_REASONING_MODEL = /^(?:openai\/)?(?:gpt-(?:[5-9]|\d{2,})|o[134](?:$|[-.]))/i;
const OPENAI_OFFICIAL_ENDPOINT = /^https:\/\/api\.openai\.com(?:\/|$)/i;

/**
 * OpenAI 原生推理系列（o1/o3/o4、GPT-5/GPT-6+）在 /v1/chat/completions 上：
 * 1) 使用 max_completion_tokens（不接受 max_tokens）；
 * 2) 不接受自定义 temperature；
 * 3) 通过 reasoning_effort 控制思考深度，不接受非标准的 thinking: { type } 字段。
 */
export function isOpenAiReasoningModel(model: string): boolean {
  return OPENAI_REASONING_MODEL.test(model.trim());
}

/** 统一实际模式，供请求、回合截止时间和连接测试使用。 */
export function resolveChatThinking(request: LlmModelCredential): ChatThinkingMode | undefined {
  const capabilities = request.capabilities ?? DEFAULT_AI_MODEL_CAPABILITIES;
  if (capabilities.thinking && request.thinking !== undefined) return request.thinking;
  if (request.reasoningEffort !== undefined && capabilities.reasoningEfforts.includes(request.reasoningEffort)) return 'enabled';
  return capabilities.thinking ? 'disabled' : undefined;
}

/** 显式配置保持原值，缺省预算按预设声明收紧。 */
export function resolveMaxOutputTokens(request: Pick<LlmModelCredential, 'maxTokens' | 'capabilities'>, defaultTokens: number): number {
  return request.maxTokens ?? Math.min(defaultTokens, request.capabilities?.maxOutputTokens ?? defaultTokens);
}

/**
 * 调用 OpenAI 兼容的 chat/completions，要求模型返回 JSON 对象。
 * baseUrl 是管理员预设的完整接口地址，请求直接发往该地址；
 * 本函数不做地址安全分类，宿主不得把用户输入直接接到这里。
 */
export async function requestChatCompletion(request: ChatCompletionRequest): Promise<string> {
  const url = completionsUrl(request.baseUrl);
  const capabilities = request.capabilities ?? DEFAULT_AI_MODEL_CAPABILITIES;
  const supportedEffort = request.reasoningEffort !== undefined && capabilities.reasoningEfforts.includes(request.reasoningEffort)
    ? request.reasoningEffort : undefined;
  const thinking = resolveChatThinking({ ...request, baseUrl: url });
  const openAiReasoning = isOpenAiReasoningModel(request.model);
  const omitThinkingField = openAiReasoning || OPENAI_OFFICIAL_ENDPOINT.test(url);
  const thinkingLike = thinking === 'enabled' || openAiReasoning;
  const requestedMaxTokens = resolveMaxOutputTokens(request, thinkingLike ? MIN_MAX_TOKENS_WITH_THINKING : DEFAULT_CHAT_MAX_TOKENS);
  if (!Number.isSafeInteger(requestedMaxTokens) || requestedMaxTokens < 1) {
    throw new ChatCompletionError('invalid-request', 'maxTokens 必须是正整数');
  }
  if (capabilities.maxOutputTokens !== undefined && requestedMaxTokens > capabilities.maxOutputTokens) {
    throw new ChatCompletionError('invalid-request', 'maxTokens 超过模型支持的输出上限');
  }
  const maxTokens = requestedMaxTokens;
  const temperature = request.temperature ?? DEFAULT_CHAT_TEMPERATURE;
  if (!Number.isFinite(temperature) || temperature < 0 || temperature > 2) {
    throw new ChatCompletionError('invalid-request', 'temperature 必须在 0 到 2 之间');
  }
  const timeoutMs = request.timeoutMs ?? (thinkingLike ? MIN_TIMEOUT_MS_WITH_THINKING : DEFAULT_CHAT_TIMEOUT_MS);
  if (!Number.isFinite(timeoutMs) || timeoutMs < 1) {
    throw new ChatCompletionError('invalid-request', 'timeoutMs 必须是正数');
  }
  if (!request.apiKey) throw new ChatCompletionError('invalid-request', '缺少 API key');
  if (!request.model) throw new ChatCompletionError('invalid-request', '缺少模型名');

  const fetchImpl = request.fetch ?? runtime.fetch;
  if (!fetchImpl) throw new ChatCompletionError('network', '当前运行时不支持 fetch');
  const Controller = runtime.AbortController;
  if (!Controller) throw new ChatCompletionError('network', '当前运行时不支持 AbortController');

  const controller = new Controller();
  let timedOut = false;
  const deadline = Date.now() + timeoutMs;
  const timer = runtime.setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
  const external = request.signal;
  const abort = () => { if (external?.reason === 'timeout') timedOut = true; controller.abort(); };
  const interruptTrace = () => request.trace?.interrupt(timedOut ? 'timeout' : 'aborted');
  if (external?.aborted) abort();
  else external?.addEventListener?.('abort', abort, { once: true });

  let started: number | undefined;
  let release: Exclude<ModelAttemptReservation, false> | undefined;
  let usage: RequestUsage | null = null;
  let receivedBody = false;
  let responseBody: string | undefined;
  let responseText: string | undefined;
  let pendingResponseBody: Promise<string | undefined> | undefined;
  let reason: ChatCompletionFailure | undefined;
  let httpStatus: number | undefined;
  try {
    let response: ChatHttpResponse;
    try {
      const init: ChatFetchInit = {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${request.apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          model: request.model,
          messages: request.messages,
          ...(openAiReasoning ? { max_completion_tokens: maxTokens } : { max_tokens: maxTokens, temperature }),
          ...(omitThinkingField || thinking === undefined || !capabilities.thinking ? {} : { thinking: { type: thinking } }),
          ...(thinkingLike && supportedEffort !== undefined ? { reasoning_effort: supportedEffort } : {}),
          stream: false,
          response_format: { type: 'json_object' },
        }),
        signal: controller.signal,
      };
      if (controller.signal.aborted) throw new ChatCompletionError('aborted', '模型服务请求已取消');
      if (request.reserveAttempt) {
        // Conservative character estimate on the final serialised request, separate from provider receipts.
        const admission = request.reserveAttempt({ estimatedInputTokens: [...init.body].length, maxOutputTokens: maxTokens }, controller.signal);
        const reserved = admission instanceof Promise ? await admission : admission;
        if (reserved) release = reserved;
        if (controller.signal.aborted) throw new ChatCompletionError('aborted', '模型服务请求已取消');
        if (!reserved) throw new ChatCompletionError('budget', '本次模型调用额度已用完');
      }
      request.beforeDispatch?.(init.signal);
      started = Date.now();
      try { request.onRequestStarted?.(); } catch { /* Telemetry cannot change requests. */ }
      let dispatched: Promise<ChatHttpResponse>;
      try { dispatched = fetchImpl(url, init); }
      finally {
        request.trace?.start(init.body);
        if (request.trace) {
          if (controller.signal.aborted) interruptTrace();
          else controller.signal.addEventListener?.('abort', interruptTrace, { once: true });
        }
      }
      response = await dispatched;
      httpStatus = response.status;
    } catch (error) {
      if (timedOut) throw new ChatCompletionError('timeout', '模型服务请求超时');
      if (external?.aborted) throw new ChatCompletionError('aborted', '模型服务请求已取消');
      if (started === undefined && error instanceof ChatCompletionError) throw error;
      throw new ChatCompletionError('network', '模型服务请求失败');
    }

    if (!response.ok) {
      if (request.trace && response.text) {
        pendingResponseBody = readDiagnosticBody(response.text.bind(response), controller,
          Math.max(0, Math.min(DEFAULT_CHAT_TIMEOUT_MS, deadline - Date.now())));
      }
      throw new ChatCompletionError('http', `模型服务返回 HTTP ${response.status}`, response.status);
    }

    let payload: unknown;
    try {
      if (request.trace && response.text) {
        responseBody = await response.text();
        receivedBody = true;
        payload = JSON.parse(responseBody);
      } else {
        payload = await response.json();
        receivedBody = true;
      }
    } catch {
      // 读 body 阶段也可能因超时或外部取消而中断，不能一律归类为响应格式错误。
      if (timedOut) throw new ChatCompletionError('timeout', '模型服务请求超时');
      if (external?.aborted) throw new ChatCompletionError('aborted', '模型服务请求已取消');
      throw new ChatCompletionError('invalid-response', '模型服务返回的不是合法 JSON');
    }
    usage = readUsage(payload);
    responseText = readContent(payload);
    if (timedOut) throw new ChatCompletionError('timeout', '模型服务请求超时');
    if (external?.aborted) throw new ChatCompletionError('aborted', '模型服务请求已取消');
    return responseText;
  } catch (error) {
    reason = error instanceof ChatCompletionError ? error.reason : 'network';
    throw error;
  } finally {
    if (started !== undefined) {
      const receipt = { usage, durationMs: Math.max(0, Date.now() - started) };
      const failure = timedOut ? 'timeout' : external?.aborted ? 'aborted' : reason;
      const transportStatus = failure === 'aborted' ? 'cancelled' : receivedBody && failure !== 'timeout' ? 'succeeded' : 'failed';
      request.trace?.complete({ ...receipt, responseBody, pendingResponseBody, responseText, httpStatus, transportStatus,
        reason: failure === 'invalid-response' && !receivedBody ? 'network' : failure });
      try { request.onRequestFinished?.(receipt); }
      catch { /* Telemetry cannot mask the result or original error. */ }
    }
    release?.(started === undefined ? 'unused' : undefined);
    controller.signal.removeEventListener?.('abort', interruptTrace);
    runtime.clearTimeout(timer);
    external?.removeEventListener?.('abort', abort);
  }
}

/** HTTP rejection already settled the game-facing request. Give the optional diagnostic its own bounded lifetime. */
function readDiagnosticBody(read: () => Promise<string>, controller: AbortControllerLike, timeoutMs: number): Promise<string | undefined> {
  return new Promise(resolve => {
    const timer = runtime.setTimeout(() => { resolve(undefined); controller.abort(); }, timeoutMs);
    void Promise.resolve().then(read).then(resolve, () => resolve(undefined)).finally(() => runtime.clearTimeout(timer));
  });
}

function completionsUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim();
  if (!/^https?:\/\/[^/]/i.test(trimmed)) {
    throw new ChatCompletionError('invalid-request', '模型地址必须是 http(s) 绝对地址');
  }
  return trimmed;
}

function readContent(payload: unknown): string {
  if (payload === null || typeof payload !== 'object') {
    throw new ChatCompletionError('invalid-response', '模型服务返回结构不正确');
  }
  const choices = (payload as { readonly choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) {
    throw new ChatCompletionError('invalid-response', '模型服务没有返回候选结果');
  }
  const message = (choices[0] as { readonly message?: unknown } | undefined)?.message;
  if (message === null || typeof message !== 'object') {
    throw new ChatCompletionError('invalid-response', '模型服务没有返回消息内容');
  }
  const content = (message as { readonly content?: unknown }).content;
  if (typeof content !== 'string' || content.trim().length === 0) {
    throw new ChatCompletionError('invalid-response', '模型服务返回了空消息');
  }
  return content;
}

function readUsage(payload: unknown): RequestUsage | null {
  if (payload === null || typeof payload !== 'object') return null;
  const usage = (payload as { usage?: unknown }).usage;
  if (usage === null || typeof usage !== 'object') return null;
  const { prompt_tokens: inputTokens, completion_tokens: outputTokens } = usage as Record<string, unknown>;
  if (typeof inputTokens !== 'number' || !Number.isSafeInteger(inputTokens) || inputTokens < 0
    || typeof outputTokens !== 'number' || !Number.isSafeInteger(outputTokens) || outputTokens < 0) return null;
  const fields = usage as Record<string, unknown>;
  const details = fields.prompt_tokens_details;
  const cached = details && typeof details === 'object' ? (details as Record<string, unknown>).cached_tokens : undefined;
  const cachedInputTokens = cached ?? fields.prompt_cache_hit_tokens;
  return { inputTokens, outputTokens,
    ...(typeof cachedInputTokens === 'number' && Number.isSafeInteger(cachedInputTokens) && cachedInputTokens >= 0 && cachedInputTokens <= inputTokens
      ? { cachedInputTokens } : {}) };
}
