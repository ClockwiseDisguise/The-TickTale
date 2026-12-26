import { createModelTrace, resolveTraceProvider, type ModelTraceObserver } from '../client/model-trace.js';
import {
  ChatCompletionError, DEFAULT_CHAT_TIMEOUT_MS, isOpenAiReasoningModel, observeModelRequest, requestChatCompletion, resolveChatThinking, resolveMaxOutputTokens,
  type AbortSignalLike, type ChatFetch, type ChatThinkingMode, type LlmModelCredential, type ModelAttemptGate,
  type ModelAttemptReservation, type ModelAttemptWeight, type ModelRequestObserver, type PromptMessage, type RequestAttempt,
} from '../client/chat-completion.js';
import { snapshotPlayerContext, snapshotPlayerTask } from './context.js';
import { parseTurnOutput } from './contract.js';
import { DecisionCandidateError } from './decision.js';
import { decodePlayerResponse, recoverTurnOutput } from './recovery.js';
import { PlayerPromptOverflow } from './prompt-budget.js';
import { buildFixedPrompt, buildPlayerMessages, type FixedPrompt, type PlayerContent } from './prompts.js';
import { detectVisibleRiskFlags } from './risk-guard.js';
import { isCourtSpeech, isLightweightDecisionTask } from './task-policy.js';
import type {
  LlmPlayer, PlayerActionAnswer, PlayerActionTask, PlayerCallOptions, PlayerContext, PlayerRequestTask,
  PlayerSpeechTask, PlayerTask, PlayerTurnResult, PublicRoleCard, SpeechAnswer,
} from './types.js';

export const DEFAULT_PLAYER_MAX_TOKENS = 4096;
const DEFAULT_PLAYER_THINKING_MAX_TOKENS = 8192;
const DEFAULT_PLAYER_DECISION_MAX_TOKENS = 512;
const DEFAULT_PLAYER_REASONING_DECISION_MAX_TOKENS = 2048;
const DEFAULT_PLAYER_TURN_BUDGET_MS = 30_000;
const DEFAULT_PLAYER_THINKING_TIMEOUT_MS = 60_000;
const COURT_SPEECH_MIN_MS = 4_500;
const COURT_URGENT_MS = 8_000;
const THINKING_WINDOW_MARGIN_MS = 5_000;
const NON_RETRYABLE_AUTH_STATUSES = new Set([401, 402, 403]);

export type LlmPlayerFailure = 'invalid-request' | 'cancelled' | 'timeout' | 'capacity'
  | 'no-credentials' | 'unavailable' | 'budget' | 'failed';

export interface LlmPlayerCallMetrics {
  readonly callType: 'speak' | 'decide';
  readonly route: 'model';
  readonly outcome: 'success' | LlmPlayerFailure;
  /** Credential entries that started an HTTP request. */
  readonly attempts: number;
  /** Physical HTTP requests, including a retry on the same credential. */
  readonly requests: number;
  readonly durationMs: number;
  readonly inputChars: number;
}

export interface LlmPlayerOptions {
  readonly content: PlayerContent;
  readonly scriptRoleIds: readonly string[];
  readonly scriptRoles: readonly PublicRoleCard[];
  readonly loadCredentials: () => Promise<readonly LlmModelCredential[]>;
  readonly onRequest?: ModelRequestObserver;
  readonly onTrace?: ModelTraceObserver;
  readonly reserveAttempt?: (task: PlayerRequestTask, requestId: string, weight: ModelAttemptWeight,
    signal: AbortSignalLike) => ModelAttemptReservation | Promise<ModelAttemptReservation>;
  readonly timeoutMs?: number;
  readonly thinkingTimeoutMs?: number;
  readonly speechMinRemainingMs?: number;
  readonly thinkingSpeechMinRemainingMs?: number;
  readonly totalBudgetMs?: number;
  readonly maxTokens?: number;
  readonly temperature?: number;
  readonly thinking?: ChatThinkingMode;
  /** Local UTF-16 character limit for combined message contents, including any format-retry instruction. */
  readonly inputCapacityChars?: number;
  readonly fetch?: ChatFetch;
  readonly now?: () => number;
  readonly onCall?: (metrics: LlmPlayerCallMetrics) => void;
}

