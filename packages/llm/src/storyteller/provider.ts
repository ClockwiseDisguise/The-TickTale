import { createModelTrace, resolveTraceProvider, type ModelTraceObserver } from '../client/model-trace.js';
import { allowsPlayerCount } from '@ticktale/core';
import type {
  RegistrationOption,
  Storyteller,
  StorytellerDecider,
  StorytellerQuestion,
} from '@ticktale/core';
import {
  ChatCompletionError,
  observeModelRequest,
  type ModelRequestObserver,
  DEFAULT_CHAT_MAX_TOKENS,
  MIN_MAX_TOKENS_WITH_THINKING,
  MIN_TIMEOUT_MS_WITH_THINKING,
  requestChatCompletion,
  resolveChatThinking,
  resolveMaxOutputTokens,
  type AbortSignalLike,
  type ChatFetch,
  type ChatThinkingMode,
  type LlmModelCredential,
} from '../client/chat-completion.js';
import type { StorytellerPromptContext } from './prompts/context.js';
import { parseStorytellerResponse, StorytellerResponseError } from './prompts/envelope.js';
import { buildStorytellerPrompt, buildStorytellerRepairPrompt } from './prompts/prompt.js';
import { resolveFixedStorytellerAnswer } from './fixed-answer.js';

export interface LlmStorytellerOptions {
  readonly onRequest?: ModelRequestObserver;
  readonly onTrace?: ModelTraceObserver;
  /** Host correlation scoped to this invocation, including simultaneous gateway decisions. */
  readonly traceRequestId?: () => string | undefined;
  /** 每次裁决重新读取，账号改完 key/模型后无需重开对局。 */
  readonly loadCredentials: () => Promise<readonly LlmModelCredential[]>;
  readonly timeoutMs?: number;
  readonly thinkingTimeoutMs?: number;
  /** 单次裁决所有条目的总预算，避免整桌等待过久。 */
  readonly totalBudgetMs?: number;
  readonly maxTokens?: number;
  /** 默认 0.7；说书人裁决需要一定变化，可按模型表现调整。 */
  readonly temperature?: number;
  /** 可选的对局上下文；传函数时每次裁决重新求值，便于跟随阶段变化。 */
  readonly context?: StorytellerPromptContext | ((question: StorytellerQuestion, decisionId?: string) =>
    StorytellerPromptContext | undefined | Promise<StorytellerPromptContext | undefined>);
  /** 供应商扩展字段；省略时依次回退到凭据条目的选择与端点默认，未知端点不发送。 */
  readonly thinking?: ChatThinkingMode;
  readonly signal?: AbortSignalLike;
  /** 测试或宿主可注入受出站策略约束的实现。 */
  readonly fetch?: ChatFetch;
  readonly now?: () => number;
  /** Sanitized per-decision counters. Observer failures never affect adjudication. */
  readonly onCall?: (metrics: LlmStorytellerCallMetrics) => void;
}

export const DEFAULT_STORYTELLER_TIMEOUT_MS = 30_000;
export const DEFAULT_LLM_TOTAL_BUDGET_MS = 60_000;
export const DEFAULT_STORYTELLER_THINKING_TOTAL_BUDGET_MS = 90_000;

export type LlmStorytellerFailure = 'cancelled' | 'timeout' | 'no-credentials' | 'unavailable' | 'failed';

export interface LlmStorytellerCallMetrics {
  readonly route: 'model' | 'fixed';
  readonly questionType: StorytellerQuestion['type'];
  readonly outcome: 'success' | LlmStorytellerFailure;
  readonly attempts: number;
  readonly requests: number;
  readonly durationMs: number;
  readonly inputChars: number;
}

export class LlmStorytellerError extends Error {
  readonly reason: LlmStorytellerFailure;
  /** 实际尝试过的凭据条目数。 */
  readonly attempts: number;
  /** 实际发出的 HTTP 请求数，含纠错请求。 */
  readonly requests: number;

  constructor(
    reason: LlmStorytellerFailure,
    message: string,
    attempts: number,
    requests: number,
    cause?: unknown,
  ) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'LlmStorytellerError';
    this.reason = reason;
    this.attempts = attempts;
    this.requests = requests;
  }
}

/** 与 core 的 `Team` 联合类型保持一致，用于在纠错前拦截明显非法的登记队伍。 */
const REGISTRATION_TEAMS = new Set<string>([
  'townsfolk', 'outsider', 'minion', 'demon', 'traveler', 'fabled',
]);

const runtime = globalThis as unknown as {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(timer: unknown): void;
};

