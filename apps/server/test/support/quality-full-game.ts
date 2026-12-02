import type { LlmRequestCursor, LlmRequestDetail } from '@ticktale/accounts';
import { troubleBrewingCatalogue } from '@ticktale/characters';
import type { GameId } from '@ticktale/core';
import type { ChatFetch } from '@ticktale/llm';
import { createQualityTable, scriptPlayerTurn, type QualityInput } from './room-ai-quality-fixture.js';

export const gameSettings = {
  seatCount: 8, scriptRoles: troubleBrewingCatalogue.map(role => role.id),
  times: { night: 90, chat: 120, nomination: 45, debate: 45, vote: 8 },
  maxTransmissions: 180, maxElapsedMs: 45 * 60_000, maxDay: 6,
};

const offlineTransport: ChatFetch = async (_url, init) => {
  const prompt = JSON.parse(init.body).messages[1].content as string;
  let answer;
  if (prompt.startsWith('{')) {
    const input = JSON.parse(prompt) as QualityInput;
    answer = scriptPlayerTurn(input);
    if (input.task.kind === 'nominate' && input.task.candidates.includes(gameSettings.seatCount)) {
      answer = { update: {}, answer: { kind: 'nominate', targetSeat: gameSettings.seatCount } };
    }
  } else {
    const example = prompt.split('示例信封：\n')[1]?.split('\n')[0];
    if (!example) throw Error('Missing storyteller envelope');
    answer = JSON.parse(example);
  }
  return Response.json({ choices: [{ message: { content: JSON.stringify(answer) } }] });
};

function observeAttempt(row: LlmRequestDetail) {
  const wire = row.requestBody ? JSON.parse(row.requestBody) : {};
  const parsed = row.parsedResult as { recovery?: { fixes?: string[] } } | null;
  return { attemptId: row.attemptId, requestId: row.requestId, actorKind: row.actorKind, seat: row.seat, day: row.day,
    role: row.roleId, task: row.task, kind: row.kind, model: row.model, startedAt: row.startedAt, durationMs: row.durationMs,
    status: row.status, parse: row.parseStatus, execution: row.executionStatus, usage: row.usage,
    thinking: wire.thinking?.type ?? null, effort: wire.reasoning_effort ?? null, maxTokens: wire.max_tokens ?? null,
    recovery: parsed?.recovery?.fixes ?? [],
    errorCode: row.error?.code ?? null };
}

export async function runQualityGame(options: {
  live?: { model: string; baseUrl: string; apiKey: string; fetch: ChatFetch };
  progress?: (message: string) => void;
} = {}) {
  let transmissions = 0;
  let deniedTransmissions = 0;
  let consecutiveFailures = 0;
  let stop: string | undefined;
  const statuses: (number | 'network' | 'aborted')[] = [];
  const transport: ChatFetch = async (url, init) => {
    if (transmissions >= gameSettings.maxTransmissions) stop ??= 'request-limit';
    if (stop) { deniedTransmissions++; throw Error('Validation transport stopped'); }
    transmissions++;
    try {
      const response = await (options.live?.fetch ?? offlineTransport)(url, init);
      statuses.push(response.status);
      consecutiveFailures = response.ok ? 0 : consecutiveFailures + 1;
      if ([400, 401, 402, 403, 404, 422, 429].includes(response.status)) stop ??= 'provider-http-' + response.status;
      return response;
    } catch (error) {
      statuses.push(init.signal.aborted ? 'aborted' : 'network');
      if (!init.signal.aborted) consecutiveFailures++;
      throw error;
    } finally {
      if (consecutiveFailures >= 3) stop ??= 'provider-repeated-failure';
    }
  };
  const table = await createQualityTable({
    roles: gameSettings.scriptRoles, humanSeats: [], model: options.live?.model, credentials: options.live,
    fetch: transport, automated: { seatCount: gameSettings.seatCount, times: gameSettings.times, storytellerFetch: transport, wallClock: !!options.live },
  });
  let view;
  const stages: { day: number; phase: string; stage: string; elapsedMs: number }[] = [];
  try {
    while (!stop) {
      view = await table.game();
      const stage = view.dayStage ?? view.lifecycle;
      const previous = stages.at(-1);
      if (previous?.day !== view.dayNumber || previous.phase !== view.phase || previous.stage !== stage) {
        stages.push({ day: view.dayNumber, phase: view.phase, stage, elapsedMs: table.elapsed() });
        options.progress?.('D' + view.dayNumber + ' ' + view.phase + '/' + stage + ' HTTP=' + transmissions);
      }
      if (view.verdict && view.lifecycle === 'ended') stop = 'outcome';
      else if (view.storytellerControl?.status === 'failed') stop = 'storyteller-failed';
      else if (view.lifecycle === 'failed' || table.failures.length) stop = 'room-failed';
      else if (view.dayNumber > gameSettings.maxDay || table.elapsed() >= gameSettings.maxElapsedMs) stop = 'game-limit';
      else await table.pump();
    }
    view = await table.game();
  } finally {
    await table.close();
  }
  const attempts: ReturnType<typeof observeAttempt>[] = [];
  let cursor: LlmRequestCursor | null = null;
  do {
    const page = await table.container.llmRequests.list({ gameId: view.id as GameId, limit: 100, after: cursor ?? undefined });
    for (const meta of page.items) {
      const row = await table.container.llmRequests.detail(meta.attemptId);
      if (!row) throw Error('Missing transport receipt');
      attempts.push(observeAttempt(row));
    }
    cursor = page.nextCursor;
  } while (cursor);
  return { mode: options.live ? 'live' : 'dry-run', reason: stop, model: options.live?.model ?? 'scripted', settings: gameSettings,
    roomId: table.roomId, gameId: view.id, verdict: view.verdict, day: view.dayNumber, lifecycle: view.lifecycle, seats: [...table.seatIds.keys()],
    elapsedMs: table.elapsed(), stages, attempts, transmissions, deniedTransmissions, statuses, metrics: table.metrics,
    bundle: table.bundle, summary: table.summaries[0], warnings: table.warnings, failures: table.failures,
    windows: table.calls.map(call => ({ requestId: call.binding.requestId, task: call.binding.requestTask,
      day: call.input.self.day, remainingMs: call.remainingMs, durationMs: call.durationMs, status: call.httpStatus })),
    nominations: table.calls.filter(call => call.input.task.kind === 'nominate').map(call => ({
      requestId: call.binding.requestId, day: call.input.self.day,
      candidates: call.input.task.kind === 'nominate' ? call.input.task.candidates : [],
      answerText: call.output, repairGuide: call.input.repair,
    })),
    publicSpeech: table.chat.filter(event => event.channel === 'public' && event.receipt)
      .map(event => ({ operationId: event.receipt!.operationId, text: event.entry.body })) };
}
