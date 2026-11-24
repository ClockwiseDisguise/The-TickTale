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
import { randomIndex, sampleSpeechTime } from './speech-timing.js';
import type { SpeechCompletion, SpeechScheduled } from './speech-types.js';

export interface RoomSpeechSeat {
  readonly actor: ApplicationActor;
  readonly turns: ReturnType<typeof createSeatTurns>;
  readonly speak: LlmPlayer['speak'];
  snapshot(): SnapshotDto | undefined;
  refresh(): Promise<void>;
  facts(): SeatFacts;
  revision(): string;
}

type ActiveGame = GameDto & { self: NonNullable<GameDto['self']> };
type ActiveSeat = { seat: RoomSpeechSeat; snapshot: SnapshotDto & { game: ActiveGame } };
type PublicEvent = { seq: number; senderId: string; phase: string; listeners: readonly string[]; at: number };
type DirectEvent = { seq: number; senderId: string; recipientId: string; from: PlayerChatSpeaker; ai: boolean; phase: string; at: number };
type OpportunityWindow = { requiredPublic?: boolean; observedAt?: number; eligible?: (game: GameDto) => boolean };
const publicWindow = (game: GameDto) => game.phase === 'day' && ['chat', 'nominations', 'debate', 'vote'].includes(game.dayStage ?? '');
const optionalWindow = (game: GameDto) => game.phase === 'day' && game.dayStage === 'chat' && !game.busy &&
  !game.pendingNomination && !game.voting && !game.pendingDeclaration && !game.pendingDeclarationReview;