/**
 * OpenAI 兼容的说书人 provider：按配置顺序回退；同一条目解析或形状不符时
 * 只纠错一次，仍失败就换下一条。返回前把答案收敛到 `Storyteller` 端口承诺的
 * 形状（候选 PlayerRef / Role、schema 解析结果）；领域校验仍由引擎网关负责。
 */
export function createLlmStoryteller(options: LlmStorytellerOptions): Storyteller {
  const now = options.now ?? Date.now;
  const explicitTimeoutMs = options.timeoutMs;
  const explicitThinkingTimeoutMs = options.thinkingTimeoutMs;
  const explicitTotalBudgetMs = options.totalBudgetMs;
  const maxTokens = options.maxTokens ?? DEFAULT_CHAT_MAX_TOKENS;
  if (explicitTimeoutMs !== undefined) assertPositive('timeoutMs', explicitTimeoutMs);
  if (explicitThinkingTimeoutMs !== undefined) assertPositive('thinkingTimeoutMs', explicitThinkingTimeoutMs);
  if (explicitTotalBudgetMs !== undefined) assertPositive('totalBudgetMs', explicitTotalBudgetMs);
  if (!Number.isSafeInteger(maxTokens) || maxTokens < 1) {
    throw new RangeError('maxTokens 必须是正整数');
  }
  if (options.temperature !== undefined
    && (!Number.isFinite(options.temperature) || options.temperature < 0 || options.temperature > 2)) {
    throw new RangeError('temperature 必须在 0 到 2 之间');
  }

  async function decide(question: StorytellerQuestion): Promise<unknown> {
    let attempts = 0;
    let requests = 0;
    let inputChars = 0;
    const started = now();
    let requestId: string | undefined;
    try { requestId = options.traceRequestId?.(); } catch { /* A diagnostic correlation failure cannot abort a decision. */ }
    const roleId = question.roleId;
    let outcome: LlmStorytellerCallMetrics['outcome'] = 'success';
    let route: LlmStorytellerCallMetrics['route'] = 'model';
    try {
    const cancelled = () => new LlmStorytellerError('cancelled', 'AI 裁决已取消', attempts, requests);
    if (options.signal?.aborted) throw cancelled();

    const fixed = resolveFixedStorytellerAnswer(question);
    if (fixed) {
      route = 'fixed';
      return fixed.answer;
    }

    const budgetFor = (mode: ChatThinkingMode | undefined) =>
      explicitTotalBudgetMs ?? (mode === 'enabled' ? DEFAULT_STORYTELLER_THINKING_TOTAL_BUDGET_MS : DEFAULT_LLM_TOTAL_BUDGET_MS);
    let deadline = started + budgetFor(options.thinking);
    const timeout = () => new LlmStorytellerError('timeout', 'AI 裁决超时', attempts, requests);
    const ensureActive = () => {
      if (options.signal?.aborted) throw cancelled();
      if (now() >= deadline) throw timeout();
    };
    const prepare = async <T>(load: () => T | Promise<T>): Promise<T> => {
      ensureActive();
      let timer: unknown;
      let abort: (() => void) | undefined;
      try {
        const stopped = new Promise<never>((_resolve, reject) => {
          abort = () => reject(cancelled());
          options.signal?.addEventListener?.('abort', abort, { once: true });
          timer = runtime.setTimeout(() => reject(timeout()), Math.max(1, deadline - now()));
        });
        // A cancelled decision can stop waiting while the shared read settles independently.
        const result = await Promise.race([stopped, (async () => load())()]);
        ensureActive();
        return result;
      } catch (error) {
        ensureActive();
        throw error;
      } finally {
        runtime.clearTimeout(timer);
        if (abort) options.signal?.removeEventListener?.('abort', abort);
      }
    };

    let context: StorytellerPromptContext | undefined;
    let prompt: ReturnType<typeof buildStorytellerPrompt>;
    try {
      context = await prepare(() => {
        const liveContext = typeof options.context === 'function' ? options.context(question, requestId) : options.context;
        const capture = (value: StorytellerPromptContext | undefined) => {
          ensureActive();
          return value === undefined ? undefined : freezeContext(structuredClone(value));
        };
        return liveContext && 'then' in liveContext ? liveContext.then(capture) : capture(liveContext);
      });
      prompt = buildStorytellerPrompt(question, context);
    } catch (error) {
      if (error instanceof LlmStorytellerError) throw error;
      throw new LlmStorytellerError(
        'failed', `AI 裁决问题准备失败：${describe(error)}`, attempts, requests, error,
      );
    }

    let credentials: readonly LlmModelCredential[];
    try {
      credentials = (await prepare(() => options.loadCredentials()))
        .map((credential) => ({
          ...(credential.provider === undefined ? {} : { provider: credential.provider.trim() }),
          baseUrl: credential.baseUrl.trim(),
          model: credential.model.trim(),
          apiKey: credential.apiKey.trim(),
          ...(credential.thinking === undefined ? {} : { thinking: credential.thinking }),
          ...(credential.reasoningEffort === undefined ? {} : { reasoningEffort: credential.reasoningEffort }),
          ...(credential.maxTokens === undefined ? {} : { maxTokens: credential.maxTokens }),
          ...(credential.capabilities === undefined ? {} : { capabilities: structuredClone(credential.capabilities) }),
        }))
        .filter((credential) => credential.baseUrl.length > 0
          && credential.model.length > 0 && credential.apiKey.length > 0);
    } catch (error) {
      if (error instanceof LlmStorytellerError) throw error;
      throw new LlmStorytellerError(
        'unavailable', `AI 模型配置读取失败：${describe(error)}`, attempts, requests, error,
      );
    }
    ensureActive();
    if (credentials.length === 0) {
      throw new LlmStorytellerError('no-credentials', '没有可用的 AI 模型配置', attempts, requests);
    }
    let lastError = '模型未返回结果';

    let previousText = '';
    for (const credential of credentials) {
      const thinking = resolveChatThinking({ ...credential, thinking: options.thinking ?? credential.thinking });
      deadline = started + budgetFor(thinking);
      if (options.signal?.aborted) throw cancelled();
      const remaining = deadline - now();
      if (remaining <= 0) break;
      const attemptTimeoutMs = thinking === 'enabled'
        ? (explicitThinkingTimeoutMs ?? explicitTimeoutMs ?? MIN_TIMEOUT_MS_WITH_THINKING)
        : (explicitTimeoutMs ?? DEFAULT_STORYTELLER_TIMEOUT_MS);
      attempts += 1;
      for (const repair of [false, true]) {
        const available = repair ? deadline - now() : remaining;
        if (available <= 0) break;
        if (options.signal?.aborted) throw cancelled();
        const attempt = repair ? 'repair' : attempts > 1 ? 'fallback' : 'initial';
        const provider = resolveTraceProvider(credential);
        const trace = requestId && options.onTrace ? createModelTrace(options.onTrace, { model: credential.model,
          ...(provider === undefined ? {} : { provider }),
          task: 'storyteller', attempt, requestId, day: context?.day ?? 0, roleId,
          promptDigest: prompt.promptDigest, contentDigest: context?.directorGuides?.contentDigest }, credentials.map(row => row.apiKey)) : undefined;
        try {
          const current = repair ? buildStorytellerRepairPrompt(question, { previous: previousText, error: lastError }, context) : prompt;
          requests++;
          inputChars += current.messages.reduce((sum, message) => sum + message.content.length, 0);
          previousText = await requestChatCompletion({ ...credential, trace,
            ...observeModelRequest(options.onRequest, { model: credential.model, task: 'storyteller', attempt }, context?.day === undefined ? undefined : { day: context.day }),
            messages: current.messages,
            maxTokens: resolveMaxOutputTokens({ ...credential, maxTokens: options.maxTokens ?? credential.maxTokens },
              thinking === 'enabled' ? MIN_MAX_TOKENS_WITH_THINKING : maxTokens),
            temperature: options.temperature, thinking,
            timeoutMs: Math.max(1, Math.min(attemptTimeoutMs, available)), signal: options.signal, fetch: options.fetch });
        } catch (error) {
          if (isCancelled(error)) throw cancelled();
          lastError = describe(error);
          break;
        }
        try { ensureActive(); } catch (error) { trace?.parsed('skipped'); throw error; }
        try {
          const answer = parseAndValidate(question, previousText);
          trace?.parsed('succeeded', answer);
          return answer;
        } catch (error) {
          trace?.parsed('failed');
          lastError = describe(error);
        }
      }
    }

    if (now() >= deadline) {
      throw timeout();
    }
    throw new LlmStorytellerError('failed', 'AI 裁决失败', attempts, requests);
    } catch (error) {
      outcome = error instanceof LlmStorytellerError ? error.reason : 'failed';
      throw error;
    } finally {
      try {
        options.onCall?.({ route, questionType: question.type, outcome, attempts, requests,
          durationMs: Math.max(0, now() - started), inputChars });
      } catch { /* Telemetry must not alter a validated answer or mask the original failure. */ }
    }
  }

  return { decide: decide as StorytellerDecider['decide'] };
}

