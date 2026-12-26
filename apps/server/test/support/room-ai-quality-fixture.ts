import { AsyncLocalStorage } from 'node:async_hooks';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { createOfficialRegistry } from '@ticktale/characters';
import type { ApplicationActor, ChatEvent } from '@ticktale/communication';
import type { PersonaCard } from '@ticktale/content/personas';
import type { AccountId, RandomSource } from '@ticktale/core';
import type { RoomStartConfiguration } from '@ticktale/room';
import type { buildDynamicTurnContract, ChatFetch, PlayerActionAnswer, PlayerCallOptions, PlayerContext, PlayerHistoryGroup, PlayerPromptSpeaker, PlayerTask, PromptMessage, PromptPrivateChatEntry, PromptPublicChatEntry, SpeechAnswer, TurnOutput } from '@ticktale/llm';
import { clientRequestSchema, journalPageSchema, PROTOCOL_VERSION, type ClientRequest, type DecisionDto, type GameDto, type RoomViewDto } from '@ticktale/protocol';
import { loadRoomPlayerContent, roomPlayerBundle } from '../../src/application/ai-player/runtime/player-content.js';
import { playerTiming } from '../../src/application/ai-player/runtime/player-timing.js';
import { createRoomPlayerModel } from '../../src/application/ai-player/runtime/room-player-model.js';
import { createApplication } from '../../src/application/create-application.js';
import type { RoomGameUsageSummary } from '../../src/application/rooms/room-game-usage.js';
import { createAccountContainer } from '../../src/infrastructure/account-container.js';
import { readServerConfig } from '../../src/infrastructure/env.js';

const virtualStart = 1_800_000_000_000;
const endpoint = 'https://scripted.invalid/v1/chat/completions';
const fiveSeatRoles = ['soldier', 'slayer', 'monk', 'poisoner', 'imp'];
const random: RandomSource = { next: () => 0, int: min => min, pick: rows => rows[0]!, shuffle: rows => [...rows] };

type PromptTask = Exclude<PlayerTask, { kind: 'speech'; channel: 'direct' }>
  | Omit<Extract<PlayerTask, { kind: 'speech'; channel: 'direct' }>, 'to'> & { to: PlayerPromptSpeaker };
export type QualityInput = Omit<PlayerContext, 'information' | 'actions' | 'publicChat' | 'privateChat' | 'persona'>
  & {
    information: readonly PlayerHistoryGroup<unknown>[];
    actions: readonly PlayerHistoryGroup<unknown>[];
    publicChat?: readonly PlayerHistoryGroup<PromptPublicChatEntry>[];
    publicLedger: PlayerContext['publicLedger'] & {
      yesterdayRounds?: readonly (readonly [number, number, number, readonly number[] | null, string])[];
    };
    recentPublicChat?: readonly PlayerHistoryGroup<PromptPublicChatEntry>[];
    privateChat: readonly PlayerHistoryGroup<PromptPrivateChatEntry>[];
    persona?: Omit<PersonaCard, 'id' | 'name' | 'nickname'>;
    taskGuide: string;
    roleAction?: { roleId: string; text: string };
    task: PromptTask;
    contract: ReturnType<typeof buildDynamicTurnContract>;
    repair?: string;
  };
export type QualityOutput = TurnOutput<SpeechAnswer | PlayerActionAnswer>;
export interface QualityCall {
  binding: PlayerCallOptions;
  input: QualityInput;
  messages: readonly PromptMessage[];
  model: string;
  maxTokens: number;
  remainingMs?: number;
  atMs: number;
  durationMs: number;
  output: unknown;
  usage: unknown;
  httpStatus?: number;
  transportError?: 'network' | 'response';
}

export function scriptPlayerTurn({ task }: QualityInput): QualityOutput {
  let answer: QualityOutput['answer'];
  switch (task.kind) {
    case 'speech': answer = { silent: true }; break;
    case 'choosePlayers': answer = { kind: task.kind, seats: task.candidates.slice(0, task.min) }; break;
    case 'chooseRole': answer = { kind: task.kind, roleId: task.candidates[0] ?? null }; break;
    case 'chooseAlignment': answer = { kind: task.kind, alignment: task.candidates[0]! }; break;
    case 'vote': answer = { kind: task.kind, raised: task.canRaise, useDeadVote: task.canRaise && task.isDead }; break;
    case 'confirm': answer = { kind: task.kind }; break;
    default: answer = { kind: 'skip' };
  }
  return { update: {}, answer };
}