export class LlmPlayerError extends Error {
  readonly httpStatus?: number;
  constructor(readonly reason: LlmPlayerFailure, readonly attempts: number, readonly requests: number,
    message = `AI 玩家调用失败 (${reason})`, httpStatus?: number) {
    super(message);
    this.name = 'LlmPlayerError';
    if (httpStatus !== undefined) this.httpStatus = httpStatus;
  }
}

export class LlmPlayerCapacityError extends LlmPlayerError {
  constructor(readonly inputChars: number, readonly capacityChars: number, attempts: number, requests: number) {
    super('capacity', attempts, requests, `AI 玩家完整输入为 ${inputChars} 字符，超过 ${capacityChars} 字符容量`);
    this.name = 'LlmPlayerCapacityError';
  }
}

interface Controller { readonly signal: AbortSignalLike; abort(reason?: string): void }
const runtime = globalThis as unknown as {
  fetch?: ChatFetch;
  setTimeout(handler: () => void, ms: number): unknown;
  clearTimeout(timer: unknown): void;
  AbortController: new () => Controller;
};

function assertPositiveInteger(name: string, value: number) {
  if (!Number.isSafeInteger(value) || value < 1) throw new RangeError(`${name} 必须是正整数`);
}

function matchesRequestTask(task: PlayerTask, requestTask: PlayerRequestTask): boolean {
  if (task.kind === 'speech') return task.channel === 'public' ? requestTask === 'public-chat'
    : requestTask === 'ai-private-chat' || requestTask === 'human-private-chat';
  if (task.kind === 'nominate') return requestTask === 'nomination';
  if (task.kind === 'vote') return requestTask === 'vote';
  return requestTask === 'ability';
}

function notifySafely(callback: () => void) {
  try { void Promise.resolve(callback()).catch(() => {}); }
  catch { /* Accounting callbacks cannot change the turn result. */ }
}

function jsonSyntaxRepairReason(message: string): string {
  // The native diagnostic can include model output. Keep only its location or a fixed description.
  if (message === 'Unexpected end of JSON input') return 'JSON 语法错误，答复提前结束';
  const location = / at position \d+ \(line (\d+) column (\d+)\)$/u.exec(message);
  return location ? `JSON 语法错误，第 ${location[1]} 行第 ${location[2]} 列` : 'JSON 语法错误，请检查引号、逗号和括号';
}