function freezeContext<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    Object.values(value).forEach(freezeContext);
    Object.freeze(value);
  }
  return value;
}

function assertPositive(name: string, value: number): void {
  if (!Number.isFinite(value) || value < 1) throw new RangeError(`${name} 必须是正数`);
}

function isCancelled(error: unknown): boolean {
  return error instanceof ChatCompletionError && error.reason === 'aborted';
}

function parseAndValidate(question: StorytellerQuestion, text: string): unknown {
  return normalizeAnswer(question, parseStorytellerResponse(text));
}

function describe(error: unknown): string {
  if (error instanceof ChatCompletionError || error instanceof StorytellerResponseError) {
    return error.message;
  }
  return error instanceof Error ? error.message : '未知错误';
}

/**
 * 校验并把模型原始答案收敛到 `Storyteller` 端口承诺的形状：
 * 座位与角色返回 candidates 中的对象，freeform 返回 schema.parse 的结果。
 * 领域校验仍由引擎网关完成。
 */
function normalizeAnswer(question: StorytellerQuestion, answer: unknown): unknown {
  switch (question.type) {
    case 'choosePlayer': {
      if (!Array.isArray(answer)) throw new Error('答案必须是候选座位数组');
      if (!allowsPlayerCount(question.count, answer.length)) {
        throw new Error(`答案需要 ${question.count.allowedCounts?.join(' 或 ') ?? `${question.count.min}–${question.count.max}`} 个座位`);
      }
      const picked = answer.map((entry) => {
        const seat = typeof entry === 'number'
          ? entry
          : entry !== null && typeof entry === 'object' && 'seat' in entry
            ? (entry as { readonly seat: unknown }).seat
            : undefined;
        if (typeof seat !== 'number' || !Number.isInteger(seat)) {
          throw new Error('座位必须是整数编号');
        }
        const candidate = question.candidates.find((item) => item.seat === seat);
        if (!candidate) throw new Error(`seat ${seat} 不在 candidates 中`);
        return candidate;
      });
      if (new Set(picked.map((candidate) => candidate.seat)).size !== picked.length) {
        throw new Error('座位不能重复');
      }
      return picked;
    }
    case 'chooseAlignment':
      if (answer !== 'good' && answer !== 'evil') throw new Error('阵营只能是 good 或 evil');
      return answer;
    case 'chooseRole': {
      const id = typeof answer === 'string'
        ? answer
        : answer !== null && typeof answer === 'object' && 'id' in answer
          ? (answer as { readonly id: unknown }).id
          : undefined;
      const candidate = typeof id === 'string'
        ? question.candidates.find((item) => item.id === id)
        : undefined;
      if (!candidate) throw new Error('角色必须是 candidates 中的 id');
      return candidate;
    }
    case 'registerPlayer':
      return normalizeRegistration(answer, question.allowed);
    case 'freeform':
      return question.schema.parse(answer);
  }
}