const phaseKey = (game: GameDto) => JSON.stringify([game.id, game.lifecycle, game.dayNumber, game.phase, game.dayStage,
  game.pendingNomination, game.voting?.id, game.nominations?.length]);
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
  onSchedule?: (event: SpeechScheduled) => void;
  onComplete?: (event: SpeechCompletion) => void;
}) {
  const { application, roomId, gameId, seats, budget, now = Date.now, random = Math.random, timing = playerTiming } = options;
  let disposed = false;
  let drained: Promise<void> | undefined;
  let publicEvent: PublicEvent | undefined;
  let publicTurn: { requestId: string; trigger: PlayerSpeechTask['trigger'] } | undefined;
  const directEvents: DirectEvent[] = [];
  let newestPublicSeq = 0;
  const newestDirectSeq = new Map<string, number>();
  const directTurns = new Map<string, string>();
  const lastPublicTurn = new Map<string, number>();
  let publicTurnNumber = 0;
  let ambientDay: number | undefined;
  let ambientAttempts = 0;
  let nextAmbientAt = 0;
  let whisperTurn = 0;
  const deferAmbient = () => { nextAmbientAt = now() + sampleSpeechTime(timing.ambientGapMs, random); };
  const queue = createRoomSpeechQueue({ now, random, timing, onComplete(event) {
    if (publicTurn?.requestId === event.requestId) publicTurn = undefined;
    if (event.kind === 'speech-ready' && event.task.channel === 'public') deferAmbient();
    options.onComplete?.(event);
  } });

  function active(seat: RoomSpeechSeat | undefined): ActiveSeat | undefined {
    const snapshot = seat?.snapshot();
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
    requestTask: SpeechScheduled['requestTask'], { requiredPublic = false, observedAt = now(), eligible }: OpportunityWindow = {}) {
    const { seat, snapshot: { game } } = entry;
    const playerId = seat.actor.id;
    const id = requestId(playerId, opportunityId);
    const phase = phaseKey(game);
    const seatNumber = game.self.seat;
    const votingEndsAt = game.voting && game.voting.deadline + game.voting.order.length * (entry.snapshot.setup.times?.vote ?? 5) * 1000;
    const deadlineAt = Math.min(observedAt + timing.optionalTurnDeadlineMs, game.phaseDeadline ?? votingEndsAt ?? Infinity);
    const eligibleGame = (current: GameDto | null | undefined) => !!current && current.self?.seat === seatNumber &&
      phaseKey(current) === phase && now() < (current.phaseDeadline ?? Infinity) &&
      (route.channel === 'direct' || publicWindow(current)) && (eligible?.(current) ?? true);
    function valid() {
      const current = active(seat)?.snapshot;
      return !!current && eligibleGame(current.game) && (route.channel === 'public' ||
        current.room.members.some(member => member.accountId === route.peerAccountId));
    }
    if (deadlineAt <= now() || !valid()) return false;
    const chat = application.bindSeatChat(seat.actor, roomId, { gameId, seat: seatNumber, operationId: id }, route);
    const scheduled = queue.schedule({
      opportunityId, requestId: id, playerId, task, route, requestTask, deadlineAt, turns: seat.turns,
      refresh: () => seat.refresh(),
      valid,
      revision: () => seat.revision(),
      generate(state, call) {
        const { self, information, actions, log } = seat.facts();
        return seat.speak({ self, information, actions, log, ...state.state }, task, call);
      },
      async write(say, canPublish) {
        const expectedHead = seat.snapshot()?.game?.journalHead;
        let guardDenied = false;
        try {
          return await chat.send(say, current => {
            try {
              if (canPublish() && eligibleGame(current) && current?.journalHead === expectedHead) return true;
            } catch { /* A local guard failure is a definitive pre-append denial. */ }
            guardDenied = true;
            return false;
          });
        } catch (error) {
          if (guardDenied || (error instanceof RoomError && preAppendErrors.has(error.code))) return 'rejected';
          return 'unknown';
        }
      },
      async lookup() { return (await chat.lookup()) ?? 'unknown'; },
    });
    if (!scheduled) return false;
    if (requiredPublic) budget.registerRequiredPublic(playerId, game.dayNumber, id);
    if (route.channel === 'public') {
      publicTurn = { requestId: id, trigger: task.trigger };
      lastPublicTurn.set(playerId, ++publicTurnNumber);
      deferAmbient();
    }
    try { options.onSchedule?.(structuredClone({ requestId: id, playerId, seat: seatNumber, opportunityId, task, requestTask, deadlineAt })); }
    catch { /* Observers cannot change scheduling. */ }
    return true;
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

    if (event.channel === 'direct') {
      if (!recipientId || !listeners.some(row => row.seat.actor.id === recipientId)) return;
      const key = JSON.stringify([sender.accountId, recipientId]);
      if (seq <= (newestDirectSeq.get(key) ?? 0)) return;
      newestDirectSeq.set(key, seq);
      if (!senderMember.ai) queue.noteHumanMessage(sender.accountId, recipientId);
      directEvents.push({ seq, senderId: sender.accountId, recipientId, ai: !!senderMember.ai,
        from: speaker(view, sender.accountId, sender.displayName), phase: phaseKey(view.game), at: now() });
    } else if (!senderMember.ai && publicWindow(view.game)) {
      const phase = phaseKey(view.game);
      if (seq <= newestPublicSeq) return;
      newestPublicSeq = seq;
      queue.noteHumanMessage(sender.accountId);
      publicEvent = { seq, senderId: sender.accountId, phase, listeners: listeners.map(row => row.seat.actor.id), at: now() };
    }
  }
  const unsubscribe = application.subscribeChatEvents(observeChat);

  function chooseSpeaker(candidates: readonly ActiveSeat[]) {
    if (!candidates.length) return undefined;
    const lastTurn = (entry: ActiveSeat) => lastPublicTurn.get(entry.seat.actor.id) ?? 0;
    const oldest = Math.min(...candidates.map(lastTurn));
    const tied = candidates.filter(entry => lastTurn(entry) === oldest);
    return tied[randomIndex(tied.length, random)];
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
        { channel: 'direct', peerAccountId: event.senderId }, event.ai ? 'ai-private-chat' : 'human-private-chat', { observedAt: event.at })) {
        const key = JSON.stringify([event.senderId, event.recipientId]);
        const previous = directTurns.get(key);
        if (previous) queue.cancel(previous);
        directTurns.set(key, id);
      }
    }
  }

  function scheduleWhisper(available: readonly ActiveSeat[], day: number) {
    if (!budget.canOpenWhisper(day)) return;
    const pairs = available.slice(1).flatMap((_, offset) => available.flatMap((from, index) => {
      const to = available[(index + offset + 1) % available.length]!;
      const legal = phaseKey(from.snapshot.game) === phaseKey(to.snapshot.game) &&
        from.snapshot.room.members.some(member => member.accountId === to.seat.actor.id && member.ai && member.seat === to.snapshot.game.self.seat);
      return legal ? [{ from, to }] : [];
    }));
    if (!pairs.length) return;
    const { from, to } = pairs[whisperTurn % pairs.length]!;
    const opportunityId = JSON.stringify(['whisper', day, whisperTurn]);
    const fromId = from.seat.actor.id;
    const toId = to.seat.actor.id;
    if (!budget.openWhisper(day, fromId, toId, requestId(fromId, opportunityId))) return;
    whisperTurn++;
    schedule(from, opportunityId, { kind: 'speech', channel: 'direct', trigger: 'proactive', to: to.snapshot.game.self.seat },
      { channel: 'direct', peerAccountId: toId }, 'ai-private-chat', { eligible: optionalWindow });
  }

  function schedulePublic(entries: readonly ActiveSeat[]) {
    for (const entry of entries) {
      const game = entry.snapshot.game;
      const nomination = game.pendingNomination ?? game.voting;
      if (nomination?.nominee !== game.self.seat || !['debate', 'vote'].includes(game.dayStage ?? '') || !publicWindow(game)) continue;
      if (publicTurn?.trigger === 'defense') return;
      const previous = publicTurn;
      const id = JSON.stringify(['defense', game.dayNumber, nomination.nominator, nomination.nominee, game.nominations?.length]);
      if (schedule(entry, id, { kind: 'speech', channel: 'public', trigger: 'defense' }, { channel: 'public' }, 'public-chat', { requiredPublic: true })) {
        if (previous) queue.cancel(previous.requestId);
        return;
      }
    }
    if (publicTurn) return;

    if (publicEvent) {
      const event = publicEvent;
      publicEvent = undefined;
      const entry = chooseSpeaker(entries.filter(row => row.seat.actor.id !== event.senderId && event.listeners.includes(row.seat.actor.id)
        && publicWindow(row.snapshot.game) && phaseKey(row.snapshot.game) === event.phase));
      if (entry && schedule(entry, JSON.stringify(['public', event.seq]), { kind: 'speech', channel: 'public', trigger: 'proactive' },
        { channel: 'public' }, 'public-chat', { requiredPublic: true, observedAt: event.at })) return;
    }

    const available = entries.filter(row => optionalWindow(row.snapshot.game));
    const day = available[0]?.snapshot.game.dayNumber;
    if (day === undefined) return;
    const today = available.filter(row => row.snapshot.game.dayNumber === day);
    if (day !== ambientDay) {
      ambientDay = day;
      ambientAttempts = 0;
      nextAmbientAt = now();
    }
    scheduleWhisper(today, day);
    if (queue.publicTyping() || now() < nextAmbientAt || ambientAttempts >= timing.ambientTurnsPerDay) return;
    const entry = chooseSpeaker(today);
    if (!entry) return;
    const trigger = ambientAttempts === 0 ? 'opening' : 'proactive';
    const id = JSON.stringify(['ambient', day, ambientAttempts]);
    if (schedule(entry, id, { kind: 'speech', channel: 'public', trigger }, { channel: 'public' }, 'public-chat', { eligible: optionalWindow })) ambientAttempts++;
  }

  return {
    tick() {
      if (disposed) return;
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
      newestDirectSeq.clear();
      directTurns.clear();
      lastPublicTurn.clear();
      publicEvent = undefined;
      publicTurn = undefined;
      return drained;
    },
  };
}
