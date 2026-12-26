import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { AiTrialUnavailableReason, TrialReservationInput } from '@ticktale/accounts';
import type { AccountId } from '@ticktale/core';
import type { LlmModelCredential, LlmPlayerOptions, ModelRequestObserver } from '@ticktale/llm';
import type { AbortSignalLike, ChatFetch, RequestReceipt } from '@ticktale/llm/client';
import { consoleLogger, safeFailure, type Logger } from '../../../infrastructure/logger.js';
import { modelFetch, type ModelFetch } from '../../../infrastructure/model-fetch.js';
import type { AccountServices } from '../../accounts/services.js';

type PlayerGate = NonNullable<LlmPlayerOptions['reserveAttempt']>;
interface Attempt {
  id: string;
  prepared?: ChatFetch;
  reserved?: boolean;
  dispatched?: boolean;
  sent?: boolean;
  start?: () => void;
  finish?: (receipt: RequestReceipt) => void;
  done: () => void;
}

interface Invocation {
  personalUrl?: string;
  trial?: { url: string; input: Omit<TrialReservationInput, 'attemptId'> };
  attempt?: Attempt;
  settlements: Promise<void>[];
}

// 两个 provider 都会逐字段复制凭据。按每次 speak / decide 隔离选择，修复请求另建 attempt。
const invocations = new AsyncLocalStorage<Invocation>();

// 只重试幂等账本操作，绝不重新调用模型。立即重试一次后保留进程内的退避任务。
async function reconcile(id: string, work: () => Promise<void>, logger: Pick<Logger, 'error'>, delay = 0): Promise<void> {
  try {
    await work();
  } catch (error) {
    try { logger.error(`trial ledger retry ${id}`, safeFailure(error)); }
    catch { consoleLogger.error('trial ledger retry', safeFailure(error)); }
    if (!delay) return reconcile(id, work, logger, 1000);
    setTimeout(() => void reconcile(id, work, logger, Math.min(delay * 2, 60_000)), delay).unref();
  }
}

export function formatTrialBlockedMessage(reason: AiTrialUnavailableReason): string {
  switch (reason) {
    case 'account-exhausted':
      return '当前账号的今日免费体验额度已用完，每天北京时间 04:00 自动刷新。你也可以前往「设置 → AI 配置」切换为自己的模型。';
    case 'site-daily-exhausted':
      return '全站今日免费体验额度已达上限，每天北京时间 04:00 自动刷新。你也可以前往「设置 → AI 配置」切换为自己的模型。';
    case 'account-disabled':
      return '当前账号暂不可使用平台免费体验，请前往「设置 → AI 配置」切换为自己的模型配置。';
    case 'seat-limit':
      return '当前房间 AI 席位数超过平台免费体验限制，请减少 AI 席位或切换为自己的模型配置。';
    default:
      return '平台免费体验通道当前不可用，请前往「设置 → AI 配置」配置自己的模型。';
  }
}

/**
 * Resolves credentials strictly according to the room owner's selected source
 * ('trial' vs 'personal') without silently crossing over to personal paid keys.
 */