export async function createQualityTable(options: {
  onDecisionTrace?: NonNullable<Parameters<typeof createApplication>[2]>['onDecisionTrace'];
  onSpeechTrace?: NonNullable<Parameters<typeof createApplication>[2]>['onSpeechTrace'];
  roles: readonly string[];
  humanSeats: readonly number[];
  model?: string;
  credentials?: { baseUrl: string; apiKey: string };
  fetch?: ChatFetch;
  answer?: (input: QualityInput) => QualityOutput;
  automated?: {
    seatCount: number; times: RoomStartConfiguration['times']; storytellerFetch: ChatFetch; wallClock: boolean;
    random?: RandomSource; playerRandom?: () => number; checkpoint?: () => Promise<void>;
  };
}) {
  let at = virtualStart;
  let requests = 0;
  const wallClock = options.automated?.wallClock ?? !!options.fetch;
  const start = wallClock ? Date.now() : virtualStart;
  const startedAt = performance.now();
  let pausedAt: number | undefined;
  let pausedMs = 0;
  const now = () => wallClock ? start + Math.floor((pausedAt ?? performance.now()) - startedAt - pausedMs) : at;
  const registry = createOfficialRegistry();
  const content = await loadRoomPlayerContent(registry.all().map(role => role.id));
  const config = readServerConfig({ TICKTALE_STORAGE: 'memory', TICKTALE_AI_CREDENTIAL_KEY: Buffer.alloc(32, 7).toString('base64') });
  const owner = { id: 'fixture-host', displayName: '主持' };
  const warnings: string[] = [];
  const failures: string[] = [];
  const logger = { info() {}, warn: (message: string) => warnings.push(message), error: (message: string) => warnings.push(message) };
  const container = await createAccountContainer(config, { ...logger, warn() {} }, { now });
  const output = {
    bundle: { ...roomPlayerBundle(content, playerTiming), promptVersion: content.prompts.contentVersion,
      cardVersion: content.strategies.version, rulesVersion: content.rulesSource.version, wireProtocol: PROTOCOL_VERSION },
    calls: [] as QualityCall[],
    metrics: [] as { seat: string; requestId: string; requestTask: PlayerCallOptions['requestTask']; day: number; outcome: string; requests: number }[],
    chat: [] as ChatEvent[],
    summaries: [] as RoomGameUsageSummary[],
    warnings, failures,
  };
  let runtime: ReturnType<typeof createApplication> | undefined;
  try {
    const model = options.model ?? 'scripted';
    const credentials = options.credentials ?? { baseUrl: endpoint, apiKey: 'synthetic' };
    const preset = await container.aiPresets.create({ name: 'quality fixture', baseUrl: credentials.baseUrl,
      ...(options.automated && { capabilities: { thinking: true, reasoningEfforts: ['low'] } }) });
    await container.aiSettings.update(owner.id as AccountId, [{ id: 'only', presetId: preset.id, model, apiKey: credentials.apiKey,
      ...(options.automated && { thinking: 'enabled', reasoningEffort: 'low' }) }]);
    const bindingContext = new AsyncLocalStorage<{ call: PlayerCallOptions; day: number }>();
    const fetch: ChatFetch = async (url, init) => {
      const wire = JSON.parse(init.body) as { messages: PromptMessage[]; model: string; max_tokens: number };
      const binding = bindingContext.getStore()?.call;
      if (!binding || wire.messages.length !== 2 || wire.messages[0]?.role !== 'system' || wire.messages[1]?.role !== 'user') {
        throw Error('Expected one bound current two-message player call');
      }
      const input = JSON.parse(wire.messages[1].content) as QualityInput;
      const started = performance.now();
      const call: QualityCall = { binding: { requestId: binding.requestId, gameId: binding.gameId, playerId: binding.playerId,
        requestTask: binding.requestTask, deadlineAt: binding.deadlineAt }, input, messages: wire.messages, model: wire.model,
        maxTokens: wire.max_tokens, remainingMs: binding.deadlineAt === undefined ? undefined : binding.deadlineAt - now(), atMs: now() - start, durationMs: 0, output: null, usage: null };
      output.calls.push(call);
      try {
        if (options.fetch) {
          const response = await options.fetch(url, init);
          call.httpStatus = response.status;
          return { ok: response.ok, status: response.status, json: async () => {
            try {
              const data = await response.json() as { choices?: { message?: { content?: unknown } }[]; usage?: unknown };
              call.output = data.choices?.[0]?.message?.content ?? null;
              call.usage = data.usage ?? null;
              return data;
            } catch (error) {
              call.transportError = 'response';
              throw error;
            } finally { call.durationMs = performance.now() - started; }
          } };
        }
        if (url !== endpoint) throw Error('Unexpected scripted model endpoint');
        call.output = JSON.stringify((options.answer ?? scriptPlayerTurn)(input));
        call.usage = { prompt_tokens: 20, completion_tokens: 4 };
        return Response.json({ choices: [{ message: { content: call.output } }], usage: call.usage });
      } catch (error) {
        call.transportError = 'network';
        throw error;
      } finally { call.durationMs = performance.now() - started; }
    };
    runtime = createApplication(container, config.cookieName, {
      now, manualClock: true, random: options.automated?.random ?? random, registry, recordGame: false,
      playerRandom: options.automated?.playerRandom ?? (() => 0), logger, playerContent: content,
      storytellerFetch: options.automated?.storytellerFetch,
      onDecisionTrace: options.onDecisionTrace, onSpeechTrace: options.onSpeechTrace,
      onRoomUsage: summary => output.summaries.push(summary),
      createRoomPlayer: binding => {
        const provider = createRoomPlayerModel({ now, fetch,
          loadCredentials: () => container.aiSettings.credentials(binding.ownerId as AccountId),
          scriptRoleIds: binding.scriptRoleIds, scriptRoles: binding.scriptRoles, inputCapacityChars: config.inputCapacityChars,
          onTrace: binding.onTrace, onRequest: binding.onRequest, reserveAttempt: binding.reserveAttempt,
          onCall(metrics) {
            const origin = bindingContext.getStore();
            if (!origin) return;
            const { call, day } = origin;
            output.metrics.push({ seat: binding.memberId, requestId: call.requestId,
              requestTask: call.requestTask, day, outcome: metrics.outcome, requests: metrics.requests });
          },
        }, content);
        return {
          speak: (context, task, call) => bindingContext.run({ call, day: context.day }, () => provider.speak(context, task, call)),
          decide: (context, task, call) => bindingContext.run({ call, day: context.day }, () => provider.decide(context, task, call)),
        };
      },
    });
    const active = runtime;
    const app = active.application;
    app.subscribeChatEvents(event => { output.chat.push(event); });
    app.subscribeFailures(failure => { failures.push(failure.error.code); });
    const request = (actor: ApplicationActor, type: ClientRequest['type'], payload: unknown) =>
      app.request(actor, clientRequestSchema.parse({ version: PROTOCOL_VERSION, kind: 'request', requestId: 'fixture-' + ++requests, type, payload }));
    const { id: roomId } = await request(owner, 'room.create', {
      title: options.automated ? '受控验收' : '离线验收', roomKey: 'Fixture', memberLimit: 15, seatCount: options.automated?.seatCount ?? options.roles.length,
    }) as RoomViewDto;
    const send = (actor: ApplicationActor, type: ClientRequest['type'], payload = {}) => request(actor, type, { roomId, ...payload });
    const command = (type: string, payload = {}, actor = owner) => send(actor, 'game.command', { command: { type, ...payload } });
    const snapshot = (actor = owner) => app.snapshot(actor, roomId);
    const game = async (actor = owner) => {
      const value = (await snapshot(actor)).game;
      if (!value) throw Error('No active game');
      return value;
    };
    const humans = new Map<number, ApplicationActor>();
    await send(owner, 'room.chooseStoryteller', { kind: options.automated ? 'ai' : 'human' });
    for (const seat of options.humanSeats) {
      const actor = { id: 'seat-' + seat, displayName: '真人' + seat };
      humans.set(seat, actor);
      await send(actor, 'room.join', { roomKey: 'Fixture' });
      await send(actor, 'room.sit', { seat });
    }
    const filled = await send(owner, 'room.fillAiSeats') as RoomViewDto;
    const seatIds = new Map(filled.members.flatMap(member => member.seat === null ? [] : [[member.seat, member.accountId] as const]));
    const times = options.automated?.times ?? { night: 45, chat: 90, nomination: 30, debate: 15, vote: 5 };
    await send(owner, 'room.setDeliveryDelay', { minSeconds: 0, maxSeconds: 0 });
    const script = { id: 'quality-fixture', name: '离线验收', minPlayers: 5, maxPlayers: 15,
      roles: [...new Set([...options.roles, 'chef', 'empath', 'investigator', 'librarian', 'washerwoman', 'fortuneteller'])] };
    if (options.automated) {
      await send(owner, 'room.setScript', { script: { ...script, id: 'trouble-brewing', name: '暗流涌动', roles: options.roles } });
      for (const [key, value] of Object.entries(times)) await send(owner, 'room.setTime', { key, value });
      await send(owner, 'game.start');
    } else await send(owner, 'game.start', { configuration: { seatCount: options.roles.length, times, script,
      rolePresets: options.roles.map((role, index) => ({ seat: index + 1, role })),
    } });
    const elapsed = () => now() - start;
    async function pump(count = 1, step = 1000) {
      for (let index = 0; index < count; index++) {
        if (options.automated?.checkpoint) {
          pausedAt = performance.now();
          try { await options.automated.checkpoint(); }
          finally { pausedMs += performance.now() - pausedAt; pausedAt = undefined; }
        }
        await active.tick();
        if (wallClock) {
          await delay(options.automated ? 250 : 25);
        } else {
          await new Promise<void>(resolve => setImmediate(resolve));
          at += step;
        }
      }
    }
    async function settleDecisions() {
      for (const actor of [owner, ...humans.values()]) {
        const view = await game(actor);
        const kind = actor === owner ? 'storyteller' : 'choose';
        for (const question of view.decisions.filter(row => row.kind === kind && row.canAnswer)) {
          const answer = answerDecision(question);
          try { await send(actor, 'decision.answer', { decisionId: question.id, answer }); }
          catch (cause) { throw Error('Scripted ' + question.type + ' decision was rejected: ' + JSON.stringify(answer), { cause }); }
        }
      }
    }
    async function until(predicate: (view: GameDto) => boolean, label: string, limit = 160) {
      const liveDeadline = now() + 35_000;
      for (let index = 0; options.fetch ? now() < liveDeadline : index < limit; index++) {
        const view = await game();
        if (predicate(view)) return view;
        await settleDecisions();
        await pump();
      }
      const view = await game();
      throw Error(label + ': ' + JSON.stringify({ phase: view.phase, day: view.dayNumber, stage: view.dayStage,
        lifecycle: view.lifecycle, busy: view.busy, operation: view.operation, warnings, failures,
        calls: output.calls.slice(-12).map(call => [call.input.self.seat, call.input.task.kind, call.output]), metrics: output.metrics.slice(-12) }));
    }
    async function close() {
      try { await active.dispose(); } finally { await container.close(); }
    }
    return { ...output, container, elapsed, owner, humans, seatIds, roomId, game, snapshot, send, command, pump, until, settleDecisions, close };
  } catch (failure) {
    try { await runtime?.dispose(); } finally { await container.close(); }
    throw failure;
  }
}