/** The host owns accepted state and supplies the authorized context for every turn. */
export function createLlmPlayer(options: LlmPlayerOptions): LlmPlayer {
  const { content, inputCapacityChars, loadCredentials, reserveAttempt, onRequest, onCall, fetch, thinking, temperature,
    timeoutMs: explicitTimeoutMs, thinkingTimeoutMs: explicitThinkingTimeoutMs, totalBudgetMs: explicitTotalBudgetMs,
    maxTokens: explicitMaxTokens, now = Date.now } = options;
  const thinkingTimeoutMs = explicitThinkingTimeoutMs ?? explicitTimeoutMs ?? DEFAULT_PLAYER_THINKING_TIMEOUT_MS;
  const thinkingWindowMs = thinkingTimeoutMs + THINKING_WINDOW_MARGIN_MS;
  const { speechMinRemainingMs = 4_000, thinkingSpeechMinRemainingMs = 12_000 } = options;
  assertPositiveInteger('speechMinRemainingMs', speechMinRemainingMs);
  assertPositiveInteger('thinkingSpeechMinRemainingMs', thinkingSpeechMinRemainingMs);
  if (explicitTimeoutMs !== undefined) assertPositiveInteger('timeoutMs', explicitTimeoutMs);
  if (explicitThinkingTimeoutMs !== undefined) assertPositiveInteger('thinkingTimeoutMs', explicitThinkingTimeoutMs);
  if (explicitTotalBudgetMs !== undefined) assertPositiveInteger('totalBudgetMs', explicitTotalBudgetMs);
  if (explicitMaxTokens !== undefined) assertPositiveInteger('maxTokens', explicitMaxTokens);
  if (inputCapacityChars !== undefined) assertPositiveInteger('inputCapacityChars', inputCapacityChars);
  if (temperature !== undefined && (!Number.isFinite(temperature) || temperature < 0 || temperature > 2)) {
    throw new RangeError('temperature 必须在 0–2 之间');
  }

  const script = {
    scriptRoleIds: [...options.scriptRoleIds],
    scriptRoles: options.scriptRoles.map(({ id, name, ability, category }) => ({ id, name, ability, category })),
  };
  const requestObserver: ModelRequestObserver | undefined = onRequest && ((info, origin) => {
    const finish = onRequest(info, origin);
    return receipt => notifySafely(() => finish(receipt));
  });
  let cached: { role: PlayerContext['self']['role']; alignment: PlayerContext['self']['alignment'];
    bluffRoleId: string | null; playerCount: number; fixed: FixedPrompt } | undefined;

  function fixedPrompt({ self: { role, alignment }, board, strategy }: PlayerContext): FixedPrompt {
    const selected = strategy.bluff?.roleId ?? null;
    const bluffRoleId = selected === role ? null : selected;
    const playerCount = board.length;
    if (cached && cached.role === role && cached.alignment === alignment && cached.bluffRoleId === bluffRoleId
      && cached.playerCount === playerCount) return cached.fixed;
    const fixed = buildFixedPrompt(content, { ...script, perceivedRole: role, perceivedAlignment: alignment, bluffRoleId, playerCount });
    cached = { role, alignment, bluffRoleId, playerCount, fixed };
    return fixed;
  }

  function invoke(callType: 'speak', input: PlayerContext, task: PlayerSpeechTask, call: PlayerCallOptions): Promise<PlayerTurnResult<SpeechAnswer>>;
  function invoke(callType: 'decide', input: PlayerContext, task: PlayerActionTask, call: PlayerCallOptions): Promise<PlayerTurnResult<PlayerActionAnswer>>;
  async function invoke(callType: 'speak' | 'decide', input: PlayerContext, inputTask: PlayerTask,
    call: PlayerCallOptions): Promise<PlayerTurnResult<SpeechAnswer | PlayerActionAnswer>> {
    const started = now();
    let attempts = 0;
    let requests = 0;
    let inputChars = 0;
    let outcome: LlmPlayerCallMetrics['outcome'] = 'success';
    const error = (reason: LlmPlayerFailure) => new LlmPlayerError(reason, attempts, requests);
    const signal = call?.signal;
    const ensureActive = (until: number, activeSignal?: AbortSignalLike) => {
      const expired = now() >= until;
      if (signal?.aborted) throw error('cancelled');
      if (expired || activeSignal?.aborted) throw error('timeout');
    };

    // A transport can keep settling independently after the turn stopped waiting for it.
    async function waitUntil<T>(until: number, work: (activeSignal: AbortSignalLike) => Promise<T>): Promise<T> {
      ensureActive(until);
      const controller = new runtime.AbortController();
      let timer: unknown;
      let abort: (() => void) | undefined;
      try {
        const stopped = new Promise<never>((_resolve, reject) => {
          const stop = (reason: 'cancelled' | 'timeout') => {
            reject(error(reason));
            controller.abort(reason);
          };
          abort = () => stop('cancelled');
          signal?.addEventListener?.('abort', abort, { once: true });
          timer = runtime.setTimeout(() => stop('timeout'), Math.max(1, until - now()));
        });
        const pending = (async () => {
          ensureActive(until);
          return work(controller.signal);
        })();
        const value = await Promise.race([stopped, pending]);
        ensureActive(until);
        return value;
      } catch (failure) {
        ensureActive(until);
        throw failure;
      } finally {
        runtime.clearTimeout(timer);
        if (abort) signal?.removeEventListener?.('abort', abort);
      }
    }

    const checkCapacity = (messages: readonly PromptMessage[]) => {
      const size = messages.reduce((sum, message) => sum + message.content.length, 0);
      if (inputCapacityChars !== undefined && size > inputCapacityChars) {
        throw new LlmPlayerCapacityError(size, inputCapacityChars, attempts, requests);
      }
      return size;
    };

    try {
      if (signal?.aborted) throw error('cancelled');
      if (!call) throw error('invalid-request');
      const { gameId, playerId, requestId, requestTask } = call;
      let deadlineAt = call.deadlineAt;
      const courtFloor = call.courtSpeechMinRemainingMs ?? COURT_SPEECH_MIN_MS;
      if ([gameId, playerId, requestId].some(id => typeof id !== 'string' || !id.length)
        || !Number.isSafeInteger(courtFloor) || courtFloor < 1
        || (deadlineAt !== undefined && !Number.isFinite(deadlineAt))) throw error('invalid-request');
      const turnDeadlineFor = (mode: ChatThinkingMode | undefined) =>
        Math.min(started + (explicitTotalBudgetMs ?? (mode === 'enabled'
          ? Math.max(60_000, thinkingWindowMs) : DEFAULT_PLAYER_TURN_BUDGET_MS)), deadlineAt ?? Infinity);
      const requestedDeadline = turnDeadlineFor(thinking);
      ensureActive(requestedDeadline);

      let styleAngle: string | undefined;
      let context: PlayerContext, task: PlayerTask, fixed: FixedPrompt, initialMessages: readonly PromptMessage[];
      try {
        context = snapshotPlayerContext(input);
        task = snapshotPlayerTask(inputTask);
        if ((callType === 'speak') !== (task.kind === 'speech') || !matchesRequestTask(task, requestTask)) {
          throw new Error('玩家任务与调用类型不匹配');
        }
        fixed = fixedPrompt(context);
        if (task.kind === 'vote' || task.kind === 'nominate') {
          const visible = detectVisibleRiskFlags(context, task, fixed.scriptRoleIds);
          if (visible.length) task = { ...task, riskAlerts: [...new Set([...task.riskAlerts ?? [], ...visible])] };
        }
        initialMessages = buildPlayerMessages(content, fixed, context, task, { onStyle: angle => { styleAngle = angle; } });
      } catch (failure) {
        if (failure instanceof PlayerPromptOverflow) throw failure;
        throw error('invalid-request');
      }
      const lightweightDecision = isLightweightDecisionTask(task);
      const court = isCourtSpeech(task);
      const guarded = (task.kind === 'vote' || task.kind === 'nominate') && !!task.riskAlerts?.length;
      const initialDeadline = lightweightDecision ? turnDeadlineFor('disabled') : requestedDeadline;
      ensureActive(initialDeadline);
      const initialSize = checkCapacity(initialMessages);
      const scope = { seats: context.board.map(seat => seat.seat), selfSeat: context.self.seat, day: context.day, roleIds: fixed.scriptRoleIds,
        maxBubbles: court ? 1 as const : content.personas.cards[context.persona.cardId]!.maxBubbles };
      const origin = { day: context.day, ...(task.kind === 'speech' && { speechOpportunityId: requestId }) };

      const traceOrigin = { task: requestTask, requestId, day: context.day, roleId: context.self.role,
        promptDigest: content.prompts.digest, contentDigest: content.strategies.digest };
      let credentials: readonly LlmModelCredential[];
      try {
        credentials = (await waitUntil(initialDeadline, loadCredentials)).map(row => ({
          ...(row.provider === undefined ? {} : { provider: row.provider.trim() }),
          baseUrl: row.baseUrl.trim(), apiKey: row.apiKey.trim(), model: row.model.trim(),
          ...(row.thinking === undefined ? {} : { thinking: row.thinking }),
          ...(row.reasoningEffort === undefined ? {} : { reasoningEffort: row.reasoningEffort }),
          ...(row.maxTokens === undefined ? {} : { maxTokens: row.maxTokens }),
          ...(row.capabilities === undefined ? {} : { capabilities: structuredClone(row.capabilities) }),
        })).filter(row => row.baseUrl && row.apiKey && row.model);
      } catch (failure) {
        if (failure instanceof LlmPlayerError) throw failure;
        throw error('unavailable');
      }
      ensureActive(initialDeadline);
      if (!credentials.length) throw error('no-credentials');

      let attempt: RequestAttempt = 'initial';
      let repairReason: string | DecisionCandidateError | undefined;
      let credential = credentials[0]!;
      let lastStartedCredential: LlmModelCredential | undefined;
      let deadline = initialDeadline;
      for (let turn = 0; turn < 2; turn++) {
        const canDisableThinking = credential.capabilities?.thinking;
        const urgentSpeech = court && deadlineAt !== undefined && deadlineAt - now() < COURT_URGENT_MS;
        const fastPath = lightweightDecision || urgentSpeech;
        const lowerEffort = fastPath && (urgentSpeech || isOpenAiReasoningModel(credential.model)
          || (task.kind === 'nominate' && task.nominationFallback)
          || (task.kind === 'vote' && (task.prefetched || (deadlineAt !== undefined && deadlineAt - now() < 7_000))));
        const efforts = credential.capabilities?.reasoningEfforts ?? [];
        const attemptReasoningEffort = lowerEffort && efforts.includes('low') ? 'low'
          : guarded && (!credential.reasoningEffort || !efforts.includes(credential.reasoningEffort))
            ? efforts[0] : credential.reasoningEffort;
        const effectiveThinking = resolveChatThinking({ ...credential,
          reasoningEffort: attemptReasoningEffort,
          thinking: canDisableThinking && (guarded || fastPath) ? (guarded ? 'enabled' : 'disabled') : thinking ?? credential.thinking,
        });
        if (task.kind !== 'speech' && effectiveThinking === 'enabled' && call.requestThinkingWindow) {
          call.requestThinkingWindow(Math.min(thinkingWindowMs, explicitTotalBudgetMs ?? Infinity));
          deadlineAt = call.deadlineAt;
        }
        deadline = turnDeadlineFor(effectiveThinking);
        ensureActive(deadline);
        const isRepair = attempt === 'repair';
        // A format retry needs final JSON, not a second full reasoning trace. Keep
        // the original turn deadline even though this physical attempt is faster.
        const attemptThinking = isRepair && !guarded && effectiveThinking === 'enabled' && canDisableThinking ? 'disabled' : effectiveThinking;
        const decisionCeiling = isOpenAiReasoningModel(credential.model) || attemptThinking === 'enabled'
          ? DEFAULT_PLAYER_REASONING_DECISION_MAX_TOKENS
          : DEFAULT_PLAYER_DECISION_MAX_TOKENS;
        const maxTokens = fastPath ? Math.min(
          decisionCeiling, explicitMaxTokens ?? Infinity,
          credential.maxTokens ?? Infinity, credential.capabilities?.maxOutputTokens ?? Infinity,
        ) : resolveMaxOutputTokens({ ...credential, maxTokens: explicitMaxTokens ?? credential.maxTokens },
          attemptThinking === 'enabled' ? DEFAULT_PLAYER_THINKING_MAX_TOKENS : DEFAULT_PLAYER_MAX_TOKENS);
        const messages = isRepair ? buildPlayerMessages(content, fixed, context, task, { repair: true, repairReason }) : initialMessages;
        ensureActive(deadline);
        const size = isRepair ? checkCapacity(messages) : initialSize;
        const nonThinkingTimeoutMs = explicitTimeoutMs ?? (lightweightDecision ? DEFAULT_PLAYER_TURN_BUDGET_MS : DEFAULT_CHAT_TIMEOUT_MS);
        const attemptTimeoutMs = attemptThinking === 'enabled' ? thinkingTimeoutMs : nonThinkingTimeoutMs;
        const attemptDeadline = Math.min(now() + attemptTimeoutMs, deadline);
        const minRemainingMs = court ? courtFloor : attemptThinking === 'enabled' ? thinkingSpeechMinRemainingMs : speechMinRemainingMs;
        if (!court && task.kind === 'speech' && turn === 0 && call.onSpeechWindow) {
          notifySafely(() => call.onSpeechWindow!(minRemainingMs));
        }
        const speechWindowClosed = () => task.kind === 'speech' && deadlineAt !== undefined && deadlineAt - now() < minRemainingMs;
        if (speechWindowClosed()) throw error('timeout');
        const reserve: ModelAttemptGate | undefined = reserveAttempt && (async (weight, attemptSignal) => {
          const reservation = await reserveAttempt(requestTask, requestId, weight, attemptSignal);
          try {
            ensureActive(attemptDeadline);
          } catch (failure) {
            if (reservation) notifySafely(() => reservation('unused'));
            throw failure;
          }
          return reservation && (status => notifySafely(() => reservation(status)));
        });
        const observer = observeModelRequest(requestObserver, { model: credential.model, task: requestTask, attempt }, origin);
        const provider = resolveTraceProvider(credential);
        const trace = createModelTrace(options.onTrace, { ...traceOrigin, model: credential.model, attempt,
          ...(provider === undefined ? {} : { provider }) },
          credentials.map(row => row.apiKey));
        const transport = fetch ?? runtime.fetch;
        const guardedFetch: ChatFetch | undefined = transport && ((url, init) => {
          if (lastStartedCredential !== credential) {
            lastStartedCredential = credential;
            attempts++;
          }
          requests++;
          inputChars += size;
          if (call.onPrompt) notifySafely(() => call.onPrompt!({ inputChars: size, fastPath: fastPath && !guarded }));
          try {
            return transport(url, init);
          } finally {
            notifySafely(observer.onRequestStarted);
          }
        });

        let raw: string;
        try {
          raw = await waitUntil(attemptDeadline, activeSignal => requestChatCompletion({
            trace, beforeDispatch: signal => {
              ensureActive(attemptDeadline, signal);
              if (speechWindowClosed()) throw new ChatCompletionError('timeout', '发言窗口剩余时间不足');
            },
            ...credential,
            ...(attemptReasoningEffort === undefined ? {} : { reasoningEffort: attemptReasoningEffort }),
            messages, maxTokens, temperature, thinking: attemptThinking,
            fetch: guardedFetch, reserveAttempt: reserve,
            timeoutMs: Math.max(1, attemptDeadline - now()), signal: activeSignal,
            onRequestFinished: observer.onRequestFinished,
          }));
        } catch (failure) {
          if (failure instanceof LlmPlayerError) {
            trace?.parsed('skipped');
            throw failure;
          }
          if (!(failure instanceof ChatCompletionError)) throw error('failed');
          if (failure.reason === 'budget') throw error('budget');
          if (failure.reason === 'timeout') throw error('timeout');
          if (failure.reason === 'invalid-response' && task.kind !== 'speech') {
            attempt = 'repair';
          } else if (failure.reason === 'network' || failure.reason === 'http') {
            if (failure.reason === 'http' && failure.status !== undefined && NON_RETRYABLE_AUTH_STATUSES.has(failure.status)) {
              if (turn === 0 && credentials[1]) {
                attempt = 'fallback';
                credential = credentials[1];
                continue;
              }
              throw new LlmPlayerError('failed', attempts, requests, `AI 玩家调用失败 (HTTP ${failure.status})`, failure.status);
            }
            attempt = 'fallback';
            credential = credentials[1] ?? credential;
          } else {
            throw error('failed');
          }
          continue;
        }

        let output: ReturnType<typeof parseTurnOutput>;
        let recoveryFixes: readonly string[] = [];
        let parsedJson = false;
        try {
          const decoded = decodePlayerResponse(raw);
          parsedJson = true;
          const recovered = recoverTurnOutput(decoded.value, task, context, scope);
          output = recovered.output;
          recoveryFixes = [...new Set([...decoded.fixes, ...recovered.fixes])];
        } catch (cause) {
          trace?.parsed('failed');
          ensureActive(attemptDeadline);
          if (task.kind === 'speech') throw error('failed');
          const reason = cause instanceof Error ? cause.message : undefined;
          if (cause instanceof DecisionCandidateError) repairReason = cause;
          else repairReason = reason === undefined || parsedJson ? reason : jsonSyntaxRepairReason(reason);
          attempt = 'repair';
          continue;
        }
        trace?.parsed('succeeded', recoveryFixes.length ? { ...output, recovery: { fixes: recoveryFixes } } : output);
        ensureActive(attemptDeadline);
        return { ...output, gameId, playerId, requestId, ...(styleAngle && 'say' in output.answer && { styleAngle }) };
      }
      ensureActive(deadline);
      throw error('failed');
    } catch (failure) {
      const reported = failure instanceof PlayerPromptOverflow
        ? new LlmPlayerCapacityError(failure.size, failure.limit, attempts, requests)
        : failure instanceof LlmPlayerError ? failure : error('failed');
      outcome = reported.reason;
      throw reported;
    } finally {
      if (onCall) notifySafely(() => onCall({ callType, route: 'model', outcome, attempts, requests, inputChars,
        durationMs: Math.max(0, now() - started) }));
    }
  }

  return {
    speak: (context, task, call) => invoke('speak', context, task, call),
    decide: (context, task, call) => invoke('decide', context, task, call),
  };
}
