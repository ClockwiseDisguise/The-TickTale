import type { ChatEvent } from '@ticktale/communication';
import type { PlayerSpeechTask } from '@ticktale/llm/player';
import type { GameDto } from '@ticktale/protocol';
import type { PlayerTiming } from './player-timing.js';
import type { RoomAiBudget } from './room-ai-budget.js';
import {
  courtTrigger, nominationKey, phaseKey, publicWindow,
  type ActiveSeat, type OpeningAttempt, type RoomAiChannels, type RoomSpeechSeat, type SpeechQueue, type SpeechWindow,
} from './room-ai-channels.js';
import { createSpeechWakeRouter, planSpeechWake, type SpeechWake, type SpeechWakeEvent } from './speech-wake-router.js';
import { randomIndex, sampleSpeechTime } from './speech-timing.js';
import type { SpeechCompletion } from './speech-types.js';

type WakeBatch = { event: SpeechWakeEvent; plan?: { wakes: SpeechWake[]; parallel: boolean } };
type GroupObservation = Pick<SpeechWakeEvent, 'seq' | 'senderId' | 'text' | 'listeners' | 'at'>;
interface PublicGroup {
  playerId: string;
  phase: string;
  day: number;
  counted: boolean;
  trigger: PlayerSpeechTask['trigger'];
  opening?: OpeningAttempt;
  observed?: GroupObservation;
  accepted?: Extract<SpeechCompletion, { kind: 'speech-ready' }>;
}

interface PublicOpportunity extends SpeechWindow {
  requiredPublic?: boolean;
  counted?: boolean;
  prompt?: string;
}

type CourtSlotState = 'idle' | 'prefetching' | 'inflight' | 'published' | 'skipped_human' | 'expired';
interface CourtSlot {
  state: CourtSlotState;
  attempts: number;
  requestId?: string;
}
interface Court {
  key: string;
  sequence: number;
  voteId?: string;
  startedAt: number;
  prosecutionDeadline: number;
  prosecute: CourtSlot;
  defense: CourtSlot;
}
const finishedSlot = (slot: CourtSlot) => ['published', 'skipped_human', 'expired'].includes(slot.state);
const maxCourtAttempts = 3;

const optionalPublicWindow = (game: GameDto) => game.phase === 'day' &&
  (game.dayStage === 'chat' || (game.dayStage === 'nominations' && !game.executionResolved && !game.executedToday)) && !game.busy &&
  !game.pendingNomination && !game.voting && !game.pendingDeclaration && !game.pendingDeclarationReview;
const chatDiscussionWindow = (game: GameDto) => game.dayStage === 'chat' && optionalPublicWindow(game);

