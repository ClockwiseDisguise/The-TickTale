import type { GameId, RoleId, RoomId } from '@ticktale/core';
import type { RecordsPage } from './game-archive.js';

export const DEFAULT_LLM_BODY_RETENTION_MS = 7 * 24 * 60 * 60 * 1_000;

export type LlmAttemptKind = 'initial' | 'repair' | 'fallback';
export type LlmActorKind = 'player' | 'storyteller';
export type LlmRequestStatus = 'pending' | 'succeeded' | 'failed' | 'cancelled';
export type LlmParseStatus = 'pending' | 'succeeded' | 'failed' | 'skipped' | 'interrupted';
export type LlmExecutionStatus = 'unknown' | 'accepted' | 'rejected' | 'cancelled' | 'expired' | 'silent';

export interface LlmRequestUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  /** 未上报时省略，不能视为零命中。已包含在 inputTokens 中。 */
  readonly cachedInputTokens?: number;
}

export interface LlmUsageSummary {
  readonly requestCount: number;
  readonly succeededCount: number;
  readonly failedCount: number;
  readonly cancelledCount: number;
  readonly pendingCount: number;
  readonly usageReportedCount: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReportedCount: number;
  readonly cacheEligibleInputTokens: number;
  readonly cachedInputTokens: number;
  readonly models: readonly string[];
}

export interface LlmRequestError {
  readonly code: string;
  readonly message?: string;
}

export interface LlmRequestIdentity {
  readonly attemptId: string;
  readonly requestId: string;
  readonly kind: LlmAttemptKind;
  readonly gameId: GameId;
  readonly roomId: RoomId;
  readonly actorId: string;
  readonly actorKind: LlmActorKind;
  readonly seat: number | null;
  readonly day: number;
  readonly task: string;
  readonly model: string;
  readonly startedAt: number;
}

export interface LlmRequestStart extends LlmRequestIdentity {
  readonly provider?: string | null;
  readonly roleId?: RoleId | null;
  readonly promptDigest?: string | null;
  readonly contentDigest?: string | null;
  /** 传输边界已脱敏的原始正文，保留序列化文本。 */
  readonly requestBody?: string | null;
}

export interface LlmRequestComplete {
  readonly status: Exclude<LlmRequestStatus, 'pending'>;
  readonly completedAt: number;
  readonly durationMs?: number | null;
  readonly usage?: LlmRequestUsage | null;
  readonly responseBody?: string | null;
  readonly responseText?: string | null;
  readonly error?: LlmRequestError | null;
}

export interface LlmRequestOutcome {
  readonly parseStatus?: Exclude<LlmParseStatus, 'pending' | 'interrupted'>;
  readonly executionStatus?: Exclude<LlmExecutionStatus, 'unknown'>;
  /** JSON 序列化后的解析结果。 */
  readonly parsedResult?: unknown;
  readonly executionResult?: unknown;
}

export interface LlmRequestMetadata extends LlmRequestIdentity {
  readonly provider: string | null;
  readonly roleId: RoleId | null;
  readonly promptDigest: string | null;
  readonly contentDigest: string | null;
  readonly completedAt: number | null;
  readonly durationMs: number | null;
  readonly usage: LlmRequestUsage | null;
  readonly status: LlmRequestStatus;
  readonly parseStatus: LlmParseStatus;
  readonly executionStatus: LlmExecutionStatus;
  readonly expired: boolean;
}

export interface LlmRequestDetail extends LlmRequestMetadata {
  readonly requestBody: string | null;
  readonly responseBody: string | null;
  readonly responseText: string | null;
  readonly parsedResult: unknown;
  readonly executionResult: unknown;
  readonly error: LlmRequestError | null;
}

export interface LlmRequestCursor {
  readonly startedAt: number;
  readonly attemptId: string;
}

export interface LlmRequestListQuery {
  readonly limit: number;
  readonly after?: LlmRequestCursor;
  readonly gameId?: GameId;
  readonly actorId?: string;
  readonly actorKind?: LlmActorKind;
  readonly roleId?: RoleId;
  readonly seat?: number;
  readonly task?: string;
  readonly model?: string;
  readonly status?: LlmRequestStatus;
  readonly startedFrom?: number;
  readonly startedTo?: number;
}

/** 读取方须在调用前完成管理员鉴权。采集方须仅传入已脱敏正文。 */
export interface LlmRequestRepository {
  start(request: LlmRequestStart): Promise<void>;
  complete(attemptId: string, completion: LlmRequestComplete): Promise<void>;
  setOutcome(attemptId: string, outcome: LlmRequestOutcome): Promise<void>;
  list(query: LlmRequestListQuery): Promise<RecordsPage<LlmRequestMetadata, LlmRequestCursor>>;
  summarize(gameId: GameId): Promise<LlmUsageSummary>;
  detail(attemptId: string): Promise<LlmRequestDetail | undefined>;
  /** Supplement a settled abort, timeout or HTTP failure without changing its terminal status. */
  attachLateReceipt(attemptId: string, receipt: Pick<LlmRequestComplete, 'usage' | 'responseBody' | 'responseText'>): Promise<void>;
  /** Recover unfinished transport or parse stages after process loss. Returns the number of affected attempts. */
  interruptPending(now: number): Promise<number>;
  expireBodies(now: number, retentionMs?: number): Promise<number>;
}
