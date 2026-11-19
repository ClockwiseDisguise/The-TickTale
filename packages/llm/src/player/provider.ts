import { observeModelRequest, type ModelRequestObserver, type RequestTask, requestChatCompletion, DEFAULT_CHAT_MAX_TOKENS, DEFAULT_CHAT_TIMEOUT_MS,
  type AbortSignalLike, type ChatFetch, type ChatThinkingMode, type LlmModelCredential, type PromptMessage } from '../client/chat-completion.js';
import { snapshotPlayerContext } from './context.js';
import { prepareTaskKnowledge, projectTaskContext } from './task-context.js';
import { loadSpeechAdvice } from './role-advice.js';
import { MissingSpeechCardError, parseSpeech, prepareSpeech, speechContract } from './chat.js';
import { decisionContract, parseDecision, prepareQuestion } from './decision.js';
import { buildPlayerPrompt, buildPlayerRepairPrompt, type PlayerAnswerContract } from './prompts.js';
import { keys, object } from './validation.js';
import type { LlmPlayer, PlayerCallOptions, PlayerContext, PlayerRoleAdvice, PlayerRoleAdviceLoader, PlayerResult, PlayerTask } from './types.js';

export type LlmPlayerFailure = 'invalid-request' | 'cancelled' | 'timeout' | 'no-credentials' | 'unavailable' | 'failed';
export interface LlmPlayerCallMetrics {
  readonly callType: 'speak' | 'decide';
  readonly route: 'model' | 'fixed';
  readonly outcome: 'success' | LlmPlayerFailure;
  readonly attempts: number;
  readonly requests: number;
  readonly durationMs: number;
  readonly inputChars: number;
}
export interface LlmPlayerOptions {
  readonly onRequest?: ModelRequestObserver;
  readonly loadRoleAdvice?: PlayerRoleAdviceLoader;
  readonly loadCredentials: () => Promise<readonly LlmModelCredential[]>;
  readonly timeoutMs?: number;
  readonly totalBudgetMs?: number;
  readonly maxTokens?: number;
  readonly temperature?: number;
  readonly thinking?: ChatThinkingMode;
  readonly contextMaxChars?: number;
  readonly fetch?: ChatFetch;
  readonly now?: () => number;
  readonly onCall?: (metrics: LlmPlayerCallMetrics) => void;
}
export class LlmPlayerError extends Error {
  constructor(readonly reason: LlmPlayerFailure, readonly attempts: number, readonly requests: number) {
    super(`AI 玩家调用失败 (${reason})`);
    this.name = 'LlmPlayerError';
  }
}

interface Prepared<T> {
  readonly task: PlayerTask;
  readonly contract: PlayerAnswerContract;
  readonly parse: (answer: unknown, context: ReturnType<typeof projectTaskContext>, snapshot: ReturnType<typeof snapshotPlayerContext>) => T;
  readonly fixed?: T;
}
interface Controller { readonly signal: AbortSignalLike; abort(): void }
const runtime = globalThis as unknown as {
  setTimeout(handler: () => void, ms: number): unknown;
  clearTimeout(timer: unknown): void;
  AbortController: new () => Controller;
};

