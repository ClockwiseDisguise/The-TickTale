import { createHash } from 'node:crypto';
import type { Application, ApplicationActor, ChatEvent, SeatChatRoute } from '@ticktale/communication';
import type { LlmPlayer, PlayerChatSpeaker, PlayerSpeechTask } from '@ticktale/llm/player';
import type { GameDto, SnapshotDto } from '@ticktale/protocol';
import { RoomError } from '@ticktale/room';
import { playerTiming, type PlayerTiming } from './player-timing.js';
import type { RoomAiBudget } from './room-ai-budget.js';
import type { SeatFacts } from './room-ai-context.js';
import { createRoomSpeechQueue } from './room-ai-speech-queue.js';
import type { createSeatTurns } from './room-ai-turns.js';
import { createSpeechWakeRouter, planSpeechWake, type SpeechWake, type SpeechWakeEvent } from './speech-wake-router.js';
import { randomIndex, sampleSpeechTime } from './speech-timing.js';
import type { SpeechCompletion, SpeechScheduled } from './speech-types.js';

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
type ActiveSeat = { seat: RoomSpeechSeat; snapshot: SnapshotDto & { game: ActiveGame } };
type WakeBatch = { event: SpeechWakeEvent; plan?: { wakes: SpeechWake[]; parallel: boolean } };
type GroupObservation = Pick<SpeechWakeEvent, 'seq' | 'senderId' | 'text' | 'listeners' | 'at'>;
type OpeningAttempt = { playerId: string; interrupted?: boolean };
type PublicGroup = { playerId: string; phase: string; day: number; counted: boolean; trigger: PlayerSpeechTask['trigger'];
  opening?: OpeningAttempt;
  observed?: GroupObservation; accepted?: Extract<SpeechCompletion, { kind: 'speech-ready' }> };
const courtTrigger = (trigger: PlayerSpeechTask['trigger']) => trigger === 'prosecute' || trigger === 'defense';
type DirectEvent = { seq: number; senderId: string; recipientId: string; from: PlayerChatSpeaker; ai: boolean; phase: string; at: number };
type OpportunityWindow = { requiredPublic?: boolean; counted?: boolean; opening?: OpeningAttempt; debouncedHumanWake?: boolean; eligible?: (game: GameDto) => boolean };
const publicWindow = (game: GameDto) => game.phase === 'day' && ['chat', 'nominations', 'debate', 'vote'].includes(game.dayStage ?? '');
const optionalPublicWindow = (game: GameDto) => game.phase === 'day' &&
  (game.dayStage === 'chat' || (game.dayStage === 'nominations' && !game.executionResolved && !game.executedToday)) && !game.busy &&
  !game.pendingNomination && !game.voting && !game.pendingDeclaration && !game.pendingDeclarationReview;
const chatDiscussionWindow = (game: GameDto) => game.dayStage === 'chat' && optionalPublicWindow(game);
const phaseKey = (game: GameDto) => JSON.stringify([game.id, game.lifecycle, game.dayNumber, game.phase, game.dayStage,
  game.pendingNomination, game.voting?.id, game.nominations?.length]);
function nominationKey(game: GameDto) {
  const nomination = game.pendingNomination ?? game.voting;
  return nomination && JSON.stringify([game.dayNumber, nomination.nominator, nomination.nominee, game.nominations?.length]);
}
const preAppendErrors = new Set(['invalid-room', 'room-not-found', 'room-closed', 'not-member', 'forbidden', 'game-not-started',
  'game-busy', 'invalid-request', 'rate-limited']);

