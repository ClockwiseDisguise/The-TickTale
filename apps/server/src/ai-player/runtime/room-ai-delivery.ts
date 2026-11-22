import { createHash } from 'node:crypto';
import type { ChatEvent } from '@ticktale/communication';
import type { ClientRequest, GameDto } from '@ticktale/protocol';
import { playerChatId, type LlmPlayer, type PlayerContext, type PlayerSpeechOpportunity, type PlayerSpeechScheduler, type PlayerSpeechTrigger } from '@ticktale/llm';
import type { RoomAiPlayersOptions, Seat } from './room-ai-players.js';
import { phaseKey, running, optionalWindow } from './room-ai-player-reference.js';
import { createRoomSpeechQueue } from './room-ai-speech-queue.js';
import { speechStyleForOpportunity } from './player-presets.js';
import type { JournalEntry } from '@ticktale/core';
import type { AbortSignalLike, ModelAttemptReservation, ModelAttemptWeight, RequestTask } from '@ticktale/llm';

interface Whisper { from: string; to: string; first: string; reply?: string; attempts: number }

/** One shared daily allowance per table. All counters are reserved synchronously before fetch. */
export function createRoomAiBudget() {
  const whispers = new Map<number, Whisper>();
  const optionalByDay = new Map<number, { requests: number; tokens: number }>();
  let inFlight = 0, optionalInFlight = 0;
  const stats = { admitted: 0, denied: 0, queuedRequired: 0, cancelledWaiting: 0, estimatedInputTokens: 0, maxOutputTokens: 0 };
  function reject(): false { stats.denied++; return false; }
  const waiting = new Set<() => void>();
  function isOptional(task: RequestTask, id: string) {
    return task === 'ai-private-chat' || (task === 'public-chat' && !/^(?:defense|public):/.test(id));
  }
  const budget = {
    openWhisper(day: number, from: string, to: string, first: string) {
      if (from === to || whispers.has(day)) return false;
      whispers.set(day, { from, to, first, attempts: 0 }); return true;
    },
    replyWhisper(day: number, from: string, to: string, reply: string) {
      const pair = whispers.get(day);
      if (!pair || pair.to !== from || pair.from !== to || pair.reply || pair.attempts >= 2) return false;
      pair.reply = reply; return true;
    },
    reserve(actor: string, day: number, task: RequestTask, id: string, weight: ModelAttemptWeight): ModelAttemptReservation {
      const optional = isOptional(task, id);
      const spent = optionalByDay.get(day) ?? { requests: 0, tokens: 0 };
      const estimate = weight.estimatedInputTokens + weight.maxOutputTokens;
      if (optional && (optionalInFlight >= 2 || spent.requests >= 30 || spent.tokens + estimate > 180000)) return reject();
      if (inFlight >= 6) return reject();
      if (task === 'ai-private-chat') {
        const group = whispers.get(day);
        if (!group || group.attempts >= 2 ||
          !((group.from === actor && group.first === id) || (group.to === actor && group.reply === id))) return reject();
        group.attempts++;
      }
      inFlight++;
      stats.admitted++; stats.estimatedInputTokens += weight.estimatedInputTokens; stats.maxOutputTokens += weight.maxOutputTokens;
      if (optional) {
        optionalInFlight++; spent.requests++; spent.tokens += estimate; optionalByDay.set(day, spent);
      }
      let released = false;
      return () => {
        if (released) return;
        released = true; inFlight--;
        if (optional) optionalInFlight--;
        waiting.values().next().value?.();
      };
    },
  };
  return { ...budget,
    statistics: () => ({ ...stats, aiWhisperDays: whispers.size, aiWhisperAttempts: [...whispers.values()].reduce((sum, row) => sum + row.attempts, 0) }),
    admit(actor: string, day: number, task: RequestTask, id: string, weight: ModelAttemptWeight, signal: AbortSignalLike) {
      if (signal.aborted) return false;
      if (inFlight < 6 || isOptional(task, id)) return budget.reserve(actor, day, task, id, weight);
      stats.queuedRequired++;
      return new Promise<ModelAttemptReservation>(resolve => {
        function finish() { waiting.delete(ready); signal.removeEventListener?.('abort', cancel); }
        function cancel() { finish(); stats.cancelledWaiting++; resolve(false); }
        function ready() {
          finish();
          resolve(signal.aborted ? false : budget.reserve(actor, day, task, id, weight));
        }
        waiting.add(ready); signal.addEventListener?.('abort', cancel, {once: true});
      });
    },
  };
}
export type RoomAiBudget = ReturnType<typeof createRoomAiBudget>;

