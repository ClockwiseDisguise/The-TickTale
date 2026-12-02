import { randomUUID } from 'node:crypto';
import type { LlmActorKind, LlmExecutionStatus, LlmRequestRepository } from '@ticktale/accounts';
import type { GameId, RoleId, RoomId } from '@ticktale/core';
import type { ModelTraceObserver } from '@ticktale/llm';

interface TraceActor {
  gameId: string;
  roomId: string;
  actorId: string;
  actorKind: LlmActorKind;
  seat: number | null;
}

export function createLlmRequestRecorder(repository: LlmRequestRepository, now: () => number,
  onFailure: (gameId: GameId) => Promise<void>) {
  const writes = new Map<Promise<void>, GameId>();
  function track(gameId: GameId, done: Promise<void>) {
    writes.set(done, gameId);
    const clear = () => { writes.delete(done); };
    void done.then(clear, clear);
  }
  function bind(actor: TraceActor) {
    const gameId = actor.gameId as GameId;
    const active = new Map<string, { id: string; parsed: boolean }>();
    const tails = new Map<string, Promise<void>>();
    function enqueue(id: string, write: () => Promise<void>) {
      const done = (tails.get(id) ?? Promise.resolve()).then(async () => {
        for (let retry = 0; retry < 3; retry++) {
          try { await write(); return; } catch { /* Errors may contain bound body parameters. */ }
        }
        try { await onFailure(gameId); } catch { /* Keep gameplay independent of storage availability. */ }
      });
      tails.set(id, done);
      track(gameId, done);
      void done.finally(() => {
        if (tails.get(id) === done) tails.delete(id);
      });
    }
    const observe: ModelTraceObserver = info => {
      const id = randomUUID(), startedAt = now();
      const attempt = { id, parsed: false };
      active.set(info.requestId, attempt);
      enqueue(id, () => repository.start({ ...actor, gameId, roomId: actor.roomId as RoomId, startedAt, attemptId: id,
        requestId: info.requestId, kind: info.attempt, task: info.task, model: info.model, provider: info.provider, day: info.day,
        roleId: info.roleId as RoleId | undefined, promptDigest: info.promptDigest, contentDigest: info.contentDigest, requestBody: info.requestBody }));
      let interrupted = false;
      return {
        interrupted(reason) {
          interrupted = true;
          const completedAt = now();
          enqueue(id, async () => {
            await repository.complete(id, { status: reason === 'aborted' ? 'cancelled' : 'failed', completedAt,
              durationMs: Math.max(0, completedAt - startedAt), error: { code: reason } });
            await repository.setOutcome(id, { parseStatus: 'skipped' });
          });
        },
        complete(receipt) {
          const completedAt = now();
          const reason = receipt.reason;
          enqueue(id, async () => {
            if (interrupted) {
              await repository.attachLateReceipt(id, receipt);
              return;
            }
            await repository.complete(id, { status: receipt.transportStatus,
              completedAt, durationMs: receipt.durationMs, usage: receipt.usage,
              responseBody: receipt.responseBody, responseText: receipt.responseText,
              error: reason ? { code: reason, ...(receipt.httpStatus && { message: 'HTTP ' + receipt.httpStatus }) } : null });
            if (reason) await repository.setOutcome(id, { parseStatus: reason === 'invalid-response' ? 'failed' : 'skipped' });
          });
          if (receipt.pendingResponseBody) {
            track(gameId, receipt.pendingResponseBody.then(body => {
              if (body !== undefined) enqueue(id, () => repository.attachLateReceipt(id, { responseBody: body }));
            }));
          }
        },
        parsed({ status, result }) {
          attempt.parsed = status === 'succeeded';
          enqueue(id, () => repository.setOutcome(id, { parseStatus: status, parsedResult: result }));
        },
      };
    };
    function settle(requestId: string, status: LlmExecutionStatus, result?: unknown) {
      const attempt = active.get(requestId);
      active.delete(requestId);
      if (!attempt || status === 'unknown' || (!attempt.parsed && (status === 'accepted' || status === 'silent'))) return;
      enqueue(attempt.id, () => repository.setOutcome(attempt.id, { executionStatus: status, executionResult: result }));
    }
    return { observe, settle };
  }
  async function flush(gameId?: string) {
    for (;;) {
      const pending = [...writes].filter(([, id]) => gameId === undefined || id === gameId);
      if (!pending.length) return;
      await Promise.all(pending.map(([done]) => done));
    }
  }
  return { bind, flush, track };
}
export type LlmRequestRecorder = ReturnType<typeof createLlmRequestRecorder>;
