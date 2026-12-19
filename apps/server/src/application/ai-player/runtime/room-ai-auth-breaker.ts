import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { LlmPlayerError, type LlmModelCredential, type LlmPlayer } from '@ticktale/llm';

export type FatalAiHttpStatus = 401 | 402 | 403;

export interface AiAuthTripEvent {
  readonly status: FatalAiHttpStatus;
  readonly fingerprint: string;
  readonly message: string;
}

const DEFAULT_COOLDOWN_MS = 60_000;

function isFatalAiHttpStatus(status: number | undefined): status is FatalAiHttpStatus {
  return status === 401 || status === 402 || status === 403;
}

function credentialFingerprint(credentials: readonly LlmModelCredential[]): string {
  const hash = createHash('sha256');
  for (const row of credentials) {
    hash.update(row.baseUrl.trim()).update('\0')
      .update(row.model.trim()).update('\0')
      .update(row.apiKey.trim()).update('\0');
  }
  return hash.digest('hex').slice(0, 16);
}

export function formatAiAuthFailureMessage(status: FatalAiHttpStatus): string {
  if (status === 402) return 'AI 玩家模型余额不足（HTTP 402），已暂停重试；请先充值或前往「设置 → AI 说书人」更换 API Key。';
  if (status === 403) return 'AI 玩家模型无权访问（HTTP 403），已暂停重试；请前往「设置 → AI 说书人」检查密钥权限或模型 ID。';
  return 'AI 玩家模型鉴权失败（HTTP 401），已暂停重试；请前往「设置 → AI 说书人」检查 API Key 或模型 ID。';
}

/**
 * Per-game circuit breaker for non-retryable upstream auth/billing errors (401/402/403).
 * Changing the host's credentials resets the breaker immediately; unchanged credentials
 * pause all seats for a cooldown window and allow a single probe afterwards.
 */
export function createRoomAiAuthBreaker(options: {
  now: () => number;
  cooldownMs?: number;
  onTrip: (event: AiAuthTripEvent) => void;
}) {
  const cooldownMs = options.cooldownMs ?? DEFAULT_COOLDOWN_MS;
  const invocationContext = new AsyncLocalStorage<{ fingerprint?: string; probe?: boolean }>();
  let latestFingerprint: string | undefined;
  let trippedFingerprint: string | undefined;
  let cooldownUntil = 0;
  let probing = false;
  const notifiedFingerprints = new Set<string>();

  function reset() {
    trippedFingerprint = undefined;
    cooldownUntil = 0;
    probing = false;
  }

  function wrapLoadCredentials(
    loadCredentials: () => Promise<readonly LlmModelCredential[]>,
  ): () => Promise<readonly LlmModelCredential[]> {
    return async () => {
      const credentials = await loadCredentials();
      const usable = credentials.filter(row => row.baseUrl.trim() && row.apiKey.trim() && row.model.trim());
      if (!usable.length) return credentials;
      const fingerprint = credentialFingerprint(usable);
      latestFingerprint = fingerprint;
      const store = invocationContext.getStore();
      if (store) store.fingerprint = fingerprint;
      if (trippedFingerprint && trippedFingerprint !== fingerprint) {
        reset();
        return credentials;
      }
      if (trippedFingerprint === fingerprint) {
        if (options.now() < cooldownUntil || probing) {
          throw new LlmPlayerError('unavailable', 0, 0, 'AI 模型鉴权或余额异常，已暂停重试');
        }
        probing = true;
        if (store) store.probe = true;
      }
      return credentials;
    };
  }

  async function guardCall<T>(work: () => Promise<T>): Promise<T> {
    const store: { fingerprint?: string; probe?: boolean } = {};
    return invocationContext.run(store, async () => {
      try {
        const result = await work();
        if (trippedFingerprint && (!store.fingerprint || store.fingerprint === trippedFingerprint)) reset();
        else if (store.probe) probing = false;
        return result;
      } catch (error) {
        if (error instanceof LlmPlayerError && isFatalAiHttpStatus(error.httpStatus)) {
          const fingerprint = store.fingerprint ?? latestFingerprint ?? 'unknown';
          const staleFailure = store.fingerprint !== undefined && latestFingerprint !== undefined
            && store.fingerprint !== latestFingerprint;
          if (store.probe) probing = false;
          if (!staleFailure) {
            trippedFingerprint = fingerprint;
            cooldownUntil = options.now() + cooldownMs;
            probing = false;
            if (!notifiedFingerprints.has(fingerprint)) {
              notifiedFingerprints.add(fingerprint);
              try {
                options.onTrip({
                  status: error.httpStatus,
                  fingerprint,
                  message: formatAiAuthFailureMessage(error.httpStatus),
                });
              } catch { /* Never let notification errors disrupt runtime cleanup. */ }
            }
          }
        } else if (store.probe) {
          probing = false;
        }
        throw error;
      }
    });
  }

  function wrapPlayer(player: LlmPlayer): LlmPlayer {
    return {
      speak: (context, task, call) => guardCall(() => player.speak(context, task, call)),
      decide: (context, task, call) => guardCall(() => player.decide(context, task, call)),
    };
  }

  return { wrapLoadCredentials, wrapPlayer };
}