function answerDecision(decision: DecisionDto): unknown {
  switch (decision.type) {
    case 'choosePlayer': {
      const seats = decision.candidates.slice(0, decision.min);
      return decision.kind === 'storyteller' ? seats.map(seat => ({ seat })) : seats;
    }
    case 'chooseRole': return decision.roles[0];
    case 'chooseAlignment': return 'good';
    case 'pairInformation': {
      const pair = decision.pairs[0];
      return pair ? { type: 'twoPlayersOneRole', players: [{ seat: pair.first }, { seat: pair.second }], role: pair.roles[0] } : { type: decision.noneType };
    }
    case 'recognition': return true;
    case 'information': return decision.information!.value;
    case 'informationPlan': {
      const { plan } = decision.informationPlan!;
      return { planId: plan.id, revision: plan.revision, optionId: plan.defaultOptionId ?? plan.options[0]!.id };
    }
    case 'confirmation': return { confirmed: true };
    case 'grimoire': return { confirmed: true, ...(decision.grimoire!.editable ? { players: decision.grimoire!.players } : {}) };
    case 'bluffs': return decision.roles.slice(0, decision.max);
    case 'registerPlayer': return decision.registration!.allowed[0];
    default: throw Error('Unhandled fixture decision ' + decision.type);
  }
}