function normalizeRegistration(
  answer: unknown,
  allowed: readonly RegistrationOption[],
): RegistrationOption {
  if (answer === null || typeof answer !== 'object' || Array.isArray(answer)) {
    throw new Error('登记答案必须是对象');
  }
  const raw = answer as Record<string, unknown>;
  const keys = Object.keys(raw);
  if (keys.some((key) => key !== 'role' && key !== 'team' && key !== 'alignment')) {
    throw new Error('登记答案只能包含 role/team/alignment');
  }
  const option: {
    role?: RegistrationOption['role'];
    team?: RegistrationOption['team'];
    alignment?: RegistrationOption['alignment'];
  } = {};
  if ('role' in raw) {
    if (typeof raw.role !== 'string') throw new Error('role 必须是字符串');
    option.role = raw.role;
  }
  if ('team' in raw) {
    if (typeof raw.team !== 'string' || !REGISTRATION_TEAMS.has(raw.team)) {
      throw new Error('team 必须是合法的队伍');
    }
    option.team = raw.team as RegistrationOption['team'];
  }
  if ('alignment' in raw) {
    if (raw.alignment !== 'good' && raw.alignment !== 'evil') {
      throw new Error('alignment 只能是 good 或 evil');
    }
    option.alignment = raw.alignment;
  }
  if (allowed.length === 0) return option;
  if (keys.length === 0) throw new Error('allowed 非空时不能返回空对象');
  const matches = allowed.some((candidate) => {
    const record = candidate as Record<string, unknown>;
    return keys.every((key) => record[key] !== undefined && record[key] === raw[key]);
  });
  if (!matches) throw new Error('登记答案必须是 allowed 中某一条的逐维子集');
  return option;
}
