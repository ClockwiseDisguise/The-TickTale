import { createHash } from 'node:crypto';
import type { Application, ApplicationActor, SeatChatRoute } from '@ticktale/communication';
import type { LlmPlayer, PlayerSpeechTask } from '@ticktale/llm/player';
import type { GameDto, SnapshotDto } from '@ticktale/protocol';
import { RoomError } from '@ticktale/room';
import type { PlayerTiming } from './player-timing.js';
import type { RoomAiBudget } from './room-ai-budget.js';
import type { SeatFacts } from './room-ai-context.js';
import type { createRoomSpeechQueue } from './room-ai-speech-queue.js';
import type { createSeatTurns } from './room-ai-turns.js';
import type { SpeechScheduled } from './speech-types.js';
import { createTurnAudit, type TurnObserver } from './turn-audit.js';

export interface RoomSpeechSeat {
  readonly actor: ApplicationActor;
  readonly turns: ReturnType<typeof createSeatTurns>;
  readonly speak: LlmPlayer['speak'];
  snapshot(): SnapshotDto | undefined;
  refresh(): Promise<void>;
  facts(): SeatFacts;
  diedToday?(expectedDay?: number): boolean;
}

type ActiveGame = GameDto & { self: NonNullable<GameDto['self']> };
export type ActiveSeat = { seat: RoomSpeechSeat; snapshot: SnapshotDto & { game: ActiveGame } };
export type SpeechQueue = ReturnType<typeof createRoomSpeechQueue>;

export interface OpeningAttempt {
  interrupted?: boolean;
  readyToPublish(): boolean;
}

export interface SpeechWindow {
  opening?: OpeningAttempt;
  debouncedHumanWake?: boolean;
  eligible?: (game: GameDto) => boolean;
  deadlineAt?: number;
  readyToPublish?: () => boolean;
}

export const courtTrigger = (trigger: PlayerSpeechTask['trigger']) => trigger === 'prosecute' || trigger === 'defense';
export const publicWindow = (game: GameDto) => game.phase === 'day' && ['chat', 'nominations', 'debate', 'vote'].includes(game.dayStage ?? '');
export const phaseKey = (game: GameDto) => JSON.stringify([game.id, game.lifecycle, game.dayNumber, game.phase, game.dayStage,
  game.pendingNomination, game.voting?.id, game.nominations?.length]);
export function nominationKey(game: GameDto) {
  const nomination = game.pendingNomination ?? game.voting;
  return nomination && JSON.stringify([game.dayNumber, nomination.nominator, nomination.nominee, game.nominations?.length]);
}
const preAppendErrors = new Set(['invalid-room', 'room-not-found', 'room-closed', 'not-member', 'forbidden', 'game-not-started',
  'game-busy', 'invalid-request', 'rate-limited']);