export function createRoomAiSpeechScheduler(options: {
  seats: ReadonlyMap<string, RoomSpeechSeat>;
  budget: RoomAiBudget;
  now: () => number;
  random: () => number;
  timing: PlayerTiming;
  isNominationActive?: () => boolean;
}, channels: Pick<RoomAiChannels, 'active' | 'schedule'>, queue: Pick<SpeechQueue, 'cancel' | 'waitingForReceipt' | 'noteHumanMessage' | 'hasDraft'>) {
  const { seats, budget, now, random, timing } = options;
  const { active, schedule } = channels;
  const router = createSpeechWakeRouter({ now });
  const batches: WakeBatch[] = [];
  const publicTurns = new Map<string, PublicGroup>();
  const releasedGroups = new Map<string, PublicGroup>();
  const lateGroups = new Map<string, PublicGroup>();
  let newestHumanSeq = 0;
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
  let court: Court | undefined;
  const humanSpeechPhase = new Map<number, string>();
  let roundsToday = 0;
  let nominationCooldownUntil = 0;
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

  function release(requestId: string, playerId: string, day: number | undefined) {
    const group = publicTurns.get(requestId);
    if (group) {
      publicTurns.delete(requestId);
      releasedGroups.set(requestId, group);
    }
    if (group && group.day === openingDay) finishOpeningSeat(playerId);
    // A newer day's turn can wait for this seat's write until its own deadline.
    for (const [id, pending] of publicTurns) {
      if (pending.playerId === playerId && pending.day === day) queue.cancel(id);
    }
  }

  function complete(event: SpeechCompletion, disposed: boolean) {
    const released = releasedGroups.get(event.requestId);
    const group = released ?? publicTurns.get(event.requestId);
    releasedGroups.delete(event.requestId);
    publicTurns.delete(event.requestId);
    const slot = group && courtTrigger(group.trigger) ? court?.[group.trigger] : undefined;
    if (slot?.requestId === event.requestId) {
      slot.requestId = undefined;
      if (event.kind === 'speech-ready') slot.state = 'published';
      else if (slot.attempts >= maxCourtAttempts || event.kind === 'expired' ||
        (slot === court?.prosecute && event.kind === 'silent')) slot.state = 'expired';
      else slot.state = 'idle';
    }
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
  }

  function offerPublic(entry: ActiveSeat, opportunityId: string, trigger: PlayerSpeechTask['trigger'], window: PublicOpportunity) {
    const { seat, snapshot: { game } } = entry;
    const { requiredPublic, counted = false, opening, debouncedHumanWake, eligible } = window;
    const playerId = seat.actor.id;
    return schedule(entry, opportunityId, { kind: 'speech', channel: 'public', trigger,
      ...(window.prompt && { prompt: window.prompt }) }, { channel: 'public' }, 'public-chat', {
      opening, debouncedHumanWake, eligible, deadlineAt: window.deadlineAt, readyToPublish: window.readyToPublish,
      onQueued(id) {
        if (requiredPublic) budget.registerRequiredPublic(playerId, game.dayNumber, id);
        publicTurns.set(id, { playerId, phase: phaseKey(game), day: game.dayNumber, counted, trigger, opening });
        lastAttempt.set(playerId, ++publicAttempt);
        attemptedToday.add(playerId);
        attemptCountToday.set(playerId, (attemptCountToday.get(playerId) ?? 0) + 1);
      },
    });
  }

  function observeReceipt(event: ChatEvent) {
    const { receipt, entry: { seq, sender } } = event;
    if (!receipt) return false;
    const baseId = receipt.operationId.split('.')[0]!;
    const group = publicTurns.get(baseId) ?? lateGroups.get(baseId);
    if (!group) return false;
    if (receipt.channel === 'public' && receipt.gameId === event.gameId && receipt.playerId === sender.accountId &&
      receipt.seq === seq && (!event.position || (event.position.day === group.day && event.position.phase === 'day')) &&
      (!group.observed || seq > group.observed.seq)) {
      // The subscription fires once, even if no seat currently has a readable snapshot.
      group.observed = { seq, senderId: sender.accountId, text: event.entry.body, listeners: [...event.recipients], at: now() };
      routeGroup(group);
    }
    return true;
  }

  function observeWake(wake: SpeechWakeEvent) {
    const { seq, senderId } = wake;
    if (wake.ai) {
      router.observe(wake);
    } else if (seq > newestHumanSeq && router.observe(wake)) {
      if (wake.senderSeat !== undefined) humanSpeechPhase.set(wake.senderSeat, wake.phase);
      newestHumanSeq = seq;
      if (seq > lastCompletedPublicSeq) {
        chainDepth = 0;
        breatheUntil = 0;
      }
      queue.noteHumanMessage(senderId);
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
    const view = entries.find(row => publicWindow(row.snapshot.game) &&
      ['debate', 'vote'].includes(row.snapshot.game.dayStage ?? ''))?.snapshot;
    const game = view?.game;
    const nomination = game?.pendingNomination ?? game?.voting;
    if (!view || !game || !nomination) {
      if (entries.length) court = undefined;
      return false;
    }
    const at = now();
    const key = nominationKey(game)!;
    const voteId = game.voting?.id;
    const debateDeadline = game.phaseDeadline ?? at + (view.setup.times?.debate ?? 30) * 1000;
    const isAI = (seat: number) => view.room.members.some(member => member.seat === seat && member.ai);
    if (!court || court.key !== key || (voteId && court.voteId && court.voteId !== voteId)) {
      court = {
        key, sequence: ++courtSequence, startedAt: at,
        prosecutionDeadline: Math.min(at + timing.prosecuteMaxMs, debateDeadline - timing.defenseReserveMs),
        prosecute: { state: isAI(nomination.nominator) ? 'idle' : 'skipped_human', attempts: 0 },
        defense: { state: isAI(nomination.nominee) ? 'idle' : 'skipped_human', attempts: 0 },
      };
      for (const id of publicTurns.keys()) queue.cancel(id);
    }
    court.voteId = voteId;
    const round = court;
    const { prosecute, defense } = round;
    const phase = phaseKey(game);
    const participant = (speaker: number) => entries.find(row =>
      phaseKey(row.snapshot.game) === phase && row.snapshot.game.self.seat === speaker);
    const prosecutor = participant(nomination.nominator);
    const defender = participant(nomination.nominee);

    const offer = (trigger: 'prosecute' | 'defense', entry: ActiveSeat | undefined, deadlineAt?: number) => {
      const slot = round[trigger];
      if (slot.state !== 'idle') return;
      if (slot.attempts >= maxCourtAttempts || (deadlineAt !== undefined && deadlineAt - at < timing.courtSpeechMinRemainingMs)) {
        slot.state = 'expired';
        return;
      }
      if (!entry || queue.waitingForReceipt(entry.seat.actor.id)) return;
      const speculative = trigger === 'defense' && !finishedSlot(prosecute);
      const opportunity = JSON.stringify([trigger, key, round.sequence, ++slot.attempts]);
      const id = offerPublic(entry, opportunity, trigger, {
        requiredPublic: true, deadlineAt,
        readyToPublish: () => court === round && slot.state === 'inflight',
        prompt: trigger === 'prosecute' ? '用一条不超过60字的短句说明提名理由。'
          : '用一条短句为自己辩护。若已有指控，回应刚才的具体疑点。',
      });
      if (!id) return;
      slot.requestId = id;
      slot.state = speculative ? 'prefetching' : 'inflight';
    };

    if (prosecute.state === 'skipped_human') {
      const waitUntil = Math.min(round.startedAt + 8_000, debateDeadline - timing.defenseReserveMs);
      if (game.dayStage === 'debate' && at < waitUntil && humanSpeechPhase.get(nomination.nominator) !== phase &&
        !defender?.seat.facts().currentCourtSpeeches?.some(line => line.from === nomination.nominator)) return true;
    } else if (!finishedSlot(prosecute)) {
      if (game.dayStage !== 'debate' || at >= round.prosecutionDeadline) prosecute.state = 'expired';
      else offer('prosecute', prosecutor, round.prosecutionDeadline);
    }
    if (!finishedSlot(prosecute) && at < round.startedAt + timing.defenseSpeculativeDelayMs && prosecute.attempts < 2) return true;

    // A completed speculative draft can wait for the prosecutor's receipt without owning the channel.
    // If the accusation beats the draft, refresh once with the new evidence when time allows.
    if (defense.state === 'prefetching' && finishedSlot(prosecute)) {
      if (prosecute.state === 'published' && defense.requestId && !queue.hasDraft(defense.requestId) &&
        defense.attempts < maxCourtAttempts && debateDeadline - at >= 9_000) {
        const stale = defense.requestId;
        defense.requestId = undefined;
        defense.state = 'idle';
        queue.cancel(stale);
      } else defense.state = 'inflight';
    }
    offer('defense', defender, game.dayStage === 'debate' ? debateDeadline : undefined);
    return !finishedSlot(prosecute) || !finishedSlot(defense);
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

  function scheduleWakes(entries: readonly ActiveSeat[], humanOnly = false, addressedOnly = false) {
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
        if (addressedOnly && wake.reason !== 'seat' && wake.reason !== 'role') continue;
        if (event.ai && (recentPublicTurns.at(-1)?.playerId === wake.playerId ||
          (wake.reason !== 'cold' && recentPublicTurns.filter(turn => turn.playerId === wake.playerId).length >= 2))) continue;
        const entry = entries.find(row => row.seat.actor.id === wake.playerId && phaseKey(row.snapshot.game) === event.phase);
        if (!entry) continue;
        const id = offerPublic(entry, JSON.stringify(['public', event.seq]), 'proactive', {
          requiredPublic: !event.ai, counted: event.ai, eligible: event.ai ? optionalPublicWindow : undefined, debouncedHumanWake: !event.ai,
        });
        if (id && !event.ai) {
          for (const [requestId, group] of publicTurns) {
            if (!group.opening || group.playerId !== wake.playerId) continue;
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
      const opening = { readyToPublish: () => openingDay === entry.snapshot.game.dayNumber && openingQueue?.[0] === playerId && !openingPaused() };
      if (!offerPublic(entry, JSON.stringify(['opening', ++openingAttempt]), 'opening', { opening, eligible: chatDiscussionWindow })) {
        finishOpeningSeat(playerId);
      } else {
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
    offerPublic(entry, id, trigger, { eligible: optionalPublicWindow, counted: true });
  }

  function tick() {
    const entries = [...seats.values()].flatMap(seat => active(seat) ?? []);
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
      roundsToday = 0;
      nominationCooldownUntil = 0;
      nextAmbientAt = now();
      breatheUntil = 0;
    }
    const currentEntries = entries.filter(row => row.snapshot.game.dayNumber === day);
    const snapshot = currentEntries[0]?.snapshot;
    const settled = Math.max(0, ...currentEntries.map(row => row.snapshot.game.nominations?.length ?? 0));
    if (settled > roundsToday) {
      roundsToday = settled;
      nominationCooldownUntil = now() + 4_000;
    }
    if (snapshot) updateOpening(snapshot);
    for (const [id, group] of lateGroups) {
      if (currentEntries.length && !currentEntries.some(row => phaseKey(row.snapshot.game) === group.phase)) lateGroups.delete(id);
      else routeGroup(group);
    }
    if (scheduleCourt(currentEntries)) return;
    collectWakes();
    if (snapshot?.game.dayStage === 'nominations' && (options.isNominationActive?.() || now() < nominationCooldownUntil)) {
      if (!publicTurns.size) scheduleWakes(currentEntries, true, true);
      return;
    }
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
    tick,
    release,
    complete,
    observeReceipt,
    observeWake,
    notePublicTurn,
    clear() {
      publicTurns.clear();
      lateGroups.clear();
      releasedGroups.clear();
      batches.length = 0;
      router.clear();
    },
  };
}