/** Stateless provider. A caller owns memory and commits intents through its own authorized APIs. */
export function createLlmPlayer(options: LlmPlayerOptions): LlmPlayer {
  const now = options.now ?? Date.now;
  const timeoutMs = options.timeoutMs ?? DEFAULT_CHAT_TIMEOUT_MS;
  const totalBudgetMs = options.totalBudgetMs ?? 30_000;
  const maxTokens = options.maxTokens ?? DEFAULT_CHAT_MAX_TOKENS;
  const contextMaxChars = options.contextMaxChars ?? 16_000;
  for (const value of [timeoutMs, totalBudgetMs, maxTokens, contextMaxChars]) {
    if (!Number.isSafeInteger(value) || value < 1) throw new RangeError('调用预算必须是正整数');
  }
  if (options.temperature !== undefined && (!Number.isFinite(options.temperature) || options.temperature < 0 || options.temperature > 2)) {
    throw new RangeError('temperature 必须在 0–2 之间');
  }

  async function invoke<T>(callType: 'speak' | 'decide', requestTask: RequestTask, input: PlayerContext, call: PlayerCallOptions,
    prepare: () => Prepared<T>): Promise<PlayerResult<T>> {
    const started = now();
    let attempts = 0, requests = 0, inputChars = 0;
    let outcome: LlmPlayerCallMetrics['outcome'] = 'success';
    let route: LlmPlayerCallMetrics['route'] = 'model';
    const error = (reason: LlmPlayerFailure) => new LlmPlayerError(reason, attempts, requests);
    try {
      if (call.signal?.aborted) throw error('cancelled');
      if (call.deadlineAt !== undefined && !Number.isFinite(call.deadlineAt)) throw error('invalid-request');
      const deadline = Math.min(started + totalBudgetMs, call.deadlineAt ?? Infinity);
      if (now() >= deadline) throw error('timeout');
      let snapshot: ReturnType<typeof snapshotPlayerContext>, knowledge: ReturnType<typeof prepareTaskKnowledge>, prepared: Prepared<T>;
      let advice: PlayerRoleAdvice[] = [], forcedRoleId: string | undefined;
      const project = () => projectTaskContext(snapshot, prepared.task, Math.min(16_000, contextMaxChars), knowledge, advice, forcedRoleId);
      let context: ReturnType<typeof project>;
      try {
        prepared = prepare();
        snapshot = snapshotPlayerContext(input, prepared.task);
        knowledge = prepareTaskKnowledge(snapshot, prepared.task);
        context = project();
      } catch { throw error('invalid-request'); }
      const active = (signal?: AbortSignalLike) => {
        if (call.signal?.aborted) throw error('cancelled');
        if (now() >= deadline || signal?.aborted) throw error('timeout');
      };
      const result = (intent: T): PlayerResult<T> => ({ gameId: context.gameId, playerId: context.playerId, requestId: prepared.task.id, intent });
      active();
      if (prepared.fixed !== undefined) { route = 'fixed'; return result(prepared.fixed); }
      const buildPrompt = () => buildPlayerPrompt(context, prepared.task, prepared.contract);

      // Guard the entire operation, including credential loading and injected fetches.
      // Cancellation also aborts the active request; late credentials cannot start work.
      const controller = new runtime.AbortController();
      let timer: unknown;
      let abort: () => void = () => {};
      try {
        return await new Promise<PlayerResult<T>>((resolve, reject) => {
          abort = () => { reject(error('cancelled')); controller.abort(); };
          call.signal?.addEventListener?.('abort', abort, { once: true });
          timer = runtime.setTimeout(() => { reject(error('timeout')); controller.abort(); }, Math.max(1, deadline - now()));
          if (call.signal?.aborted) { abort(); return; }
          const work = async () => {
            let credentials: readonly LlmModelCredential[];
            try {
              credentials = (await options.loadCredentials()).map(row => ({ baseUrl: row.baseUrl.trim(), apiKey: row.apiKey.trim(), model: row.model.trim() }))
                .filter(row => row.baseUrl && row.apiKey && row.model);
            } catch { active(controller.signal); throw error('unavailable'); }
            active(controller.signal);
            if (!credentials.length) throw error('no-credentials');
            if (knowledge.speech && options.loadRoleAdvice) {
              const queries = knowledge.speech.queries.filter(q => q.kind === 'play' || q.roleId === knowledge.memory.claimedRoleId || context.coverCandidateIds?.includes(q.roleId));
              advice = await loadSpeechAdvice(options.loadRoleAdvice, queries, controller.signal, deadline, now);
              active(controller.signal);
              if (advice.length) context = project();
            }
            let prompt = buildPrompt();
            for (const credential of credentials) {
              active(controller.signal);
              attempts++;
              let messages: readonly PromptMessage[] = prompt;
              for (let turn = 0; turn < 2; turn++) {
                active(controller.signal);
                let raw: string;
                try {
                  requests++;
                  inputChars += messages.reduce((sum, message) => sum + message.content.length, 0);
                  raw = await requestChatCompletion({ ...credential, messages,
                    ...observeModelRequest(options.onRequest, { model: credential.model, task: requestTask,
                      attempt: turn > 0 ? 'repair' : attempts > 1 ? 'fallback' : 'initial' }), maxTokens, temperature: options.temperature,
                    thinking: options.thinking, timeoutMs: Math.max(1, Math.min(timeoutMs, deadline - now())),
                    signal: controller.signal, fetch: options.fetch });
                } catch { active(controller.signal); break; }
                active(controller.signal);
                try {
                  const envelope = object(JSON.parse(raw.trim().replace(/^```(?:json)?\s*\n?([\s\S]*?)\n?```$/i, '$1')));
                  keys(envelope, ['answer']);
                  if (!Object.hasOwn(envelope, 'answer')) throw new Error('缺少 answer');
                  const intent = prepared.parse(envelope.answer, context, snapshot);
                  active(controller.signal);
                  return result(intent);
                } catch (failure) {
                  if (failure instanceof LlmPlayerError) throw failure;
                  if (turn === 0 && failure instanceof MissingSpeechCardError && forcedRoleId === undefined) {
                    forcedRoleId = failure.roleId;
                    if (options.loadRoleAdvice) {
                      const extra = await loadSpeechAdvice(options.loadRoleAdvice, [{ roleId: forcedRoleId, kind: 'bluff' }], controller.signal, deadline, now);
                      active(controller.signal);
                      advice = [...extra, ...advice];
                    }
                    context = project();
                    prompt = buildPrompt();
                  }
                  // Validation errors contain constraint names, never player content or credentials.
                  const message = failure instanceof SyntaxError ? '需要合法 JSON 对象' : failure instanceof Error ? failure.message : '答案不符合契约';
                  messages = buildPlayerRepairPrompt(prompt, raw, message);
                }
              }
            }
            active(controller.signal);
            throw error('failed');
          };
          void work().then(resolve, reject);
        });
      } finally {
        runtime.clearTimeout(timer);
        call.signal?.removeEventListener?.('abort', abort);
      }
    } catch (failure) {
      const reported = failure instanceof LlmPlayerError ? failure : error('failed');
      outcome = reported.reason;
      throw reported;
    } finally {
      try { options.onCall?.({ callType, route, outcome, attempts, requests, inputChars, durationMs: Math.max(0, now() - started) }); }
      catch { /* Observers cannot change the answer or mask a failure. */ }
    }
  }

  return {
    speak: (context, opportunity, call = {}) => invoke('speak', opportunity.kind === 'reply' ? 'human-private-chat' : opportunity.kind === 'direct' ? 'ai-private-chat' : 'public-chat', context, call, () => {
      const task = prepareSpeech(context, opportunity);
      return { task, contract: speechContract(task), parse: (answer, projected, snapshot) => {
        const cards = projected.scriptRoles.map((card, i) => ({ ...card, mechanics: snapshot.scriptRoles[i]!.mechanics,
          category: /^(镇民|外来者|爪牙|恶魔)。/u.exec(snapshot.scriptRoles[i]!.ability)?.[1] }));
        return parseSpeech(answer, task, cards, projected.self.role, projected.viewpoint.claimedRoleId, projected.players.map(player => player.name));
      } };
    }),
    decide: (context, question, call = {}) => invoke('decide', question.kind === 'nominate' ? 'nomination' : question.kind === 'vote' ? 'vote' : 'ability', context, call, () => {
      const task = prepareQuestion(question);
      return { task, contract: decisionContract(task),
        parse: answer => parseDecision(answer, task), ...(task.kind === 'confirm' ? { fixed: { kind: 'confirm' as const } } : {}) };
    }),
  };
}