/** Deterministic ordinary-room trajectory using only authorized client operations. */
export async function runFiveSeat() {
  const roles = fiveSeatRoles;
  const table = await createQualityTable({
    roles, humanSeats: [1],
    answer(input) {
      const { self, task, day, dayStage, dayCourt } = input;
      if (task.kind === 'speech' && self.seat === 3 && day === 1 && dayStage === 'chat') {
        return { update: {}, answer: { say: ['我先记下今天的发言，再看提名。'] } };
      }
      if (task.kind === 'nominate' && self.seat === 3 && !dayCourt?.active) {
        const targetSeat = day === 1 ? 2 : 5;
        if (task.candidates.includes(targetSeat)) return { update: {}, answer: { kind: 'nominate', targetSeat } };
      }
      if (task.kind === 'choosePlayers' && self.seat === 5 && task.candidates.includes(4)) {
        return { update: {}, answer: { kind: 'choosePlayers', seats: [4] } };
      }
      return scriptPlayerTurn(input);
    },
  });
  const human = table.humans.get(1)!;
  const actions: {
    remainingMs?: number;
  atMs: number; day: number; kind: string; seat?: number; target?: number;
    choices?: { seat: number; role: string; targets: readonly number[] }[];
    ballots?: NonNullable<GameDto['voting']>['ballots'];
  }[] = [];
  const record = (day: number, kind: string, detail = {}) => actions.push({ atMs: table.elapsed(), day, kind, ...detail });
  try {
    await table.until(view => view.lifecycle === 'ready' && !view.busy, 'setup');
    for (const day of [1, 2]) {
      await table.command('enterNight');
      const night = await table.until(view => view.phase === 'night' && !view.busy, 'night ' + day);
      const choices = night.actions.filter(action => action.night === day && action.state === 'completed' && action.targets.length > 0)
        .map(action => ({ seat: action.actorSeat, role: action.roleId, targets: action.targets }));
      if (!choices.some(choice => choice.seat === (day === 1 ? 4 : 5))) throw Error('Missing completed night choice on night ' + day);
      record(day, 'night-settled', { choices });
      await table.command('enterDay');
      await table.until(view => view.dayStage === 'chat' && view.dayNumber === day && !view.busy, 'day ' + day);
      await table.send(human, 'chat.send', { channel: 'public', body: '我先听各位发言，再看今天的提名。' });
      record(day, 'human-chat', { seat: 1 });
      await table.pump(22);
      await table.command('nominations');
      const debate = await table.until(view => view.dayStage === 'debate' && !view.busy, 'AI nomination ' + day, 25);
      const nomination = debate.pendingNomination;
      if (!nomination) throw Error('Nomination receipt missing');
      record(day, 'nominate', { seat: nomination.nominator, target: nomination.nominee });
      await table.command('startVote');
      const started = await table.until(view => !!view.voting, 'ballot ' + day);
      const voteId = started.voting!.id;
      await table.send(human, 'vote.set', { voteId, raised: true, useDeadVote: false });
      const withBallots = await table.until(view => !!view.voting && view.voting.order.every(seat =>
        view.voting!.ballots.some(ballot => ballot.seat === seat && ballot.raised === (seat !== nomination.nominee))), 'authorized ballots ' + day, 20);
      const votes = withBallots.voting!;
      for (let step = votes.cursor; step < votes.order.length; step += 1) {
        await table.send(table.owner, 'vote.advance', { voteId });
      }
      const tallied = await table.until(view => !view.voting && !view.busy, 'tally ' + day);
      record(day, 'vote', { target: nomination.nominee, ballots: votes.ballots });
      if (tallied.pendingExecution !== nomination.nominee || tallied.nominations.at(-1)?.votes !== votes.order.length - 1) {
        throw Error('Native tally did not count the scripted ballots');
      }
      await table.command('endNominations');
      await table.pump();
      await table.command('execute');
      await table.until(view => !view.busy && (view.dayStage === 'complete' || !!view.verdict), 'execution ' + day);
      record(day, 'execute', { target: nomination.nominee });
    }
    const ended = await table.game();
    const journal = journalPageSchema.parse(await table.send(table.owner, 'session.journal', { afterOffset: 0, epoch: ended.journalEpoch }));
    const deadVote = journal.entries.flatMap(({ event }) => event.type === 'vote.cast' && event.nominee === 5 ? event.casts : [])
      .find(ballot => ballot.voter === 2 && ballot.inFavor && ballot.deadVoteConsumed);
    await table.close();
    const summary = table.summaries[0];
    const speech = table.chat.filter(event => event.receipt);
    if (ended.lifecycle !== 'ended' || ended.verdict?.winner !== 'good' || !deadVote || !speech.length ||
      speech.some(event => !table.calls.some(call => call.input.task.kind === 'speech' &&
        call.binding.requestId === event.receipt?.operationId && call.binding.playerId === event.entry.sender.accountId)) ||
      !table.calls.some(call => call.input.phase === 'night' && call.input.task.kind === 'choosePlayers') ||
      table.failures.length || table.warnings.length || !summary || summary.pendingRequests ||
      summary.requests !== table.calls.length || summary.speechCost.unlinked.requests) {
      throw Error('The native trajectory did not prove all acceptance conditions: ' +
        JSON.stringify({ lifecycle: ended.lifecycle, verdict: ended.verdict, deadVote, speech: speech.length,
          actions, warnings: table.warnings, failures: table.failures, summary }));
    }
    return { ...table.bundle, mode: 'scripted', roomId: table.roomId, gameId: ended.id, deadVote,
      timeMs: table.elapsed(), roles, calls: table.calls, chat: table.chat, actions, summary, verdict: ended.verdict,
      lifecycle: ended.lifecycle, living: ended.players.filter(player => player.alive).map(player => player.seat) };
  } finally { await table.close(); }
}