/** The pair must already be known to this seat and have a concrete, current public action to discuss. */
export function tacticalWhisper(entries: readonly JournalEntry[], self: number, day: number, aiSeats: ReadonlySet<number>) {
  const challenge = entries.findLast(row => row.day === day && row.audience.kind === 'public' &&
    row.event.type === 'public.claim' && (row.event.claim.type === 'slayer' || row.event.claim.type === 'roleGuess'));
  if (!challenge || challenge.event.type !== 'public.claim') return;
  for (const row of entries) {
    const event = row.event;
    if (row.audience.kind !== 'seat' || row.audience.seat !== self || event.type !== 'information.received' ||
        event.recipientSeat !== self || event.actualMessage.type !== 'evilRecognition') continue;
    const known = [event.actualMessage.demon, ...event.actualMessage.minions];
    const peer = known.find(member => member.seat !== self && aiSeats.has(member.seat));
    if (peer) return { peerSeat: peer.seat, evidenceId: challenge.id,
      reason: '核对' + challenge.event.seat + '号刚公开的行动是否影响你与已知队友的计划。没有具体调整就保持沉默。' };
  }
}

export function createTableReadingWindow(now: () => number) {
  let recent: { at: number; characters: number; group: boolean }[] = [];
  return {
    record(body: string, firstAiBubble: boolean) {
      recent = recent.filter(row => now() - row.at < 20000).slice(-127);
      recent.push({ at: now(), characters: Array.from(body).length, group: firstAiBubble });
    },
    readyAt() {
      const active = recent.filter(row => now() - row.at < 20000);
      if (!active.length) return 0;
      const characters = active.reduce((total, row) => total + row.characters, 0);
      const groups = active.filter(row => row.group).length;
      return active[active.length - 1]!.at + Math.min(15000, characters * 65 + groups * 800);
    },
    clear() { recent = []; },
  };
}

const questionOrRequest = /[？?]|(?:吗|么|呢)[。！!]?\s*$|(?:请|能否|麻烦).{0,10}(?:说|解释|回答|讲|核对)|谁(?:来|能|知道)|怎么(?:说|看)/u;
const echoOnly = /^(?:(?:嗯|好|对|行|没错|同意|赞同|附议|没意见|和我想的一样|我也(?:是|觉得|同意|赞同)|大家都说过了)[，,。！!\s]*)+(?:这个(?:判断|说法|观点)[。！!\s]*)?$/u;
function normalizeContribution(text: string) { return text.normalize('NFKC').replace(/[\p{P}\p{S}\s]/gu, '').toLowerCase(); }

/** Channel-local chat changes invalidate a draft. Released game facts apply in every channel. */
export function speechRevision(input: PlayerContext, opportunity: PlayerSpeechOpportunity) {
  const peers = opportunity.kind === 'public' ? [] : opportunity.kind === 'reply' ? [opportunity.peerId] : opportunity.peerIds;
  const chat = input.chat?.filter(row => opportunity.kind === 'public' ? !row.recipientId :
    row.recipientId && (peers.includes(row.senderId) || peers.includes(row.recipientId)));
  return createHash('sha256').update(JSON.stringify([input.gameId, input.playerId, input.day, input.phase, input.stage,
    input.players, input.self, input.publicFacts, input.information, input.actions, chat])).digest('hex');
}

interface PublicTurn {
  readonly jobId: string;
  readonly opportunityId: string;
  readonly trigger: PlayerSpeechTrigger;
  readonly seat: Seat;
  readonly phase: string;
  readonly expiresAt: number;
}
const publicWindow = (game: GameDto) => game.phase === 'day' && ['chat', 'nominations', 'debate', 'vote'].includes(game.dayStage ?? '');
const acknowledgement = /^(?:[嗯哦噢哈]+|好[的吧]?|行|收到了?|明白了?|谢谢|ok)?[\p{P}\p{S}\s]*$/iu;


interface DeliveryHost {
  seats: Map<string, Seat>;
  now: () => number;
  random: () => number;
  playerFor: (id: string) => LlmPlayer;
  report: (message: string) => void;
  refresh: (seat: Seat) => Promise<void>;
  context: (seat: Seat) => void;
  invalidateStaleVote: (seat: Seat) => void;
  send: (seat: Seat, type: ClientRequest['type'], payload: Record<string, unknown>, operation?: string, canDeliver?: (game: GameDto | null) => boolean) => Promise<unknown>;
}