export function createRoomAiChannels(options: {
  application: Pick<Application, 'bindSeatChat'>;
  roomId: string;
  gameId: string;
  budget: RoomAiBudget;
  now: () => number;
  timing: PlayerTiming;
  onSpeechTrace?: TurnObserver;
  onSchedule(event: SpeechScheduled, day: number): void;
}, queue: SpeechQueue) {
  const { application, roomId, gameId, budget, now, timing } = options;

  // Share the provider's actual admission floor only within this seat, task and phase.
  // A court turn has its own shorter floor and must never inherit the ordinary one.
  const speechWindows = new Map<string, { phase: string; minimumMs: number }>();

  function active(seat: RoomSpeechSeat | undefined, snapshot = seat?.snapshot()): ActiveSeat | undefined {
    const game = snapshot?.game;
    if (!seat || snapshot?.room.status !== 'playing' || game?.id !== gameId || game.lifecycle !== 'running' || !game.self) return;
    const member = snapshot.room.members.find(row => row.accountId === seat.actor.id);
    if (!member?.ai || member.seat !== game.self.seat) return;
    return { seat, snapshot: { ...snapshot, game: { ...game, self: game.self } } };
  }

  function requestId(playerId: string, opportunityId: string) {
    return createHash('sha256').update(JSON.stringify([gameId, playerId, opportunityId])).digest('hex');
  }

  function schedule(entry: ActiveSeat, opportunityId: string, task: PlayerSpeechTask, route: SeatChatRoute,
    requestTask: SpeechScheduled['requestTask'], window: SpeechWindow & { onQueued?: (requestId: string) => void } = {}) {
    const { opening, debouncedHumanWake, eligible, onQueued } = window;
    const { seat, snapshot: { game } } = entry;
    const playerId = seat.actor.id;
    const id = requestId(playerId, opportunityId);
    const phase = phaseKey(game);
    const seatNumber = game.self.seat;
    const votingEndsAt = game.voting && game.voting.deadline + game.voting.order.length * (entry.snapshot.setup.times?.vote ?? 5) * 1000;
    const deadlineAt = Math.min(window.deadlineAt ?? now() + timing.optionalTurnDeadlineMs, game.phaseDeadline ?? votingEndsAt ?? Infinity);
    const windowKey = JSON.stringify([playerId, requestTask]);
    const known = speechWindows.get(windowKey);
    if (!courtTrigger(task.trigger) && known?.phase === phase && deadlineAt - now() < known.minimumMs) return false;
    const eligibleGame = (current: GameDto | null | undefined) => !!current && current.self?.seat === seatNumber &&
      phaseKey(current) === phase && now() < (current.phaseDeadline ?? Infinity) &&
      (route.channel !== 'public' || publicWindow(current)) && (eligible?.(current) ?? true);
    const routeAvailable = (snapshot: SnapshotDto) => route.channel === 'direct'
      ? snapshot.room.members.some(member => member.accountId === route.peerAccountId)
      : route.channel === 'evil' ? !!snapshot.game?.evilChat?.members.some(member => member.accountId === playerId) : true;
    function valid() {
      const current = active(seat)?.snapshot;
      return !!current && eligibleGame(current.game) && routeAvailable(current);
    }
    if (deadlineAt <= now() || !valid() || queue.waitingForReceipt(playerId)) return false;
    const tailWindow = (current: GameDto | null | undefined) => !!current && current.id === gameId && current.lifecycle === 'running'
      && current.dayNumber === game.dayNumber && current.phase === game.phase && current.self?.seat === seatNumber
      && (route.channel !== 'public' || publicWindow(current)) && (!courtTrigger(task.trigger) || !nominationKey(current) || nominationKey(current) === nominationKey(game));
    const bindings = new Map<string, ReturnType<Application['bindSeatChat']>>();
    function chat(operationId: string) {
      const previous = bindings.get(operationId);
      if (previous) return previous;
      const bound = application.bindSeatChat(seat.actor, roomId, { gameId, seat: seatNumber, operationId }, route);
      bindings.set(operationId, bound);
      return bound;
    }
    const audit = createTurnAudit({ requestId: id, seat: seatNumber, day: game.dayNumber,
      stage: game.phase === 'night' ? 'night' : game.dayStage, task, now, trace: options.onSpeechTrace });
    const scheduled = queue.schedule({
      opportunityId, requestId: id, playerId, task, route, requestTask, deadlineAt, turns: seat.turns, debouncedHumanWake, audit,
      refresh: () => seat.refresh(),
      valid,
      readyToPublish: window.readyToPublish ?? opening?.readyToPublish,
      tailValid() {
        const snapshot = seat.snapshot();
        // A failed refresh clears this cache. The bound chat operation still checks
        // room, seat and recipient, and calls tailWindow with the live game before append.
        if (!snapshot) return true;
        return !!active(seat, snapshot) && tailWindow(snapshot.game) && routeAvailable(snapshot);
      },
      generate(state, call) {
        const { revision: _revision, ...facts } = seat.facts();
        return seat.speak({ ...facts, ...state.state }, task, courtTrigger(task.trigger)
          ? { ...call, courtSpeechMinRemainingMs: timing.courtSpeechMinRemainingMs }
          : { ...call, onSpeechWindow: minimumMs => speechWindows.set(windowKey, { phase, minimumMs }) });
      },
      async write(say, canPublish, operationId) {
        let guardDenied = false;
        try {
          return await chat(operationId).send(say, current => {
            try {
              if (operationId === id ? eligibleGame(current) : tailWindow(current)) {
                if (canPublish()) return true;
                // A human pause can still block the write after the human's wake has settled.
                if (opening && operationId === id && now() < deadlineAt && valid()) opening.interrupted = true;
              } else if (operationId === id) audit?.cancel(now() >= deadlineAt ? 'deadline_exceeded' : 'phase_changed');
            } catch { /* A local guard failure is a definitive pre-append denial. */ }
            guardDenied = true;
            return false;
          });
        } catch (error) {
          // Both account throttling and the room's hard storage cap use rate-limited.
          // Only the sliding account limit can clear without changing authorization.
          if (operationId !== id && error instanceof RoomError && error.code === 'rate-limited'
            && error.message === 'chat is too frequent') return 'retry';
          if (guardDenied || (error instanceof RoomError && preAppendErrors.has(error.code))) return 'rejected';
          return 'unknown';
        }
      },
      async lookup(operationId) { return (await chat(operationId).lookup()) ?? 'unknown'; },
    });
    if (!scheduled) return false;
    if ((route.channel === 'direct' && task.trigger === 'proactive' &&
      !budget.openWhisper(game.dayNumber, playerId, route.peerAccountId, id)) ||
      (route.channel === 'evil' && requestTask === 'ai-private-chat' && !budget.registerHuddle(game.dayNumber, playerId, id))) {
      queue.cancel(id, 'budget_denied');
      return false;
    }
    onQueued?.(id);
    options.onSchedule({ requestId: id, playerId, seat: seatNumber, opportunityId, task, requestTask, deadlineAt }, game.dayNumber);
    return id;
  }

  return { active, requestId, schedule };
}

export type RoomAiChannels = ReturnType<typeof createRoomAiChannels>;
