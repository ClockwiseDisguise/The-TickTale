export interface RateLimitOptions {
  readonly max: number;
  readonly windowMs: number;
}

export interface RateLimitResult {
  readonly allowed: boolean;
  readonly retryAfterMs: number;
}

export interface RateLimiter {
  consume(key: string, now?: number): RateLimitResult;
}

/**
 * 单进程固定窗口限流。多实例部署时每个实例各自计数，不能替代网关或
 * Redis 上的全局限流；条目数按窗口惰性清理，避免按 IP 无限增长。
 */
export function createRateLimiter(options: RateLimitOptions): RateLimiter {
  const hits = new Map<string, { count: number; resetAt: number }>();
  const maxEntries = 10_000;

  return {
    consume(key, now = Date.now()) {
      if (hits.size >= maxEntries) prune(hits, now);
      const current = hits.get(key);
      if (!current || current.resetAt <= now) {
        hits.set(key, { count: 1, resetAt: now + options.windowMs });
        return { allowed: true, retryAfterMs: 0 };
      }
      if (current.count >= options.max) {
        return { allowed: false, retryAfterMs: current.resetAt - now };
      }
      current.count++;
      return { allowed: true, retryAfterMs: 0 };
    },
  };
}

function prune(hits: Map<string, { count: number; resetAt: number }>, now: number): void {
  for (const [key, entry] of hits) if (entry.resetAt <= now) hits.delete(key);
  // 仍然饱和时清空，宁可短暂放宽也不让内存成为攻击面。
  if (hits.size >= 10_000) hits.clear();
}
