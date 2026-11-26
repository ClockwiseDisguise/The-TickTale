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
  revision(): string;
}

type ActiveGame = GameDto & { self: NonNullable<GameDto['self']> };
type ActiveSeat = { seat: RoomSpeechSeat; snapshot: SnapshotDto & { game: ActiveGame } };
type WakeBatch = { event: SpeechWakeEvent; wakes: SpeechWake[]; parallel: boolean };
type GroupObservation = Pick<SpeechWakeEvent, 'seq' | 'senderId' | 'text' | 'listeners' | 'at'>;
type PublicGroup = { phase: string; day: number; counted: boolean; trigger: PlayerSpeechTask['trigger'];
  excludedSeat?: number; observed?: GroupObservation; accepted?: Extract<SpeechCompletion, { kind: 'speech-ready' }> };
const courtTrigger = (trigger: PlayerSpeechTask['trigger']) => trigger === 'prosecute' || trigger === 'defense';
type DirectEvent = { seq: number; senderId: string; recipientId: string; from: PlayerChatSpeaker; ai: boolean; phase: string; at: number };
type OpportunityWindow = { requiredPublic?: boolean; counted?: boolean; bypassCooldown?: boolean; debouncedHumanWake?: boolean; observedAt?: number; eligible?: (game: GameDto) => boolean };
const publicWindow = (game: GameDto) => game.phase === 'day' && ['chat', 'nominations', 'debate', 'vote'].includes(game.dayStage ?? '');
const optionalWindow = (game: GameDto) => game.phase === 'day' && game.dayStage === 'chat' && !game.busy &&
  !game.pendingNomination && !game.voting && !game.pendingDeclaration && !game.pendingDeclarationReview;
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
  onSchedule?: (event: SpeechScheduled) => void;
  onComplete?: (event: SpeechCompletion) => void;
}) {
  const { application, roomId, gameId, seats, budget, now = Date.now, random = Math.random, timing = playerTiming } = options;
  let disposed = false;
  let drained: Promise<void> | undefined;
  const router = createSpeechWakeRouter({ now });
  const batches: WakeBatch[] = [];
  const publicTurns = new Map<string, PublicGroup>();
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
  let publicAttempt = 0;
  let ambientDay: number | undefined;
  let ambientSpoken = 0;
  let ambientSequence = 0;
  let nextAmbientAt = 0;
  let whisperTurn = 0;
  let chainDepth = 0;
  let lastCompletedPublicSeq = 0;
  let lastAiWakePair: { phase: string; afterSeq: number; fromSeat: number; toSeat: number; requestId: string } | undefined;
  let breatheUntil = 0;
  let courtSequence = 0;
  let court: { key: string; voteId?: string; sequence: number; offered: Set<PlayerSpeechTask['trigger']> } | undefined;
  const deferAmbient = () => { nextAmbientAt = now() + sampleSpeechTime(timing.ambientGapMs, random); };

  function routeGroup(group: PublicGroup) {
    const { accepted, observed } = group;
    if (!accepted || observed?.seq !== accepted.lastSeq) return;
    if (now() >= observed.at + timing.optionalTurnDeadlineMs) {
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
        mentions: accepted.result.answer.mentions, excludedSeat: group.excludedSeat });
    }
    lateGroups.delete(accepted.requestId);
  }

  const queue = createRoomSpeechQueue({ now, random, timing, onComplete(event) {
    const group = publicTurns.get(event.requestId);
    publicTurns.delete(event.requestId);
    if (lastAiWakePair?.requestId === event.requestId) {
      // Keep the return-edge decision with its receipt, even if another wake
      // gets scheduled before this group's subscription metadata arrives.
      if (group && event.kind === 'speech-ready') group.excludedSeat = lastAiWakePair.fromSeat;
      lastAiWakePair = undefined;
    }
    if (group && event.kind === 'speech-ready' && !disposed) {
      lastCompletedPublicSeq = Math.max(lastCompletedPublicSeq, event.lastSeq);
      lastSpeech.set(event.playerId, now());
      if (group.day === ambientDay) {
        spokenToday.add(event.playerId);
        if (group.counted) ambientSpoken++;
      }
      deferAmbient();
      if (event.lastSeq > newestHumanSeq && ++chainDepth >= 2) {
        breatheUntil = nextAmbientAt;
        chainDepth = 0;
      }
      group.accepted = event;
      lateGroups.set(event.requestId, group);
      routeGroup(group);
    } else if (group?.counted && event.kind === 'failed') deferAmbient();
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
    requestTask: SpeechScheduled['requestTask'], { requiredPublic = false, counted = false, bypassCooldown, debouncedHumanWake, observedAt = now(), eligible }: OpportunityWindow = {}) {
    const { seat, snapshot: { game } } = entry;
    const playerId = seat.actor.id;
    const id = requestId(playerId, opportunityId);
    const phase = phaseKey(game);
    const seatNumber = game.self.seat;
    const votingEndsAt = game.voting && game.voting.deadline + game.voting.order.length * (entry.snapshot.setup.times?.vote ?? 5) * 1000;
    const deadlineAt = Math.min(observedAt + timing.optionalTurnDeadlineMs, game.phaseDeadline ?? votingEndsAt ?? Infinity);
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
    if (deadlineAt <= now() || !valid()) return false;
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
      opportunityId, requestId: id, playerId, task, route, requestTask, deadlineAt, turns: seat.turns, bypassCooldown, debouncedHumanWake,
      refresh: () => seat.refresh(),
      valid,
      tailValid() {
        const snapshot = seat.snapshot();
        // A failed refresh clears this cache. The bound chat operation still checks
        // room, seat and recipient, and calls tailWindow with the live game before append.
        if (!snapshot) return true;
        return !!active(seat, snapshot) && tailWindow(snapshot.game) && routeAvailable(snapshot);
      },
      revision: () => seat.revision(),
      generate(state, call) {
        const { self, information, actions, log } = seat.facts();
        return seat.speak({ self, information, actions, log, ...state.state }, task, call);
      },
      async write(say, canPublish, operationId) {
        const expectedHead = operationId === id ? seat.snapshot()?.game?.journalHead : undefined;
        let guardDenied = false;
        try {
          return await chat(operationId).send(say, current => {
            try {
              if (canPublish() && (operationId === id
                ? eligibleGame(current) && current?.journalHead === expectedHead : tailWindow(current))) return true;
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
    if (requiredPublic) budget.registerRequiredPublic(playerId, game.dayNumber, id);
    if (route.channel === 'public') {
      publicTurns.set(id, { phase, day: game.dayNumber, counted, trigger: task.trigger });
      lastAttempt.set(playerId, ++publicAttempt);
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
      if (wake.ai) {
        if (event.receipt) return;
        const pair = lastAiWakePair;
        const followsPair = pair?.phase === phase && seq > pair.afterSeq;
        const excludedSeat = followsPair && pair.toSeat === wake.senderSeat ? pair.fromSeat : undefined;
        if (router.observe({ ...wake, excludedSeat }) && followsPair) lastAiWakePair = undefined;
      } else if (seq > newestHumanSeq && router.observe(wake)) {
        newestHumanSeq = seq;
        if (lastAiWakePair && seq > lastAiWakePair.afterSeq) lastAiWakePair = undefined;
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
    if (!event) return;
    for (const playerId of event.listeners) {
      const entry = active(seats.get(playerId));
      const group = entry?.snapshot.game.evilChat;
      if (!entry || !group || phaseKey(entry.snapshot.game) !== event.phase) continue;
      const opportunityId = JSON.stringify(['evil', event.seq]);
      const id = schedule(entry, opportunityId, { kind: 'speech', channel: 'evil', trigger: 'reply',
        prompt: `在邪恶方群组内回复最近的人类消息。首日固定成员：${group.members.map(member => member.displayName).join('、')}；说书人可查看。此频道的群内计划仅群成员可见，勿将其当作公开发言。` },
      { channel: 'evil' }, 'human-private-chat', { observedAt: event.at });
      if (id) {
        const previous = evilTurns.get(playerId);
        if (previous) queue.cancel(previous);
        evilTurns.set(playerId, id);
      }
    }
  }

  function chooseSpeaker(candidates: readonly ActiveSeat[]) {
    if (!candidates.length) return undefined;
    const unspoken = candidates.filter(entry => !spokenToday.has(entry.seat.actor.id));
    const pool = unspoken.length ? unspoken : candidates;
    const lastTurn = (entry: ActiveSeat) => lastAttempt.get(entry.seat.actor.id) ?? 0;
    const oldest = Math.min(...pool.map(lastTurn));
    const tied = pool.filter(entry => lastTurn(entry) === oldest);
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
        { channel: 'public' }, 'public-chat', { requiredPublic: true, bypassCooldown: true })) return true;
    }
    return false;
  }

  function collectWakes(entries: readonly ActiveSeat[]) {
    for (const event of router.flush(queue.publicTyping())) {
      if (event.ai && event.seq <= newestHumanSeq) continue;
      const audience = entries.filter(row => event.listeners.includes(row.seat.actor.id)
        && publicWindow(row.snapshot.game) && phaseKey(row.snapshot.game) === event.phase);
      if (!audience.length) continue;
      const candidates = audience.map(({ seat }) => {
        const { self } = seat.facts();
        const { memory, strategy } = seat.turns.read().state;
        return { playerId: seat.actor.id, seat: self.seat, roleId: self.role, bluffRoleId: strategy.bluff?.roleId ?? null,
          pushTarget: strategy.push?.target ?? null, lastSpokeAt: lastSpeech.get(seat.actor.id),
          opposed: memory.links.flatMap(link => link.kind === 'opposed' && (link.a === self.seat || link.b === self.seat)
            ? [{ seat: link.a === self.seat ? link.b : link.a, strength: link.strength }] : []) };
      });
      const roster = audience[0]!.snapshot.room.members.flatMap(member =>
        member.seat === null ? [] : [{ seat: member.seat, name: member.displayName }]);
      const { wakes, parallel } = planSpeechWake(event, candidates.filter(row => row.seat !== event.excludedSeat), roster);
      if (wakes.length) {
        const batch = { event, wakes, parallel };
        const later = batches.findIndex(other => other.event.seq > event.seq);
        if (later < 0) batches.push(batch);
        else batches.splice(later, 0, batch);
      }
    }
  }

  function scheduleWakes(entries: readonly ActiveSeat[]) {
    while (batches.length) {
      const batch = batches[0]!;
      const { event } = batch;
      if (now() >= event.at + timing.optionalTurnDeadlineMs || (event.ai &&
        (event.seq <= newestHumanSeq || ambientSpoken >= timing.ambientTurnsPerDay))) { batches.shift(); continue; }
      if (event.ai && now() < breatheUntil) return;
      const wakes = batch.wakes.splice(0, batch.parallel ? batch.wakes.length : 1);
      if (!batch.wakes.length) batches.shift();
      for (const wake of wakes) {
        const entry = entries.find(row => row.seat.actor.id === wake.playerId && phaseKey(row.snapshot.game) === event.phase);
        if (!entry) continue;
        const id = schedule(entry, JSON.stringify(['public', event.seq]), { kind: 'speech', channel: 'public', trigger: 'proactive' },
          { channel: 'public' }, 'public-chat', { requiredPublic: !event.ai, counted: event.ai,
            observedAt: event.at, bypassCooldown: wake.bypassCooldown, debouncedHumanWake: !event.ai });
        if (id && event.ai && event.senderSeat !== undefined) {
          lastAiWakePair = { phase: event.phase, afterSeq: Math.max(event.seq, lastCompletedPublicSeq),
            fromSeat: event.senderSeat, toSeat: entry.snapshot.game.self.seat, requestId: id };
        }
      }
      if (publicTurns.size) return;
    }
  }

  function schedulePublic(entries: readonly ActiveSeat[]) {
    const day = entries[0]?.snapshot.game.dayNumber;
    if (lastAiWakePair && entries.length && !entries.some(row => phaseKey(row.snapshot.game) === lastAiWakePair?.phase)) {
      lastAiWakePair = undefined;
    }
    if (day !== undefined && day !== ambientDay) {
      ambientDay = day;
      spokenToday.clear();
      ambientSpoken = ambientSequence = chainDepth = 0;
      nextAmbientAt = now();
      breatheUntil = 0;
    }
    for (const [id, group] of lateGroups) {
      if (entries.length && !entries.some(row => phaseKey(row.snapshot.game) === group.phase)) lateGroups.delete(id);
      else routeGroup(group);
    }
    if (scheduleCourt(entries)) return;
    collectWakes(entries);
    const today = entries.filter(row => optionalWindow(row.snapshot.game) && row.snapshot.game.dayNumber === day);
    if (day !== undefined) scheduleWhisper(today, day);
    if (publicTurns.size) return;
    scheduleWakes(entries);
    if (publicTurns.size || batches.length || router.hasPending() || queue.publicTyping() ||
      now() < Math.max(nextAmbientAt, breatheUntil) || ambientSpoken >= timing.ambientTurnsPerDay) return;
    const entry = chooseSpeaker(today);
    if (!entry) return;
    const trigger = ambientSequence === 0 ? 'opening' : 'proactive';
    const id = JSON.stringify(['ambient', day, ambientSequence++]);
    schedule(entry, id, { kind: 'speech', channel: 'public', trigger }, { channel: 'public' }, 'public-chat',
      { eligible: optionalWindow, counted: true });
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
      publicTurns.clear();
      lateGroups.clear();
      batches.length = 0;
      router.clear();
      return drained;
    },
  };
}