export function createRoomAiDelivery(options: {
  application: Pick<Application, 'bindSeatChat' | 'subscribeChatEvents'>;
  roomId: string;
  gameId: string;
  seats: ReadonlyMap<string, RoomSpeechSeat>;
  budget: RoomAiBudget;
  now?: () => number;
  random?: () => number;
  timing?: PlayerTiming;
  onFailure?: (message: string) => void;
  onSchedule?: (event: SpeechScheduled) => void;
  onComplete?: (event: SpeechCompletion) => void;
}) {
  const { application, roomId, gameId, seats, budget, now = Date.now, random = Math.random, timing = playerTiming } = options;
  let disposed = false;
  let drained: Promise<void> | undefined;
  const router = createSpeechWakeRouter({ now });
  const batches: WakeBatch[] = [];
  const requestDays = new Map<string, number>();
  const publicTurns = new Map<string, PublicGroup>();
  const releasedGroups = new Map<string, PublicGroup>();
  const lateGroups = new Map<string, PublicGroup>();
  const directEvents: DirectEvent[] = [];
  let evilEvent: { seq: number; phase: string; at: number; listeners: readonly string[] } | undefined;
  let newestEvilSeq = 0;
  const evilTurns = new Map<string, string>();
  let newestHumanSeq = 0;
  const newestDirectSeq = new Map<string, number>();
  const directTurns = new Map<string, string>();
  const lastSpeech = new Map<string, number>();
  const lastAttempt = new Map<string, number>();
  const spokenToday = new Set<string>();
  const spokenCountTotal = new Map<string, number>();
  const attemptCountToday = new Map<string, number>();
  const attemptedToday = new Set<string>();
  let publicAttempt = 0;
  let ambientDay: number | undefined;
  // Includes in-flight seats until completion. An empty round stays closed on reentry.
  let openingQueue: string[] | undefined;
  let openingDay: number | undefined;
  let dayChatStartedAt: number | undefined;
  // A prefetch that exhausted its deadline waiting for the channel gets a fresh attempt at the head.
  const retryAtOpeningHead = new Set<string>();
  const openingWaitDeadlines = new Map<string, number>();
  let openingAttempt = 0;
  let ambientSpoken = 0;
  let ambientSequence = 0;
  let nextAmbientAt = 0;
  let whisperTurn = 0;
  let lastWhisperOpenedAt = -Infinity;
  let chainDepth = 0;
  let lastCompletedPublicSeq = 0;
  const recentPublicTurns: { seq: number; playerId: string }[] = [];
  let recentDay = -1;
  let breatheUntil = 0;
  let courtSequence = 0;
  let court: { key: string; voteId?: string; sequence: number; offered: Set<PlayerSpeechTask['trigger']> } | undefined;
  const deferAmbient = (gap = timing.ambientGapMs) => { nextAmbientAt = now() + sampleSpeechTime(gap, random); };
  const ambientAtLimit = () => ambientSpoken + [...releasedGroups.values()].filter(group =>
    group.counted && group.day === ambientDay).length >= timing.ambientTurnsPerDay;

  function finishOpeningSeat(playerId: string) {
    openingWaitDeadlines.delete(playerId);
    retryAtOpeningHead.delete(playerId);
    if (!openingQueue?.length) return false;
    const index = openingQueue.indexOf(playerId);
    if (index < 0) return false;
    openingQueue.splice(index, 1);
    if (openingQueue.length) return false;
    deferAmbient(timing.openingTransitionGapMs);
    return true;
  }

  function openingWaitExpired(playerId: string, phaseDeadline = Infinity) {
    return now() >= Math.min(openingWaitDeadlines.get(playerId) ?? Infinity, phaseDeadline);
  }

  function waitForOpeningSeat(playerId: string, phaseDeadline?: number) {
    if (!openingWaitDeadlines.has(playerId)) openingWaitDeadlines.set(playerId, now() + timing.optionalTurnDeadlineMs);
    return !openingWaitExpired(playerId, phaseDeadline);
  }

  const otherPublicTurnPending = () => [...publicTurns.values()].some(group => group.day === openingDay && !group.opening);
  function openingPaused() {
    return router.hasPending() || batches.some(batch => !batch.event.ai) || otherPublicTurnPending();
  }

  function enterSpeakerDay(day: number) {
    if (day > recentDay) {
      recentDay = day;
      recentPublicTurns.length = 0;
    }
  }

  function notePublicTurn(day: number, seq: number, playerId: string) {
    enterSpeakerDay(day);
    if (day !== recentDay || recentPublicTurns.some(turn => turn.seq === seq)) return;
    recentPublicTurns.push({ seq, playerId });
    recentPublicTurns.sort((a, b) => a.seq - b.seq);
    if (recentPublicTurns.length > 4) recentPublicTurns.shift();
  }

  function routeGroup(group: PublicGroup) {
    const { accepted, observed } = group;
    if (!accepted || observed?.seq !== accepted.lastSeq) return;
    if (now() >= observed.at + timing.wakeStaleMs) {
      lateGroups.delete(accepted.requestId);
      return;
    }
    const sender = seats.get(accepted.playerId);
    const snapshot = sender?.snapshot();
    if (sender && !snapshot) return;
    const live = active(sender, snapshot);
    if (live && observed.senderId === accepted.playerId && phaseKey(live.snapshot.game) === group.phase &&
      observed.seq > newestHumanSeq && !courtTrigger(group.trigger)) {
      const audience = live.snapshot.room.members.flatMap(member => {
        const seat = seats.get(member.accountId);
        return seat && member.ai && member.seat !== null && member.accountId !== accepted.playerId &&
          observed.listeners.includes(member.accountId) ? [seat] : [];
      });
      if (audience.length && audience.every(seat => !seat.snapshot())) return;
      router.observe({ ...observed, ai: true, phase: group.phase, senderSeat: live.snapshot.game.self.seat,
        listeners: audience.map(seat => seat.actor.id),
        text: accepted.lastSeq === accepted.receipt.seq ? observed.text : accepted.result.answer.say.join('\n'),
        mentions: accepted.result.answer.mentions });
    }
    lateGroups.delete(accepted.requestId);
  }

  const queue = createRoomSpeechQueue({ now, random, timing, onReceiptTimeout(requestId, playerId, operationId) {
    const group = publicTurns.get(requestId);
    if (group) {
      publicTurns.delete(requestId);
      releasedGroups.set(requestId, group);
    }
    if (group && group.day === openingDay) finishOpeningSeat(playerId);
    // A newer day's turn can wait for this seat's write until its own deadline.
    const day = requestDays.get(requestId);
    for (const [id, pending] of publicTurns) {
      if (pending.playerId === playerId && pending.day === day) queue.cancel(id);
    }
    options.onFailure?.('AI 玩家发言回执超时，已释放频道，等待核对操作 ' + operationId);
  }, onComplete(event) {
    requestDays.delete(event.requestId);
    const released = releasedGroups.get(event.requestId);
    const group = released ?? publicTurns.get(event.requestId);
    releasedGroups.delete(event.requestId);
    publicTurns.delete(event.requestId);
    let finishedOpeningRound = false;
    if (group && !released && group.day === openingDay) {
      const opener = group.opening;
      if (event.kind === 'speech-ready') finishedOpeningRound = finishOpeningSeat(event.playerId);
      else if (opener) {
        const missingRoundSnapshot = (event.kind === 'cancelled' || event.kind === 'failed') &&
          seats.get(event.playerId)?.snapshot()?.game?.dayNumber !== group.day;
        if (event.kind === 'expired' && event.waitingForChannel && openingQueue?.includes(event.playerId)) {
          retryAtOpeningHead.add(event.playerId);
        } else if (!opener.interrupted && !(missingRoundSnapshot && waitForOpeningSeat(event.playerId))) {
          finishOpeningSeat(event.playerId);
        }
      }
    }
    if (group && event.kind === 'speech-ready' && !disposed) {
      notePublicTurn(group.day, event.lastSeq, event.playerId);
      lastCompletedPublicSeq = Math.max(lastCompletedPublicSeq, event.lastSeq);
      lastSpeech.set(event.playerId, now());
      spokenCountTotal.set(event.playerId, (spokenCountTotal.get(event.playerId) ?? 0) + 1);
      if (group.day === ambientDay) {
        spokenToday.add(event.playerId);
        if (group.counted) ambientSpoken++;
      }
      if (!group.opening && !released) {
        if (!finishedOpeningRound) deferAmbient();
        if (group.counted && group.day === ambientDay && event.lastSeq > newestHumanSeq && ++chainDepth >= timing.breatheChainLimit) {
          breatheUntil = now() + sampleSpeechTime(timing.breatheGapMs, random);
          chainDepth = 0;
        }
        group.accepted = event;
        lateGroups.set(event.requestId, group);
        routeGroup(group);
      }
    } else if (!released && group?.counted && group.day === ambientDay && (event.kind === 'failed' || event.kind === 'silent')) {
      deferAmbient(timing.retryAmbientGapMs);
    }
    options.onComplete?.(event);
  } });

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
    requestTask: SpeechScheduled['requestTask'], { requiredPublic = false, counted = false, opening, debouncedHumanWake, eligible }: OpportunityWindow = {}) {
    const { seat, snapshot: { game } } = entry;
    const playerId = seat.actor.id;
    const id = requestId(playerId, opportunityId);
    const phase = phaseKey(game);
    const seatNumber = game.self.seat;
    const votingEndsAt = game.voting && game.voting.deadline + game.voting.order.length * (entry.snapshot.setup.times?.vote ?? 5) * 1000;
    const deadlineAt = Math.min(now() + timing.optionalTurnDeadlineMs, game.phaseDeadline ?? votingEndsAt ?? Infinity);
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
    const scheduled = queue.schedule({
      opportunityId, requestId: id, playerId, task, route, requestTask, deadlineAt, turns: seat.turns, debouncedHumanWake,
      refresh: () => seat.refresh(),
      valid,
      readyToPublish: opening ? () => openingDay === game.dayNumber && openingQueue?.[0] === playerId && !openingPaused() : undefined,
      tailValid() {
        const snapshot = seat.snapshot();
        // A failed refresh clears this cache. The bound chat operation still checks
        // room, seat and recipient, and calls tailWindow with the live game before append.
        if (!snapshot) return true;
        return !!active(seat, snapshot) && tailWindow(snapshot.game) && routeAvailable(snapshot);
      },
      generate(state, call) {
        const { self, information, actions, log } = seat.facts();
        return seat.speak({ self, information, actions, log, ...state.state }, task, call);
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
              }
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
    requestDays.set(id, game.dayNumber);
    if (requestTask === 'ai-private-chat' && route.channel === 'direct' && task.trigger === 'proactive' &&
      !budget.openWhisper(game.dayNumber, playerId, route.peerAccountId, id)) {
      queue.cancel(id);
      return false;
    }
    if (requiredPublic) budget.registerRequiredPublic(playerId, game.dayNumber, id);
    if (route.channel === 'public') {
      publicTurns.set(id, { playerId, phase, day: game.dayNumber, counted, trigger: task.trigger, opening });
      lastAttempt.set(playerId, ++publicAttempt);
      attemptedToday.add(playerId);
      attemptCountToday.set(playerId, (attemptCountToday.get(playerId) ?? 0) + 1);
    }
    try { options.onSchedule?.(structuredClone({ requestId: id, playerId, seat: seatNumber, opportunityId, task, requestTask, deadlineAt })); }
    catch { /* Observers cannot change scheduling. */ }
    return id;
  }

  function speaker(snapshot: SnapshotDto, accountId: string, displayName: string): PlayerChatSpeaker {
    const storyteller = snapshot.room.storyteller;
    if (storyteller.kind === 'human' && storyteller.accountId === accountId) {
      return { kind: 'storyteller', id: accountId, name: displayName };
    }
    return snapshot.room.members.find(member => member.accountId === accountId)?.seat ??
      { kind: 'spectator', id: accountId, name: displayName };
  }

  function observeChat(event: ChatEvent) {
    if (event.roomId !== roomId || event.gameId !== gameId) return;
    if (event.receipt) queue.observe(event.receipt);
    if (disposed) return;
    const { sender, recipient, seq } = event.entry;
    if (event.channel === 'public' && event.receipt) {
      const receipt = event.receipt;
      const baseId = receipt.operationId.split('.')[0]!;
      const group = publicTurns.get(baseId) ?? lateGroups.get(baseId);
      if (group) {
        if (receipt.channel === 'public' && receipt.gameId === gameId && receipt.playerId === sender.accountId &&
          receipt.seq === seq && (!event.position || (event.position.day === group.day && event.position.phase === 'day')) &&
          (!group.observed || seq > group.observed.seq)) {
          // The subscription fires once, even if no seat currently has a readable snapshot.
          group.observed = { seq, senderId: sender.accountId, text: event.entry.body, listeners: [...event.recipients], at: now() };
          routeGroup(group);
        }
        return;
      }
    }
    // The committed position and recipient list survive a temporary seat-cache outage.
    if (event.channel === 'public' && !event.receipt && event.position?.phase === 'day' &&
      event.recipients.some(id => seats.has(id))) notePublicTurn(event.position.day, seq, sender.accountId);
    const recipientId = recipient?.accountId;
    const listeners = event.recipients.flatMap(id => {
      const entry = active(seats.get(id));
      const game = entry?.snapshot.game;
      if (!entry || !game || (event.position && (game.dayNumber !== event.position.day || game.phase !== event.position.phase))) return [];
      return [entry];
    });
    const view = listeners[0]?.snapshot;
    const senderMember = view?.room.members.find(member => member.accountId === sender.accountId);
    if (!view || !senderMember) return;

    if (event.channel === 'evil') {
      // AI messages already enter the authorized history. Only human messages wake
      // group replies, so an accepted AI reply cannot create an endless chain.
      if (senderMember.ai || seq <= newestEvilSeq) return;
      newestEvilSeq = seq;
      evilEvent = { seq, phase: phaseKey(view.game), at: now(),
        listeners: listeners.filter(row => row.seat.actor.id !== sender.accountId).map(row => row.seat.actor.id) };
      queue.noteEvilMessage();
    } else if (event.channel === 'direct') {
      if (!recipientId || !listeners.some(row => row.seat.actor.id === recipientId)) return;
      const key = JSON.stringify([sender.accountId, recipientId]);
      if (seq <= (newestDirectSeq.get(key) ?? 0)) return;
      newestDirectSeq.set(key, seq);
      if (!senderMember.ai) queue.noteHumanMessage(sender.accountId, recipientId);
      directEvents.push({ seq, senderId: sender.accountId, recipientId, ai: !!senderMember.ai,
        from: speaker(view, sender.accountId, sender.displayName), phase: phaseKey(view.game), at: now() });
    } else if (publicWindow(view.game)) {
      const phase = phaseKey(view.game);
      const wake = { seq, phase, senderId: sender.accountId, senderSeat: senderMember.seat ?? undefined,
        ai: !!senderMember.ai, text: event.entry.body, listeners: listeners.map(row => row.seat.actor.id), at: now() };
      if (wake.ai && event.receipt) return;
      if (!event.position) notePublicTurn(view.game.dayNumber, seq, sender.accountId);
      if (wake.ai) {
        router.observe(wake);
      } else if (seq > newestHumanSeq && router.observe(wake)) {
        newestHumanSeq = seq;
        if (seq > lastCompletedPublicSeq) {
          chainDepth = 0;
          breatheUntil = 0;
        }
        queue.noteHumanMessage(sender.accountId);
      }
    }
  }
  const unsubscribe = application.subscribeChatEvents(observeChat);

  function scheduleEvil() {
    const event = evilEvent;
    evilEvent = undefined;
    if (!event || now() >= event.at + timing.optionalTurnDeadlineMs) return;
    for (const playerId of event.listeners) {
      const entry = active(seats.get(playerId));
      const group = entry?.snapshot.game.evilChat;
      if (!entry || !group || phaseKey(entry.snapshot.game) !== event.phase) continue;
      const opportunityId = JSON.stringify(['evil', event.seq]);
      const id = schedule(entry, opportunityId, { kind: 'speech', channel: 'evil', trigger: 'reply',
        prompt: `在邪恶方群组内回复最近的人类消息。首日固定成员：${group.members.map(member => member.displayName).join('、')}；说书人可查看。此频道的群内计划仅群成员可见，勿将其当作公开发言。` },
      { channel: 'evil' }, 'human-private-chat');
      if (id) {
        const previous = evilTurns.get(playerId);
        if (previous) queue.cancel(previous);
        evilTurns.set(playerId, id);
      }
    }
  }

  function chooseSpeaker(candidates: readonly ActiveSeat[]) {
    if (candidates.length === 1) return candidates[0];
    if (!candidates.length) return undefined;
    const isAlive = (entry: ActiveSeat) =>
      entry.snapshot.game.players.find(player => player.seat === entry.snapshot.game.self.seat)?.alive !== false;
    const unattempted = candidates.filter(entry => !attemptedToday.has(entry.seat.actor.id));
    const newlyDead = unattempted.filter(entry => entry.snapshot.game.dayNumber >= 2 && entry.seat.diedToday?.(entry.snapshot.game.dayNumber));
    const unattemptedAlive = unattempted.filter(isAlive);
    const alivePool = candidates.filter(isAlive);
    const basePool = newlyDead.length ? newlyDead
      : unattemptedAlive.length ? unattemptedAlive
      : unattempted.length ? unattempted
      : alivePool.length ? alivePool
      : candidates;
    // Balance total attempts today (including anchored wakes) without letting
    // persistently silent or failing seats starve healthy ones.
    const attemptsOf = (entry: ActiveSeat) => attemptCountToday.get(entry.seat.actor.id) ?? 0;
    const minAttempts = Math.min(...basePool.map(attemptsOf));
    const pool = basePool.filter(entry => attemptsOf(entry) === minAttempts);
    const lastTurn = (entry: ActiveSeat) => lastAttempt.get(entry.seat.actor.id) ?? 0;
    const oldest = Math.min(...pool.map(lastTurn));
    const tied = pool.filter(entry => lastTurn(entry) === oldest);
    // Failed and silent attempts also advance rotation. Recency must not lock out
    // the last successful speaker after every other seat has had another chance.
    const others = tied.filter(entry => entry.seat.actor.id !== recentPublicTurns.at(-1)?.playerId);
    const eligible = others.length ? others : tied;
    const fresh = eligible.filter(entry => !recentPublicTurns.some(turn => turn.playerId === entry.seat.actor.id));
    const choices = fresh.length ? fresh : eligible;
    return choices[randomIndex(choices.length, random)];
  }

  function scheduleDirect(events: readonly DirectEvent[]) {
    for (const event of events) {
      const entry = active(seats.get(event.recipientId));
      if (!entry || phaseKey(entry.snapshot.game) !== event.phase ||
          !entry.snapshot.room.members.some(member => member.accountId === event.senderId) ||
          now() >= event.at + timing.optionalTurnDeadlineMs) continue;
      const opportunityId = JSON.stringify(['direct', event.senderId, event.recipientId, event.seq]);
      const id = requestId(event.recipientId, opportunityId);
      if (event.ai && !budget.replyWhisper(entry.snapshot.game.dayNumber, event.recipientId, event.senderId, id)) continue;
      if (schedule(entry, opportunityId, { kind: 'speech', channel: 'direct', trigger: 'reply', to: event.from },
        { channel: 'direct', peerAccountId: event.senderId }, event.ai ? 'ai-private-chat' : 'human-private-chat')) {
        const key = JSON.stringify([event.senderId, event.recipientId]);
        const previous = directTurns.get(key);
        if (previous) queue.cancel(previous);
        directTurns.set(key, id);
      }
    }
  }

  function scheduleWhisper(available: readonly ActiveSeat[], day: number) {
    const at = now();
    if (openingDay !== day || dayChatStartedAt === undefined || at - dayChatStartedAt < timing.directStartDelayMs ||
      at - lastWhisperOpenedAt < timing.directOpenGapMs || openingQueue?.length || batches.length || router.hasPending() ||
      !budget.canOpenWhisper(day) || !budget.canAdmitWhisper()) return;
    const pairs = available.slice(1).flatMap((_, offset) => available.flatMap((from, index) => {
      const to = available[(index + offset + 1) % available.length]!;
      const legal = phaseKey(from.snapshot.game) === phaseKey(to.snapshot.game) &&
        from.snapshot.room.members.some(member => member.accountId === to.seat.actor.id && member.ai && member.seat === to.snapshot.game.self.seat);
      return legal ? [{ from, to }] : [];
    }));
    if (!pairs.length) return;
    const { from, to } = pairs[whisperTurn % pairs.length]!;
    const opportunityId = JSON.stringify(['whisper', day, whisperTurn]);
    if (schedule(from, opportunityId, { kind: 'speech', channel: 'direct', trigger: 'proactive', to: to.snapshot.game.self.seat },
      { channel: 'direct', peerAccountId: to.seat.actor.id }, 'ai-private-chat', { eligible: chatDiscussionWindow })) {
      whisperTurn++;
      lastWhisperOpenedAt = at;
    }
  }

  function scheduleCourt(entries: readonly ActiveSeat[]) {
    const game = entries.find(row => publicWindow(row.snapshot.game) &&
      ['debate', 'vote'].includes(row.snapshot.game.dayStage ?? ''))?.snapshot.game;
    const nomination = game?.pendingNomination ?? game?.voting;
    if (!game || !nomination) { court = undefined; return false; }
    const key = nominationKey(game)!;
    const voteId = game.voting?.id;
    if (!court || court.key !== key || (voteId && court.voteId && court.voteId !== voteId)) {
      court = { key, sequence: ++courtSequence, offered: new Set() };
      for (const id of publicTurns.keys()) queue.cancel(id);
    }
    court.voteId = voteId;
    if (publicTurns.size) return true;
    for (const trigger of ['prosecute', 'defense'] as const) {
      if (court.offered.has(trigger) || (trigger === 'prosecute' && game.dayStage !== 'debate')) continue;
      court.offered.add(trigger);
      const speaker = trigger === 'prosecute' ? nomination.nominator : nomination.nominee;
      const entry = entries.find(row => phaseKey(row.snapshot.game) === phaseKey(game) && row.snapshot.game.self.seat === speaker);
      if (entry && schedule(entry, JSON.stringify([trigger, key, court.sequence]), { kind: 'speech', channel: 'public', trigger },
        { channel: 'public' }, 'public-chat', { requiredPublic: true })) return true;
    }
    return false;
  }

  function collectWakes() {
    for (const event of router.flush()) {
      const later = batches.findIndex(other => other.event.seq > event.seq);
      if (later < 0) batches.push({ event });
      else batches.splice(later, 0, { event });
    }
  }

  function planWakes(event: SpeechWakeEvent, entries: readonly ActiveSeat[]) {
    const audience = entries.filter(row => event.listeners.includes(row.seat.actor.id)
      && publicWindow(row.snapshot.game) && phaseKey(row.snapshot.game) === event.phase);
    if (!audience.length) return { wakes: [], parallel: false };
    const candidates = audience.map(({ seat }) => {
      const { self } = seat.facts();
      const { strategy } = seat.turns.read().state;
      return { playerId: seat.actor.id, seat: self.seat, roleId: self.role, bluffRoleId: strategy.bluff?.roleId ?? null,
        pushTarget: strategy.push?.target ?? null, lastSpokeAt: lastSpeech.get(seat.actor.id) };
    });
    const roster = audience[0]!.snapshot.room.members.flatMap(member =>
      member.seat === null ? [] : [{ seat: member.seat, name: member.displayName }]);
    const plan = planSpeechWake(event, candidates, roster, recentPublicTurns.map(turn => turn.playerId));
    if (!event.ai) return plan;
    if (plan.anchored) return { ...plan, wakes: plan.wakes.slice(0, 2) };
    // An unanchored AI relay is another autonomous opportunity. Counting only
    // successful speech here would repeatedly pick the same failed cold seat.
    const next = chooseSpeaker(audience.filter(row => row.seat.actor.id !== event.senderId &&
      row.snapshot.game.self.seat !== event.senderSeat &&
      row.seat.actor.id !== recentPublicTurns.at(-1)?.playerId &&
      !queue.waitingForReceipt(row.seat.actor.id) && optionalPublicWindow(row.snapshot.game)));
    const wakes: SpeechWake[] = next ? [{ playerId: next.seat.actor.id, priority: 2, reason: 'cold' }] : [];
    return { ...plan, wakes };
  }

  function scheduleWakes(entries: readonly ActiveSeat[], humanOnly = false) {
    while (batches.length) {
      const index = humanOnly ? batches.findIndex(batch => !batch.event.ai) : 0;
      if (index < 0) return;
      const batch = batches[index]!;
      const { event } = batch;
      const staleAfterMs = event.ai ? timing.wakeStaleMs : timing.optionalTurnDeadlineMs;
      if (now() >= event.at + staleAfterMs || (event.ai &&
        (event.seq <= newestHumanSeq || ambientAtLimit()))) { batches.splice(index, 1); continue; }
      if (event.ai && now() < breatheUntil) return;
      const plan = batch.plan ??= planWakes(event, entries);
      const wakes = plan.wakes.splice(0, plan.parallel ? plan.wakes.length : 1);
      if (!plan.wakes.length) batches.splice(index, 1);
      for (const wake of wakes) {
        if (event.ai && (recentPublicTurns.at(-1)?.playerId === wake.playerId ||
          (wake.reason !== 'cold' && recentPublicTurns.filter(turn => turn.playerId === wake.playerId).length >= 2))) continue;
        const entry = entries.find(row => row.seat.actor.id === wake.playerId && phaseKey(row.snapshot.game) === event.phase);
        if (!entry) continue;
        const id = schedule(entry, JSON.stringify(['public', event.seq]), { kind: 'speech', channel: 'public', trigger: 'proactive' },
          { channel: 'public' }, 'public-chat', { requiredPublic: !event.ai, counted: event.ai,
            eligible: event.ai ? optionalPublicWindow : undefined, debouncedHumanWake: !event.ai });
        if (id && !event.ai) {
          for (const [requestId, group] of publicTurns) {
            if (group.opening?.playerId !== wake.playerId) continue;
            group.opening.interrupted = true;
            queue.cancel(requestId);
          }
        }
      }
      if (publicTurns.size) return;
    }
  }

  function updateOpening(snapshot: ActiveSeat['snapshot']) {
    const day = snapshot.game.dayNumber;
    const chat = snapshot.game.phase === 'day' && snapshot.game.dayStage === 'chat';
    if ((!chat || day !== openingDay) && openingQueue?.length) {
      openingQueue.length = 0;
      openingWaitDeadlines.clear();
      retryAtOpeningHead.clear();
      for (const [id, group] of publicTurns) if (group.opening) queue.cancel(id);
    }
    if (!chat || day === openingDay) return;
    openingDay = day;
    dayChatStartedAt = now();
    if (day > 1 && !timing.laterDayOpeningSeats) {
      openingQueue = undefined;
      return;
    }
    const table = snapshot.room.members.filter(member => member.seat !== null).sort((a, b) => a.seat! - b.seat!);
    if (day === 1) {
      const start = randomIndex(table.length, random);
      openingQueue = [...table.slice(start), ...table.slice(0, start)]
        .filter(member => member.ai && seats.has(member.accountId) && !spokenToday.has(member.accountId)).map(member => member.accountId);
      return;
    }
    const { dawn, players } = snapshot.game;
    const dawnDeaths = new Set(dawn?.day === day ? dawn.deaths : []);
    const aliveSeats = new Set(players.filter(player => player.alive).map(player => player.seat));
    const newlyDead: string[] = [], alive: string[] = [];
    for (const { ai, seat, accountId } of table) {
      const player = ai && seats.get(accountId);
      if (!player || seat === null) continue;
      if (dawnDeaths.has(seat) || (player.snapshot()?.game?.dayNumber === day && player.diedToday?.(day))) newlyDead.push(accountId);
      else if (aliveSeats.has(seat) && !spokenToday.has(accountId)) alive.push(accountId);
    }
    alive.sort((a, b) =>
      (spokenCountTotal.get(a) ?? 0) - (spokenCountTotal.get(b) ?? 0)
      || (lastSpeech.get(a) ?? -Infinity) - (lastSpeech.get(b) ?? -Infinity));
    openingQueue = [...newlyDead, ...alive].slice(0, timing.laterDayOpeningSeats);
  }

  function scheduleOpening(entries: readonly ActiveSeat[], snapshot: ActiveSeat['snapshot']) {
    if (snapshot.game.dayNumber !== openingDay || !openingQueue || openingPaused()) return;
    const turns = [...publicTurns.values()];
    const pending = new Set(turns.filter(group => group.day === openingDay && group.opening).map(group => group.playerId));
    let freeSlots = budget.availableOptionalSlots();
    for (const playerId of openingQueue.slice(0, 2)) {
      const entry = entries.find(row => row.seat.actor.id === playerId);
      const pendingHere = pending.has(playerId);
      if (!pendingHere && openingWaitExpired(playerId, snapshot.game.phaseDeadline)) {
        finishOpeningSeat(playerId);
        continue;
      }
      const waitingForPriorTurn = turns.some(group => group.day !== openingDay && group.playerId === playerId) || queue.waitingForReceipt(playerId);
      if (waitingForPriorTurn || (entry && entry.snapshot.game.dayNumber !== openingDay)) {
        if (!waitForOpeningSeat(playerId, snapshot.game.phaseDeadline)) finishOpeningSeat(playerId);
        continue;
      }
      if (!entry) {
        const seated = snapshot.room.members.some(member => member.accountId === playerId && member.ai && member.seat !== null);
        if (seated && !seats.get(playerId)?.snapshot() && waitForOpeningSeat(playerId, snapshot.game.phaseDeadline)) return;
        if (pendingHere) return;
        finishOpeningSeat(playerId);
        continue;
      }
      if (pendingHere || (retryAtOpeningHead.has(playerId) && playerId !== openingQueue[0])) continue;
      if (pending.size >= 2 || freeSlots <= 0) return;
      if (!chatDiscussionWindow(entry.snapshot.game)) continue;
      if (!schedule(entry, JSON.stringify(['opening', ++openingAttempt]), { kind: 'speech', channel: 'public', trigger: 'opening' },
        { channel: 'public' }, 'public-chat', { opening: { playerId }, eligible: chatDiscussionWindow })) finishOpeningSeat(playerId);
      else {
        openingWaitDeadlines.delete(playerId);
        pending.add(playerId);
        freeSlots--;
      }
    }
  }

  function scheduleAmbient(today: readonly ActiveSeat[], day: number | undefined) {
    if (batches.length || router.hasPending() || now() < Math.max(nextAmbientAt, breatheUntil) || ambientAtLimit() ||
      budget.availableOptionalSlots() <= 0) return;
    const entry = chooseSpeaker(today);
    if (!entry) return;
    const deadOpener = day !== undefined && day >= 2 && !spokenToday.has(entry.seat.actor.id) && entry.seat.diedToday?.(day);
    const trigger = (ambientSequence === 0 && !(openingDay === day && openingQueue)) || deadOpener ? 'opening' : 'proactive';
    const id = JSON.stringify(['ambient', day, ambientSequence++]);
    schedule(entry, id, { kind: 'speech', channel: 'public', trigger }, { channel: 'public' }, 'public-chat',
      { eligible: optionalPublicWindow, counted: true });
  }

  function schedulePublic(entries: readonly ActiveSeat[]) {
    // Seats can observe a day change on different polls.
    const day = entries.length ? Math.max(...entries.map(row => row.snapshot.game.dayNumber)) : undefined;
    if (day !== undefined && ambientDay !== undefined && day < ambientDay) return;
    if (day !== undefined && day !== ambientDay) {
      ambientDay = day;
      enterSpeakerDay(day);
      spokenToday.clear();
      attemptCountToday.clear();
      attemptedToday.clear();
      ambientSpoken = ambientSequence = chainDepth = 0;
      nextAmbientAt = now();
      breatheUntil = 0;
    }
    const currentEntries = entries.filter(row => row.snapshot.game.dayNumber === day);
    const snapshot = currentEntries[0]?.snapshot;
    if (snapshot) updateOpening(snapshot);
    for (const [id, group] of lateGroups) {
      if (currentEntries.length && !currentEntries.some(row => phaseKey(row.snapshot.game) === group.phase)) lateGroups.delete(id);
      else routeGroup(group);
    }
    if (scheduleCourt(currentEntries)) return;
    collectWakes();
    const today = currentEntries.filter(row => !queue.waitingForReceipt(row.seat.actor.id) && optionalPublicWindow(row.snapshot.game));
    if (openingQueue?.length) {
      if (!otherPublicTurnPending()) scheduleWakes(currentEntries, true);
      if (snapshot) scheduleOpening(entries, snapshot);
      return;
    }
    if (!publicTurns.size) {
      scheduleWakes(currentEntries);
      if (!publicTurns.size) scheduleAmbient(today, day);
      // A newly queued public turn has not yet acquired its provider slot.
      if (publicTurns.size) return;
    }
    if (day !== undefined) scheduleWhisper(today.filter(row => row.snapshot.game.dayStage === 'chat'), day);
  }

  return {
    tick() {
      if (disposed) return;
      scheduleEvil();
      scheduleDirect(directEvents.splice(0));
      const entries = [...seats.values()].flatMap(seat => active(seat) ?? []);
      schedulePublic(entries);
      queue.tick();
    },
    noteHumanTyping: queue.noteHumanTyping,
    reconcile: queue.reconcile,
    pendingReceipts: queue.pendingReceipts,
    dispose() {
      if (drained) return drained;
      disposed = true;
      const settled = queue.dispose();
      drained ??= settled.then(unsubscribe);
      directEvents.length = 0;
      evilEvent = undefined;
      evilTurns.clear();
      newestDirectSeq.clear();
      directTurns.clear();
      requestDays.clear();
      publicTurns.clear();
      lateGroups.clear();
      releasedGroups.clear();
      batches.length = 0;
      router.clear();
      return drained;
    },
  };
}
