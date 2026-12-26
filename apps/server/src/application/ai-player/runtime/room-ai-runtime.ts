import type { LlmRequestRecorder } from '../../records/llm-request-recorder.js';
import type { Application } from '@ticktale/communication';
import type { LlmModelCredential, LlmPlayerOptions, ModelRequestObserver } from '@ticktale/llm';
import { createInitialPlayerState, type LlmPlayer, type PlayerContent } from '@ticktale/llm/player';
import type { SnapshotDto } from '@ticktale/protocol';
import type { AiSpeechConfig, RoomView } from '@ticktale/room';
import { createRoomGameUsage, type RoomGameUsage, type RoomGameUsageSummary } from '../../rooms/room-game-usage.js';
import { playerPublicRoleCards, roomPlayerBundle } from './player-content.js';
import { resolveRoomPlayerTiming, startupPlayerTiming, type PlayerTimingOverrides } from './player-timing.js';
import { createRoomAiAuthBreaker, type AiAuthTripEvent } from './room-ai-auth-breaker.js';
import { createRoomAiBudget } from './room-ai-budget.js';
import { createSeatFactsStore } from './room-ai-context.js';
import { createRoomAiPlayers, type RoomActionSeat } from './room-ai-players.js';
import type { TurnObserver } from './turn-audit.js';
import { createSeatTurns } from './room-ai-turns.js';
import { randomIndex } from './speech-timing.js';

export interface RoomPlayerBinding extends Pick<LlmPlayerOptions, 'scriptRoleIds' | 'scriptRoles' | 'onTrace'> {
  readonly roomId: string;
  readonly gameId: string;
  readonly memberId: string;
  readonly ownerId: string;
  readonly aiSeatCount?: number;
  readonly onRequest: ModelRequestObserver;
  readonly trackSettlement?: RoomGameUsage['trackSettlement'];
  readonly signal: AbortSignal;
  readonly reserveAttempt: NonNullable<LlmPlayerOptions['reserveAttempt']>;
  readonly wrapCredentials?: (load: () => Promise<readonly LlmModelCredential[]>) => () => Promise<readonly LlmModelCredential[]>;
  readonly onTrialBlocked?: (reason: string, message: string) => void;
}

export interface RoomAiAuthFailureEvent extends AiAuthTripEvent {
  readonly roomId: string;
  readonly gameId: string;
  readonly ownerId: string;
}

export interface RoomAiTrialBlockedEvent {
  readonly roomId: string;
  readonly gameId: string;
  readonly ownerId: string;
  readonly reason: string;
  readonly message: string;
}

interface ActiveRoom {
  gameId: string;
  usage: RoomGameUsage;
  aiSeatCount: number;
  player?: ReturnType<typeof createRoomAiPlayers>;
  cleanup: (() => void)[];
}
export interface RoomAiRuntimeOptions {
  application: Pick<Application, 'snapshot' | 'bindSeatHistory' | 'bindSeatActions' | 'bindSeatChat' | 'subscribeChatEvents'>;
  content?: PlayerContent;
  traces?: LlmRequestRecorder;
  createPlayer?: (binding: RoomPlayerBinding) => LlmPlayer;
  onDecisionTrace?: TurnObserver;
  onSpeechTrace?: TurnObserver;
  onUsage?: (summary: RoomGameUsageSummary) => void;
  now: () => number;
  onFailure: (message: string) => void;
  onAuthFailure?: (event: RoomAiAuthFailureEvent) => void;
  onTrialBlocked?: (event: RoomAiTrialBlockedEvent) => void;
  random?: () => number;
  timing?: PlayerTimingOverrides;
}

/** 入座时已锁定的人设优先；缺省或未知 id 回退到随机一张，保证旧房间也能开局。 */
export function seatPersona(
  cards: PlayerContent['personas']['cards'], personaId: string | undefined, random: () => number,
) {
  const pinned = personaId ? cards[personaId] : undefined;
  if (pinned) return pinned;
  const all = Object.values(cards);
  return all[randomIndex(all.length, random)]!;
}