/** Observe one bound AI seat from first-night choice through day-one nomination. */
export async function sampleFiveSeat(options: Pick<Parameters<typeof createQualityTable>[0], 'model' | 'credentials'> & { fetch: ChatFetch }) {
  const roles = fiveSeatRoles;
  const table = await createQualityTable({ ...options, roles, humanSeats: [1, 2, 3, 5] });
  let stage = 'setup';
  let view: GameDto | undefined;
  let failure: 'model-call-failed' | 'room-sample-failed' | 'cleanup-failed' | undefined;
  const settled = (task: PlayerCallOptions['requestTask']) => table.metrics.find(row => row.requestTask === task);
  function checkCall(task: PlayerCallOptions['requestTask']) {
    if (settled(task)?.outcome === 'success') return;
    failure = 'model-call-failed';
    throw Error('Required sample call failed');
  }
  try {
    view = await table.until(game => game.lifecycle === 'ready' && !game.busy, 'setup');
    stage = 'first-night';
    await table.command('enterNight');
    view = await table.until(game => game.phase === 'night' && !game.busy, stage);
    checkCall('ability');
    stage = 'day-chat';
    await table.command('enterDay');
    view = await table.until(() => {
      const call = settled('public-chat');
      if (!call) return false;
      if (call.outcome !== 'success') return true;
      const output = table.calls.findLast(row => row.binding.requestId === call.requestId)?.output;
      if (typeof output === 'string' && 'silent' in (JSON.parse(output) as QualityOutput).answer) return true;
      return table.chat.some(event => event.receipt?.operationId === call.requestId);
    }, stage);
    checkCall('public-chat');
    stage = 'nomination';
    await table.command('nominations');
    view = await table.until(() => !!settled('nomination'), stage);
    checkCall('nomination');
    await table.pump();
    view = await table.game();
  } catch {
    failure ??= 'room-sample-failed';
  } finally {
    try { await table.close(); }
    catch { failure ??= 'cleanup-failed'; }
  }
  return {
    ...table.bundle, mode: 'live', scope: 'first-night-and-day-one', status: failure ? 'failed' : 'sampled', failure, stage,
    roomId: table.roomId, gameId: view?.id ?? table.calls[0]?.binding.gameId, timeMs: table.elapsed(), roles,
    calls: table.calls, metrics: table.metrics, chat: table.chat, summary: table.summaries[0],
    lifecycle: view?.lifecycle, verdict: view?.verdict ?? null, pendingNomination: view?.pendingNomination ?? null,
    failures: table.failures, warnings: table.warnings,
  };
}
