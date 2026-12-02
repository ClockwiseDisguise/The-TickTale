import type {
  LlmRequestComplete, LlmRequestDetail, LlmRequestMetadata, LlmRequestOutcome, LlmRequestStart,
} from '@ticktale/accounts';

export const emptyLlmBodies = {
  requestBody: null, responseBody: null, responseText: null, parsedResult: null, executionResult: null, error: null,
} as const;

export function llmRequestStart(input: LlmRequestStart): LlmRequestDetail {
  const { attemptId, requestId, kind, gameId, roomId, actorId, actorKind, seat, day, task, model, startedAt } = input;
  return {
    ...emptyLlmBodies, attemptId, requestId, kind, gameId, roomId, actorId, actorKind, seat, day, task, model, startedAt,
    provider: input.provider ?? null,
    roleId: input.roleId ?? null, promptDigest: input.promptDigest ?? null, contentDigest: input.contentDigest ?? null,
    requestBody: input.requestBody ?? null,
    completedAt: null, durationMs: null, usage: null, status: 'pending',
    parseStatus: 'pending', executionStatus: 'unknown', expired: false,
  };
}

export function llmRequestCompletion(request: Pick<LlmRequestDetail, 'expired'>, completion: LlmRequestComplete) {
  const error = completion.error;
  return {
    status: completion.status, completedAt: completion.completedAt, durationMs: completion.durationMs ?? null,
    usage: completion.usage ?? null,
    responseBody: request.expired ? null : completion.responseBody ?? null,
    responseText: request.expired ? null : completion.responseText ?? null,
    error: request.expired || !error ? null
      : { code: error.code, ...(error.message === undefined ? {} : { message: error.message }) },
  };
}

export function llmRequestOutcome(
  request: Pick<LlmRequestDetail, 'expired' | 'parseStatus' | 'executionStatus' | 'parsedResult' | 'executionResult'>,
  outcome: LlmRequestOutcome,
) {
  const saveParse = request.parseStatus === 'pending' && outcome.parseStatus !== undefined;
  const saveExecution = request.executionStatus === 'unknown' && outcome.executionStatus !== undefined;
  return {
    parseStatus: saveParse ? outcome.parseStatus! : request.parseStatus,
    executionStatus: saveExecution ? outcome.executionStatus! : request.executionStatus,
    parsedResult: request.expired ? null : saveParse ? outcome.parsedResult ?? null : request.parsedResult,
    executionResult: request.expired ? null : saveExecution ? outcome.executionResult ?? null : request.executionResult,
  };
}

export function llmRequestMetadata(request: LlmRequestDetail): LlmRequestMetadata {
  const {
    requestBody: _request, responseBody: _response, responseText: _text,
    parsedResult: _parsed, executionResult: _execution, error: _error, ...metadata
  } = request;
  return metadata;
}

export function llmLateReceipt(request: Pick<LlmRequestDetail, 'status' | 'expired' | 'error' | 'responseText' | 'responseBody' | 'usage'>,
  receipt: Pick<LlmRequestComplete, 'usage' | 'responseBody' | 'responseText'>) {
  if (request.status !== 'cancelled' && request.status !== 'failed') return;
  if (!request.expired && !['aborted', 'timeout', 'http'].includes(request.error?.code ?? '')) return;
  return { usage: request.usage ?? receipt.usage ?? null,
    responseBody: request.expired ? null : request.responseBody ?? receipt.responseBody ?? null,
    responseText: request.expired ? null : request.responseText ?? receipt.responseText ?? null };
}