export function createRoomAiRuntime(options: RoomAiRuntimeOptions) {
  const active = new Map<string, ActiveRoom>();
  const draining = new Map<string, { room: ActiveRoom; done: Promise<void> }>();
  const retired = new Set<string>();
  const overrides = structuredClone(options.timing);
  const timing = startupPlayerTiming(overrides);
  const bundle = options.content && roomPlayerBundle(options.content, timing);
  let disposed = false;
  function stop(roomId: string, gameId: string, reason: RoomGameUsageSummary['reason']): Promise<void> {
    const room = active.get(roomId);
    if (!room || room.gameId !== gameId) return draining.get(gameId)?.done ?? Promise.resolve();
    active.delete(roomId);
    retired.add(gameId);
    if (retired.size > 1024) retired.delete(retired.values().next().value!);
    room.usage.abort();
    const done = (async () => {
      const errors: unknown[] = [];
      try { await room.player?.dispose(); } catch (error) { errors.push(error); }
      for (const cleanup of room.cleanup) {
        try { cleanup(); } catch (error) { errors.push(error); }
      }
      await room.usage.finish(reason);
      if (errors.length) throw new AggregateError(errors, 'AI seat cleanup failed');
      draining.delete(gameId);
    })();
    draining.set(gameId, { room, done });
    void done.catch(() => options.onFailure('AI 对局回收失败'));
    return done;
  }
  function start(view: RoomView, gameId: string, scriptRoles: readonly string[], aiSpeech?: AiSpeechConfig) {
    if (disposed || retired.has(gameId) || active.get(view.id)?.gameId === gameId) return;
    const previous = active.get(view.id);
    if (previous) void stop(view.id, previous.gameId, 'restart');
    const bots = view.members.filter(member => member.ai && member.seat !== null);
    if (!bots.length && view.storyteller.kind !== 'ai') return;
    const content = options.content;
    const roomTiming = resolveRoomPlayerTiming(timing, aiSpeech, bots.length, overrides);
    const budget = createRoomAiBudget(roomTiming);
    const usage = createRoomGameUsage(view.id, gameId, options.onUsage, bots.length ? bundle : undefined, bots.length ? budget.statistics : undefined);
    const room: ActiveRoom = { gameId, usage, aiSeatCount: bots.length, cleanup: [] };
    active.set(view.id, room);
    if (!bots.length) return;
    try {
      if (!options.createPlayer || !content) throw new Error('AI player factory and startup content required');
      const scriptRoleIds = Object.freeze([...scriptRoles]);
      const cards = Object.freeze(playerPublicRoleCards(scriptRoleIds).map(card => Object.freeze(card)));
      const table = view.members.flatMap(member => member.seat === null ? [] : [member.seat]);
      const seats = new Map<string, RoomActionSeat>();
      const notifiedTrialBlocks = new Set<string>();
      const notifyTrialBlocked = (reason: string, message: string) => {
        if (notifiedTrialBlocks.has(reason)) return;
        notifiedTrialBlocks.add(reason);
        options.onTrialBlocked?.({ roomId: view.id, gameId, ownerId: view.hostId, reason, message });
      };
      const authBreaker = createRoomAiAuthBreaker({
        now: options.now,
        onTrip: event => {
          options.onAuthFailure?.({ roomId: view.id, gameId, ownerId: view.hostId, ...event });
        },
      });
      for (const member of bots) {
        const seat = member.seat!;
        const actor = { id: member.accountId, displayName: member.displayName };
        const persona = seatPersona(content.personas.cards, member.personaId, options.random ?? Math.random);
        const trace = options.traces?.bind({ gameId, roomId: view.id, actorId: actor.id, actorKind: 'player', seat });
        let snapshot: SnapshotDto | undefined;
        const day = () => snapshot?.game?.dayNumber ?? 0;
        const turns = createSeatTurns({ gameId, onSettlement: trace?.settle, playerId: actor.id, now: options.now, day,
          scope: { seats: table, selfSeat: seat, roleIds: scriptRoleIds, maxBubbles: persona.maxBubbles },
          initialState: createInitialPlayerState(table.filter(number => number !== seat), { cardId: persona.id }) });
        room.cleanup.push(turns.dispose);
        const facts = createSeatFactsStore(options.application.bindSeatHistory(actor, view.id, gameId, seat));
        room.cleanup.push(facts.dispose);
        let refreshing: { full: boolean; done: Promise<void> } | undefined;
        function refresh(full: boolean): Promise<void> {
          if (refreshing) {
            // A conditional poll cannot satisfy the model generation or write fence.
            return full && !refreshing.full ? refreshing.done.then(() => refresh(true)) : refreshing.done;
          }
          const done = Promise.all([options.application.snapshot(actor, view.id), full ? facts.refresh() : facts.poll()])
            .then(([current]) => { snapshot = current.game?.id === gameId && current.game.self?.seat === seat ? current : undefined; })
            .catch(error => { snapshot = undefined; throw error; })
            .finally(() => { refreshing = undefined; });
          refreshing = { full, done };
          return done;
        }
        const provider = authBreaker.wrapPlayer(options.createPlayer({ roomId: view.id, gameId, memberId: actor.id, ownerId: view.hostId,
          aiSeatCount: bots.length,
          trackSettlement: usage.trackSettlement,
          onTrace: trace?.observe, signal: usage.signal, scriptRoleIds, scriptRoles: cards,
          wrapCredentials: authBreaker.wrapLoadCredentials,
          onTrialBlocked: notifyTrialBlocked,
          reserveAttempt: (task, id, weight, signal) => budget.admit(actor.id, day(), task, id, weight, signal),
          onRequest: (info, origin) => usage.observe(actor.id, origin?.day ?? day())(info, origin),
        }));
        seats.set(actor.id, { actor, seat, turns, snapshot: () => snapshot, facts: facts.read,
          refresh: () => refresh(true), poll: () => refresh(false),
          revision: facts.revision, publicCursor: facts.publicCursor,
          diedToday: facts.diedToday, speak: provider.speak, decide: provider.decide });
      }
      room.player = createRoomAiPlayers({ roomId: view.id, gameId, application: options.application, seats,
        adaptActionDeadline: overrides?.actionTurnDeadlineMs === undefined,
        budget, now: options.now, random: options.random, timing: roomTiming, onSchedule: usage.onSchedule, onComplete: usage.onComplete,
        onDecisionTrace: options.onDecisionTrace, onSpeechTrace: options.onSpeechTrace,
        onFailure: options.onFailure });
    } catch (error) { void stop(view.id, gameId, 'shutdown'); throw error; }
  }
  return {
    start, stop,
    reconcile(roomId: string, gameId: string, requestId: string) {
      const room = active.get(roomId);
      return (room?.gameId === gameId ? room : draining.get(gameId)?.room)?.player?.reconcile(requestId);
    },
    storytellerBinding(roomId: string, gameId: string) {
      const room = active.get(roomId);
      return room?.gameId === gameId ? { ...room.usage, aiSeatCount: room.aiSeatCount } : undefined;
    },
    noteTyping(roomId: string, memberId: string, peer?: string) {
      active.get(roomId)?.player?.noteHumanTyping(memberId, peer);
    },
    async tick() {
      await Promise.all([...active.values()].map(async room => {
        try { await room.player?.tick(); } catch { if (!disposed) options.onFailure('AI 玩家将在下次时钟重试'); }
      }));
    },
    async dispose() {
      disposed = true;
      for (const [id, room] of active) void stop(id, room.gameId, 'shutdown');
      const results = await Promise.allSettled([...draining.values()].map(row => row.done));
      const errors = results.flatMap(row => row.status === 'rejected' ? [row.reason] : []);
      if (errors.length) throw new AggregateError(errors, 'AI game cleanup failed');
    },
  };
}