export function createOwnerAiCredentials(options: {
  readonly services: Pick<AccountServices, 'aiSettings' | 'aiTrial'>;
  readonly ownerId: AccountId;
  readonly aiSeatCount?: number;
  readonly onTrialBlocked?: (reason: AiTrialUnavailableReason, message: string) => void;
  readonly fetch?: ChatFetch;
  readonly trackSettlement?: (work: Promise<void>) => void;
  readonly logger?: Pick<Logger, 'error'>;
}) {
  const transport: ChatFetch & Partial<ModelFetch> = options.fetch ?? modelFetch;
  const trial = options.services.aiTrial;
  const logger = options.logger ?? consoleLogger;
  const reportedReasons = new Set<AiTrialUnavailableReason>();

  async function loadCredentials(): Promise<readonly LlmModelCredential[]> {
    let personal: readonly LlmModelCredential[] = [];
    try {
      personal = await options.services.aiSettings.credentials(options.ownerId);
    } catch {
      personal = [];
    }
    const resolved = await options.services.aiTrial.resolveTrialCredentialForAccount(options.ownerId, {
      ...(options.aiSeatCount !== undefined ? { aiSeatCount: options.aiSeatCount } : {}),
      hasPersonalCredentials: personal.length > 0,
    });
    const scope = invocations.getStore();
    if (resolved.source === 'personal') {
      if (scope && personal.length === 1) scope.personalUrl = personal[0]!.baseUrl.trim();
      return personal;
    }
    if (resolved.blockedReason) {
      if (!reportedReasons.has(resolved.blockedReason)) {
        reportedReasons.add(resolved.blockedReason);
        options.onTrialBlocked?.(resolved.blockedReason, formatTrialBlockedMessage(resolved.blockedReason));
      }
      return [];
    }
    if (scope) {
      const credential = resolved.credentials[0];
      if (!resolved.reservation || !credential || resolved.credentials.length !== 1) return [];
      scope.trial = { url: credential.baseUrl.trim(), input: resolved.reservation };
    }
    return resolved.credentials;
  }

  async function run<T>(invoke: () => Promise<T>): Promise<T> {
    const scope: Invocation = { settlements: [] };
    try {
      return await invocations.run(scope, invoke);
    } finally {
      await Promise.all(scope.settlements);
    }
  }

  function currentAttempt(scope: Invocation): Attempt {
    if (scope.attempt) return scope.attempt;
    let done!: () => void;
    const pending = new Promise<void>(resolve => { done = resolve; });
    options.trackSettlement?.(pending);
    return scope.attempt = { id: randomUUID(), done };
  }

  function finish(scope: Invocation, attempt: Attempt, receipt?: RequestReceipt) {
    if (scope.attempt !== attempt) return;
    scope.attempt = undefined;
    const { id } = attempt;
    const tokens = {
      inputTokens: receipt?.usage?.inputTokens ?? 0,
      cachedTokens: receipt?.usage?.cachedInputTokens ?? 0,
      outputTokens: receipt?.usage?.outputTokens ?? 0,
    };
    const work = attempt.dispatched ? () => trial.settle(id, tokens) : () => trial.cancel(id);
    if (attempt.reserved) scope.settlements.push(reconcile(id, work, logger).finally(attempt.done));
    else attempt.done();
    if (receipt) attempt.finish?.(receipt);
  }

  async function reserve(scope: Invocation, attempt: Attempt, signal: AbortSignalLike) {
    if (signal.aborted || !scope.trial) return false;
    // 若提交后响应丢失，也可安全按本次 UUID 尝试取消仍处于 reserved 的记录。
    attempt.reserved = true;
    attempt.reserved = await trial.reserve({ ...scope.trial.input, attemptId: attempt.id });
    return attempt.reserved && !signal.aborted;
  }

  function wrapReserveAttempt(admit: PlayerGate): PlayerGate {
    return async (task, requestId, weight, signal) => {
      const scope = invocations.getStore();
      if (!scope || (!scope.trial && !transport.prepare)) return admit(task, requestId, weight, signal);
      const url = scope.trial?.url ?? scope.personalUrl;
      // 多个个人凭据可能走备用模型，待 provider 确定本次实际地址后再解析。
      const prepared = url && transport.prepare ? await transport.prepare(url, signal) : url ? transport : undefined;
      if (signal.aborted) return false;
      const release = await admit(task, requestId, weight, signal);
      if (!release) return false;
      const attempt = currentAttempt(scope);
      attempt.prepared = prepared;
      let accepted = false;
      try {
        accepted = scope.trial ? await reserve(scope, attempt, signal) : !signal.aborted;
        if (!accepted) return false;
        return status => {
          try { finish(scope, attempt); }
          finally { release(attempt.sent ? status : 'unused'); }
        };
      } finally {
        if (!accepted) {
          try { finish(scope, attempt); }
          finally { release('unused'); }
        }
      }
    };
  }

  const fetch: ChatFetch = async (url, init) => {
    const scope = invocations.getStore();
    if (!scope) throw new Error('missing model invocation');
    if (!scope.trial && !transport.prepare) return transport(url, init);
    const attempt = currentAttempt(scope);
    if (init.signal.aborted || (scope.trial && url !== scope.trial.url)) throw new Error('invalid model request');
    // 说书人没有玩家房间预算钩子，在同一发送边界完成地址校验和预占。
    if (!attempt.prepared) {
      attempt.prepared = transport.prepare ? await transport.prepare(url, init.signal) : transport;
      if (scope.trial && !await reserve(scope, attempt, init.signal)) throw new Error('trial quota exhausted');
    }
    if (scope.trial) {
      if (!attempt.reserved || !await trial.dispatch(attempt.id)) throw new Error('trial dispatch denied');
      attempt.dispatched = true;
    }
    if (init.signal.aborted) throw new Error('model request cancelled');
    attempt.sent = true;
    try { attempt.start?.(); } catch { /* 统计异常不能触发退款或重发。 */ }
    return attempt.prepared(url, init);
  };

  function wrapOnRequest(observer?: ModelRequestObserver): ModelRequestObserver {
    return (info, origin) => {
      const scope = invocations.getStore();
      if (!scope || (!scope.trial && !transport.prepare)) return observer?.(info, origin) ?? (() => {});
      // 玩家在调用 fetch 后同步通知，说书人在调用前通知。只在派发成功时启动统计。
      const attempt = currentAttempt(scope);
      attempt.start = () => { attempt.finish = observer?.(info, origin); };
      if (attempt.sent) attempt.start();
      return receipt => finish(scope, attempt, receipt);
    };
  }

  return { run, loadCredentials, wrapReserveAttempt, fetch, wrapOnRequest };
}