/** Sole owner of a game's speech opportunities, drafts, delivery receipts and queues. */
export function createRoomAiDelivery(options: RoomAiPlayersOptions, host: DeliveryHost) {
  const { seats, now, random, playerFor, report, refresh, context, invalidateStaleVote, send } = host;
  let publicTurn: PublicTurn | undefined;
  interface DeliveryGroup {
    opportunity: PlayerSpeechOpportunity;
    opportunityId: string;
    initialRevision: string;
    id: string;
    seat: Seat;
    phase: string;
    nomination: string;
    expiresAt: number;
    peerId?: string;
    trigger: PlayerSpeechTrigger;
    bodies: readonly string[];
    nextIndex: number;
    nextAt: number;
    replyDepth: number;
  }
  const groups = new Map<string, DeliveryGroup>();
  const groupByMessage = new Map<string, string>();
  let sendingBubble: { group: DeliveryGroup; body: string; operation: string; index: number; confirmed: boolean } | undefined;
  const metadata = new Map<string, { opportunity: PlayerSpeechOpportunity; opportunityId: string; playerId: string; expiresAt: number; phase: string; nomination: string; replyDepth: number }>();
  let pendingQuestion: { seat: Seat; sourceId: string; phase: string; nomination: string; expiresAt: number } | undefined;
  let typingQuietUntil = 0;
  const reading = createTableReadingWindow(now);
  const seenQuestions = new Set<string>();
  const openQuestions = new Map<string, { listeners: Seat[]; seq: number; phase: string; expires: number }>();
  const waitingHumans = new Map<string, { seq: number; seat: Seat; phase: string; deadline: number }>();
  const pairQuietUntil = new Map<string, number>();
  const pairKey = (left: string, right: string) => JSON.stringify([left, right].sort());
  const nominationKey = (game: GameDto) => JSON.stringify([game.pendingNomination, game.voting?.id, game.nominations.length]);
  const revisions = new WeakMap<PlayerContext, Map<string, string>>();
  function stateFor(seat: Seat | undefined, opportunity: PlayerSpeechOpportunity) {
    if (!options.presets || !seat?.state) return seat?.state;
    const input = seat.state.context;
    const key = opportunity.kind === 'public' ? 'public' : JSON.stringify(opportunity.kind === 'reply' ? [opportunity.peerId] : opportunity.peerIds);
    const channels = revisions.get(input) ?? new Map<string, string>();
    const revision = channels.get(key) ?? speechRevision(input, opportunity);
    channels.set(key, revision); revisions.set(input, channels);
    return { context: input, revision };
  }
  function cancelGroup(group: DeliveryGroup, discarded = true) {
    if (!groups.delete(group.id)) return;
    if (discarded) noteSpeech('expired');
    if (publicTurn?.jobId === group.id) { publicTurn = undefined; deferAmbient(); }
  }
  function completeGroup(group: DeliveryGroup) {
    cancelGroup(group, false);
    if (group.peerId && group.opportunityId.startsWith('tactical:')) {
      const peer = seats.get(group.peerId);
      if (peer && running(peer.snapshot) && optionalWindow(peer.snapshot.game) && phaseKey(peer.snapshot.game) === group.phase) {
        const id = 'tactical-reply:' + group.opportunityId;
        if (options.budget?.replyWhisper(peer.snapshot.game.dayNumber, peer.profile.id, group.seat.profile.id, id))
          schedule(peer, id, 'proactive', { id, kind: 'direct', peerIds: [group.seat.profile.id], reason: '队友私下询问刚发生的公开行动。仅在有具体补充时回复。' }, 1);
      }
    }
    if (group.peerId || group.replyDepth || pendingQuestion) return;
    const target = directedQuestion(group.bodies, group.seat);
    if (target) pendingQuestion = { seat: target, sourceId: group.id, phase: group.phase, nomination: group.nomination, expiresAt: group.expiresAt };
  }
  function directedQuestion(bodies: readonly string[], sender: Seat): Seat | undefined {
    const body = bodies.join(' ');
    if (!/[？?]|(?:吗|么|呢)[。！!]?$/u.test(body) || /[\r\n]/u.test(body)) return;
    const snapshot = sender.snapshot;
    if (!running(snapshot)) return;
    const mentions = (text: string) => snapshot.room.members.filter(member => {
      const seatPattern = new RegExp(`(^|[^0-9])${member.seat}\\s*号(?![0-9])`, 'u');
      const escaped = member.displayName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const namePattern = new RegExp(`(^|[\\s，,。！？!?：:、@])${escaped}(?=$|[\\s，,。！？!?：:、])`, 'u');
      return seatPattern.test(text) || namePattern.test(text);
    });
    const mentioned = mentions(body);
    if (mentioned.length !== 1) return;
    const questionSentences = bodies.flatMap(bubble => bubble.split(/(?<=[。！？!?；;])/u)).filter(sentence => /[？?]|(?:吗|么|呢)[。！!]?$/u.test(sentence));
    const member = mentioned[0]!;
    const escapedName = member.displayName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const address = `(?:${member.seat}\\s*号|${escapedName})`;
    const vocative = new RegExp(`^\\s*@?${address}(?=\\s*[,，:：、]|\\s*(?:你|呢|吗|么|[？?]))`, 'u');
    const explicitMention = new RegExp(`@${address}(?=$|[\\s，,。！？!?：:、])`, 'u');
    if (!questionSentences.some(sentence => vocative.test(sentence) || explicitMention.test(sentence))) return;
    const target = seats.get(mentioned[0]!.accountId);
    return target !== sender && target && running(target.snapshot) && publicWindow(target.snapshot.game) ? target : undefined;
  }
  let turnNumber = 0;
  let ambientDay: number | undefined;
  let ambientAttempts = 0;
  let nextAmbientAt = 0;
  let disposed = false;
  let scheduler: PlayerSpeechScheduler | undefined;
  let gameId: string | undefined;
  const queuedChat: ChatEvent[] = [];
  function noteSpeech(event: 'opportunities' | 'silent' | 'expired' | 'delivered' | 'delivered-group') { try { options.onSpeech?.(event); } catch { /* Metrics cannot alter play. */ } }
  function resetGame(id: string) {
    scheduler?.dispose(); gameId = id;
    groups.clear(); groupByMessage.clear(); metadata.clear(); pendingQuestion = undefined; typingQuietUntil = 0; reading.clear(); waitingHumans.clear(); pairQuietUntil.clear(); seenQuestions.clear(); openQuestions.clear();
    publicTurn = undefined; turnNumber = 0; ambientDay = undefined;
    // The scheduler retains the same opportunity when it discards a stale draft.
    const attempts = new WeakMap<PlayerSpeechOpportunity, number>();
    scheduler = createRoomSpeechQueue({ gameId: id, now, random, timing: options.timing,
      player: { async speak(input, opportunity, call) {
        const turn = publicTurn?.opportunityId === opportunity.id ? publicTurn : undefined;
        const limit = opportunity.kind === 'public' && (!turn || turn.trigger === 'opening' || turn.trigger === 'proactive') ? 1 : 2;
        const count = attempts.get(opportunity) ?? 0;
        if (count >= limit) {
          if (turn) publicTurn = undefined;
          noteSpeech('silent');
          return { gameId: input.gameId, playerId: input.playerId, requestId: opportunity.id, intent: { kind: 'silent' } };
        }
        attempts.set(opportunity, count + 1);
        const binding = options.presets?.gameId === input.gameId ? options.presets.seat(input.playerId) : undefined;
        const privateState = binding ? options.memory?.project(input.playerId) : undefined;
        const speechInput: PlayerContext = binding ? { ...input,
          strategy: { ...privateState?.strategy, preferences: binding.preferences },
          disclosedToAudience: privateState?.disclosedToAudience ?? [],
          speechStyle: speechStyleForOpportunity(binding.style, input, opportunity) } : input;
        const before = stateFor(seats.get(input.playerId), opportunity)?.revision;
        const result = await playerFor(input.playerId).speak(speechInput, opportunity, call);
        if (binding && !disposed && !call?.signal?.aborted && now() < (call?.deadlineAt ?? Infinity) &&
          stateFor(seats.get(input.playerId), opportunity)?.revision === before && result.gameId === input.gameId && result.playerId === input.playerId &&
          result.requestId === opportunity.id) {
          options.memory?.rememberResult(result);
          if (result.intent.kind === 'silent') options.onSpeechOutcome?.(input.playerId, opportunity.id, 'silent');
        }
        if (result.intent.kind === 'silent') noteSpeech('silent');
        if (result.intent.kind === 'silent' && turn === publicTurn && !call?.signal?.aborted) publicTurn = undefined;
        return result;
      } },
      getState: (id, opportunity) => stateFor(seats.get(id), opportunity), onDiscard: () => noteSpeech('expired'), onFailure: failure => {
        metadata.delete(failure.id);
        if (publicTurn?.jobId === failure.id) publicTurn = undefined;
        report(`AI 发言未完成 (${failure.reason})`);
      } });
  }
  function routeChat(event: ChatEvent): ChatEvent | undefined {
    // 开局前的大厅聊天不属于任何对局，不进入 AI 上下文。
    if (!event.gameId) return undefined;
    if (event.gameId !== gameId) return event;
    const sender = event.entry.sender.accountId, recipient = event.entry.recipient?.accountId;
    const id = playerChatId({ gameId: event.gameId, seq: event.entry.seq, senderId: sender, recipientId: recipient });
    if (sendingBubble?.group.seat.profile.id === sender && (!event.operationId || event.operationId === sendingBubble.operation) && sendingBubble.group.peerId === recipient && sendingBubble.body === event.entry.body) {
      sendingBubble.confirmed = event.operationId === sendingBubble.operation;
      if (sendingBubble.confirmed) {
        const end = sendingBubble.index + 1 === sendingBubble.group.bodies.length;
        options.onSpeechOutcome?.(sender, sendingBubble.group.opportunityId, end ? 'complete' : 'partial');
      }
      groupByMessage.set(id, sendingBubble.group.id);
      if (sendingBubble.index === 0) options.onHumanResponse?.(sendingBubble.group.opportunityId, now());
      options.memory?.applyDelivery({ gameId: event.gameId, playerId: sender, requestId: sendingBubble.group.opportunityId,
        bubble: sendingBubble.index, sourceId: id, body: event.entry.body, peerId: recipient, recipients: event.recipients });
    }
    const recipients = event.recipients.filter(id => seats.has(id));
    const readyRecipients = recipients.filter(id => { const seat = seats.get(id)!; return running(seat.snapshot) && seat.snapshot.game.id === event.gameId; });
    if (!readyRecipients.length) return event;
    const senderMember = seats.get(readyRecipients[0]!)?.snapshot?.room.members.find(member => member.accountId === sender);
    const human = !!senderMember && !senderMember.ai && !seats.has(sender);
    if (event.channel === 'public' && (human || sendingBubble?.group.seat.profile.id === sender))
      reading.record(event.entry.body, !!sendingBubble && !sendingBubble.index && !human);
    if (human && event.channel === 'public') pendingQuestion = undefined;
    if (pendingQuestion?.seat.profile.id === sender && event.channel === 'public') pendingQuestion = undefined;
    for (const group of groups.values()) if (group.seat.profile.id !== sender && (event.channel === 'public' ? !group.peerId : group.peerId === sender && group.seat.profile.id === recipient)) cancelGroup(group);
    if (human) scheduler?.noteHumanMessage({ senderId: sender, ...(recipient ? { recipientId: recipient } : {}) });
    for (const recipientId of readyRecipients) {
      const seat = seats.get(recipientId);
      if (!seat || !running(seat.snapshot) || seat.snapshot.game.id !== event.gameId) continue;
      if (event.channel === 'direct' && sender !== recipientId && recipient !== recipientId) continue;
      const game = seat.snapshot.game;
      const message = { gameId: event.gameId, seq: event.entry.seq, day: event.position?.day ?? game.dayNumber, phase: event.position?.phase ?? game.phase, senderId: sender,
        ...(recipient ? { recipientId: recipient } : {}), body: event.entry.body };
      seat.chat.set(id, { ...message, publicJournalHead: event.position?.publicJournalHead });
      // Bot messages are remembered, but never recursively trigger another bot's reply.
      if (human) seat.incoming.push(event);
      context(seat);
      invalidateStaleVote(seat);
    }
    const waiting = recipients.filter(id => !readyRecipients.includes(id));
    return waiting.length ? { ...event, recipients: waiting } : undefined;
  }
  const unsubscribeChat = options.application.subscribeChatEvents(event => {
    if (disposed || event.roomId !== options.roomId || !event.recipients.some(id => seats.has(id))) return;
    const pending = routeChat(event);
    if (pending) queuedChat.push(pending);
  });

  function delayBetween([min, max]: readonly [number, number]) {
    return min + Math.floor(random() * (max - min + 1));
  }
  function deferAmbient() { nextAmbientAt = now() + delayBetween(options.presets?.timing.ambientGapMs ?? [25000, 45000]); }
  function schedule(seat: Seat, id: string, trigger: PlayerSpeechTrigger, opportunity: PlayerSpeechOpportunity, replyDepth = 0) {
    if (!scheduler || !seat.state || seat.spoken.has(id) || !running(seat.snapshot)) return;
    const game = seat.snapshot.game;
    if (opportunity.kind === 'public' && !publicWindow(game)) return;
    const expiresAt = game.phaseDeadline ?? (game.voting ? game.voting.deadline + game.voting.order.length * (seat.snapshot.setup.times?.vote ?? 5) * 1000 : now() + 20_000);
    if (expiresAt <= now()) return;
    const jobId = scheduler.schedule({ playerId: seat.profile.id, opportunity, trigger, expiresAt });
    metadata.set(jobId, { opportunity, opportunityId: id, playerId: seat.profile.id, expiresAt, phase: phaseKey(game), nomination: nominationKey(game), replyDepth });
    noteSpeech('opportunities');
    seat.spoken.add(id);
    if (opportunity.kind === 'public') {
      if (publicTurn) { scheduler.cancel(publicTurn.jobId); metadata.delete(publicTurn.jobId); const old = groups.get(publicTurn.jobId); if (old) cancelGroup(old); }
      publicTurn = { jobId, opportunityId: id, seat, trigger, phase: phaseKey(game), expiresAt };
      seat.lastPublicTurn = ++turnNumber;
      deferAmbient();
    }
  }
  function chooseSpeaker(candidates: readonly Seat[]) {
    const earliest = Math.min(...candidates.map(seat => seat.lastPublicTurn));
    const pool = candidates.filter(seat => seat.lastPublicTurn === earliest);
    return pool[Math.floor(random() * pool.length)];
  }
  function speech() {
    const available: Seat[] = [];
    const publicMessages = new Map<number, { event: ChatEvent; listeners: Seat[]; mentioned: Seat[] }>();
    let defense: { seat: Seat; id: string } | undefined;
    for (const seat of seats.values()) {
      if (!running(seat.snapshot) || !seat.state) continue;
      const game = seat.snapshot.game;
      if (game.dayStage === 'chat' && optionalWindow(game)) available.push(seat);
      const nomination = game.pendingNomination ?? game.voting;
      if (nomination?.nominee === game.self.seat && ['debate', 'vote'].includes(game.dayStage ?? '')) {
        const id = `defense:${game.dayNumber}:${nomination.nominator}:${nomination.nominee}`;
        if (!seat.spoken.has(id)) defense = { seat, id };
      }
      for (const event of seat.incoming.splice(0)) {
        if (event.channel === 'direct') {
          const id = `direct:${game.dayNumber}:${seat.profile.id}:${event.entry.sender.accountId}:${event.entry.seq}`;
          if (event.entry.recipient?.accountId === seat.profile.id) {
            if (questionOrRequest.test(event.entry.body)) options.onHumanQuestion?.(id, now());
            schedule(seat, id, 'reply', { id, kind: 'reply', peerId: event.entry.sender.accountId, reason: '回复刚收到的私聊。' });
          }
        } else if (publicWindow(game)) {
          const message = publicMessages.get(event.entry.seq) ?? { event, listeners: [], mentioned: [] };
          message.listeners.push(seat);
          if (event.entry.body.includes(seat.profile.displayName) || new RegExp(`(^|[^0-9])${game.self.seat}\\s*号`).test(event.entry.body)) message.mentioned.push(seat);
          publicMessages.set(event.entry.seq, message);
        }
      }
    }
    const day = available[0]?.snapshot?.game?.dayNumber;
    if (day !== undefined && day !== ambientDay) { ambientDay = day; ambientAttempts = 0; nextAmbientAt = now(); seenQuestions.clear(); }
    if (publicTurn) {
      const turn = publicTurn, snapshot = turn.seat.snapshot;
      if (!turn.seat.state || !running(snapshot) || phaseKey(snapshot.game) !== turn.phase || now() >= turn.expiresAt) {
        scheduler?.cancel(turn.jobId); metadata.delete(turn.jobId); publicTurn = undefined;
      }
    }
    if (options.presets) {
      for (const { event, mentioned, listeners } of publicMessages.values()) {
        if (!questionOrRequest.test(event.entry.body) || echoOnly.test(event.entry.body.trim())) continue;
        const source = JSON.stringify([event.entry.sender.accountId, normalizeContribution(event.entry.body)]);
        if (seenQuestions.has(source)) continue;
        seenQuestions.add(source);
        if (seenQuestions.size > 128) seenQuestions.delete(seenQuestions.values().next().value!);
        if (!mentioned.length) {
          const game = listeners[0]?.snapshot?.game;
          if (game) {
            options.onHumanQuestion?.('open-question:' + event.entry.seq, now());
            openQuestions.set(event.entry.sender.accountId, { listeners, seq: event.entry.seq, phase: phaseKey(game), expires: game.phaseDeadline ?? now() + 20000 });
          }
        }
        for (const seat of mentioned) {
          const game = seat.snapshot!.game!;
          options.onHumanQuestion?.('public:' + event.entry.seq + ':' + seat.profile.id, now());
          waitingHumans.set(JSON.stringify([event.entry.sender.accountId, seat.profile.id]), {
            seq: event.entry.seq, seat, phase: phaseKey(game), deadline: game.phaseDeadline ?? now() + 20000,
          });
        }
      }
    }
    if (defense) {
      const { seat, id } = defense;
      schedule(seat, id, 'defense', { id, kind: 'public', reason: '你被提名了，请回应这次提名。' });
      return;
    }
    if (publicTurn?.trigger === 'defense') return;
    for (const [key, row] of waitingHumans) {
      if (!running(row.seat.snapshot) || phaseKey(row.seat.snapshot.game) !== row.phase || now() >= row.deadline) {
        waitingHumans.delete(key); continue;
      }
      if (publicTurn?.trigger === 'mentioned') return;
      waitingHumans.delete(key);
      const id = 'public:' + row.seq + ':' + row.seat.profile.id;
      schedule(row.seat, id, 'mentioned', { id, kind: 'public', sourceSeq: row.seq, reason: '回应 sourceSeq 指向的点名提问。' });
      return;
    }
    const messages = [...publicMessages.values()].sort((a, b) => b.event.entry.seq - a.event.entry.seq);
    for (const [sender, {listeners, seq, phase, expires}] of openQuestions) {
      const eligible = listeners.filter(seat => running(seat.snapshot) && phaseKey(seat.snapshot.game) === phase);
      if (!eligible.length || now() >= expires) { openQuestions.delete(sender); continue; }
      if (publicTurn || now() < reading.readyAt() || now() < typingQuietUntil) return;
      openQuestions.delete(sender);
      const id = 'open-question:' + seq;
      schedule(chooseSpeaker(eligible)!, id, 'mentioned', { id, kind: 'public', sourceSeq: seq, reason: '回应 sourceSeq 指向的公开问题，有独立依据时再答。' });
      return;
    }
    const latest = !options.presets && messages.find(message => message.mentioned.length || !acknowledgement.test(message.event.entry.body.trim()));
    if (latest) {
      const addressed = messages.find(message => message.mentioned.length)?.mentioned;
      const previous = publicTurn?.trigger === 'mentioned' && latest.listeners.includes(publicTurn.seat) ? publicTurn.seat : undefined;
      const seat = addressed ? chooseSpeaker(addressed) : previous ?? chooseSpeaker(latest.listeners);
      if (seat) {
        const id = `public:${latest.event.entry.seq}`;
        schedule(seat, id, 'mentioned', { id, kind: 'public', reason: addressed ? '桌上有人点到你，请接着对方的话说。' : '桌上有人刚开口；有话可接就回应，没有可以听着。' });
      }
      return;
    }
    if (pendingQuestion && !publicTurn) {
      const pending = pendingQuestion; pendingQuestion = undefined;
      const snapshot = pending.seat.snapshot;
      if (!running(snapshot) || phaseKey(snapshot.game) !== pending.phase || nominationKey(snapshot.game) !== pending.nomination || now() >= pending.expiresAt) return;
      const id = `answer:${pending.sourceId}`;
      schedule(pending.seat, id, 'mentioned', { id, kind: 'public', reason: '回应刚才公开向你提出的具体问题。' }, 1);
      return;
    }
    if (day !== undefined && available.length >= 2 && options.budget && !publicTurn) {
      const peers = new Map(available.map(seat => [seat.snapshot!.game!.self!.seat, seat]));
      const aiSeats = new Set(peers.keys());
      for (const seat of available) {
        const purpose = tacticalWhisper(seat.entries, seat.snapshot!.game!.self!.seat, day, aiSeats);
        const peer = purpose && peers.get(purpose.peerSeat);
        if (!purpose || !peer) continue;
        const id = 'tactical:' + day + ':' + purpose.evidenceId;
        if (!options.budget.openWhisper(day, seat.profile.id, peer.profile.id, id)) break;
        schedule(seat, id, 'proactive', { id, kind: 'direct', peerIds: [peer.profile.id], reason: purpose.reason });
        break;
      }
    }
    const humanPresent = options.presets && available[0]?.snapshot?.room.members.some(member => !member.ai);
    if (now() < typingQuietUntil || publicTurn || !available.length || now() < nextAmbientAt || ambientAttempts >= 5 ||
        (humanPresent && now() < reading.readyAt())) return;
    const seat = chooseSpeaker(available)!;
    const trigger = ambientAttempts === 0 ? 'opening' : 'proactive';
    const id = `${trigger}:${day}:${++ambientAttempts}`;
    schedule(seat, id, trigger, { id, kind: 'public', reason: trigger === 'opening' ? '白天开始，有想聊的线索就开口，也可以先听。' : '有新线索或具体问题可以补一句，没什么要补充就保持沉默。' });
  }
  function drain() {
    for (const event of queuedChat.splice(0)) {
      if (event.gameId !== gameId) continue;
      const pending = routeChat(event);
      if (pending) queuedChat.push(pending);
    }
  }
  async function tick() {
    for (const [id, meta] of metadata) if (now() >= meta.expiresAt) metadata.delete(id);
    speech();
    const deliveries = [...groups.values()];
    for (const ready of scheduler?.tick() ?? []) {
      const seat = seats.get(ready.result.playerId), meta = metadata.get(ready.id);
      metadata.delete(ready.id);
      if (!seat?.state || !meta) continue;
      try {
        await refresh(seat);
        if (disposed || !running(seat.snapshot) || !seat.state || stateFor(seat, meta.opportunity)?.revision !== ready.revision || phaseKey(seat.snapshot.game) !== meta.phase) {
          if (publicTurn?.jobId === ready.id) publicTurn = undefined;
          noteSpeech('expired'); continue;
        }
        const intent = ready.result.intent;
        if (options.presets && intent.kind === 'public' && ['opening','proactive'].includes(ready.trigger)) {
          const bodies = [intent.body, ...intent.followUps ?? []];
          const recent = [...seat.chat.values()].filter(row => !row.recipientId && row.day === seat.snapshot!.game!.dayNumber).slice(-6);
          const duplicate = bodies.every(body => echoOnly.test(body.trim()) || recent.some(row =>
            normalizeContribution(row.body) === normalizeContribution(body) &&
            (row.senderId === seat.profile.id || !/(?:亲眼|亲耳|我(?:昨|首|得知|收到|看到|查到|亲自))/u.test(body))));
          if (duplicate) {
            if (publicTurn?.jobId === ready.id) publicTurn = undefined;
            noteSpeech('silent'); continue;
          }
        }
        const group: DeliveryGroup = { initialRevision: ready.revision, id: ready.id, seat, ...meta, trigger: ready.trigger, bodies: [intent.body, ...(intent.followUps ?? [])], nextIndex: 0, nextAt: now(), ...(intent.kind === 'direct' ? { peerId: intent.peerId } : {}) };
        groups.set(group.id, group); deliveries.push(group);
      } catch { if (publicTurn?.jobId === ready.id) publicTurn = undefined; report('AI 玩家发言未被当前对局接受'); }
    }
    for (const group of deliveries) {
      if (groups.get(group.id) !== group) continue;
      const seat = group.seat;
      if (!running(seat.snapshot) || phaseKey(seat.snapshot.game) !== group.phase || nominationKey(seat.snapshot.game) !== group.nomination || now() >= Math.min(group.expiresAt, seat.snapshot.game.phaseDeadline ?? group.expiresAt)) { cancelGroup(group); continue; }
      if (group.peerId && now() < (pairQuietUntil.get(pairKey(seat.profile.id, group.peerId)) ?? 0)) continue;
      if (now() < group.nextAt || (!group.peerId && group.trigger !== 'defense' && now() < typingQuietUntil)) continue;
      try {
        await refresh(seat);
        if (disposed || groups.get(group.id) !== group || !running(seat.snapshot) || phaseKey(seat.snapshot.game) !== group.phase || nominationKey(seat.snapshot.game) !== group.nomination || now() >= Math.min(group.expiresAt, seat.snapshot.game.phaseDeadline ?? group.expiresAt)) { cancelGroup(group); continue; }
        if (!group.nextIndex && stateFor(seat, group.opportunity)?.revision !== group.initialRevision) { cancelGroup(group); continue; }
        if (group.peerId && now() < (pairQuietUntil.get(pairKey(seat.profile.id, group.peerId)) ?? 0)) continue;
        if (!group.peerId && group.trigger !== 'defense' && now() < typingQuietUntil) continue;
        const expectedHead = seat.snapshot.game.journalHead;
        let pausedAtWrite = false;
        const canDeliver = (game: GameDto | null) => {
          if (!game || disposed || groups.get(group.id) !== group || phaseKey(game) !== group.phase ||
              nominationKey(game) !== group.nomination || now() >= Math.min(group.expiresAt, game.phaseDeadline ?? Infinity) ||
              !game.self || game.self.seat !== seat.snapshot?.game?.self?.seat || game.journalHead !== expectedHead) return false;
          pausedAtWrite = group.peerId ? now() < (pairQuietUntil.get(pairKey(seat.profile.id, group.peerId)) ?? 0)
            : group.trigger !== 'defense' && now() < typingQuietUntil;
          return !pausedAtWrite;
        };
        const index = group.nextIndex++;
        const body = group.bodies[index]!;
        const operation = createHash('sha256').update(JSON.stringify([gameId, seat.profile.id, group.opportunityId, index])).digest('hex');
        sendingBubble = { group, body, operation, index, confirmed: false };
        try {
          await send(seat, 'chat.send', group.peerId ? { channel: 'direct', peerAccountId: group.peerId, body } : { channel: 'public', body }, operation, canDeliver);
        } catch (error) {
          if (pausedAtWrite && !sendingBubble.confirmed && groups.get(group.id) === group) {
            group.nextIndex = index; continue;
          }
          if (!sendingBubble.confirmed) throw error;
        }
        if (disposed) continue;
        noteSpeech('delivered'); if (!index) noteSpeech('delivered-group');
        group.nextAt = now() + delayBetween(options.presets?.timing.bubbleGapMs ?? [2000, 4000]);
        if (groups.get(group.id) === group && group.nextIndex >= group.bodies.length) completeGroup(group);
      } catch { cancelGroup(group); report('AI 玩家发言未被当前对局接受'); }
      finally { sendingBubble = undefined; }
    }
  }
  return {
    resetGame, drain, tick,
    messageGroups: groupByMessage as ReadonlyMap<string, string>,
    isGroupPending: (id: string) => groups.has(id),
    noteHumanTyping(sender?: string, peer?: string) {
      if (disposed) return;
      if (sender && peer) pairQuietUntil.set(pairKey(sender, peer), now() + 5000);
      else typingQuietUntil = now() + 5000;
      scheduler?.noteHumanTyping(sender && peer ? { senderId: sender, recipientId: peer } : undefined);
    },
    dispose() {
      disposed = true; unsubscribeChat(); scheduler?.dispose();
      queuedChat.length = 0; groups.clear(); groupByMessage.clear(); metadata.clear(); pendingQuestion = undefined;
      pairQuietUntil.clear(); waitingHumans.clear(); openQuestions.clear(); reading.clear();
    },
  };
}
