import { randomUUID } from 'node:crypto';
import { journalPhase, renderJournalEntry } from '@ticktale/characters/journal-text';
import type { Application, ApplicationActor, ChatEvent } from '@ticktale/communication';
import type { JournalEntry } from '@ticktale/core';
import { type LlmPlayer, type PlayerChatMessage, type PlayerContext, type PlayerDecisionIntent, type PlayerObservation, type PlayerQuestion, type PlayerResult, type PlayerSpeechState, type PlayerSpeechTiming } from '@ticktale/llm';
import { PROTOCOL_VERSION, clientRequestSchema, journalPageSchema, type ClientRequest, type GameDto, type SnapshotDto } from '@ticktale/protocol';
import { RoomError } from '@ticktale/room';
import type { RoomSpeechOutcome } from '../../application/services/room-game-usage.js';
import { running, optionalWindow, phaseKey, committedAction, knownSeatResources, playerScriptRoles, publicDaySummary } from './room-ai-player-reference.js';
import { createRoomAiDelivery, type RoomAiBudget } from './room-ai-delivery.js';
import type { FrozenPlayerPresets } from './player-presets.js';
import type { RoomAiMemory } from './room-ai-memory.js';
import { voteEvidence, type VoteEvidence } from './room-ai-vote-evidence.js';
import { buildSeatViewpoint } from '@ticktale/llm';

export interface RoomAiPlayersOptions {
  readonly application: Pick<Application, 'request' | 'snapshot' | 'subscribeChatEvents'>;
  readonly budget?: RoomAiBudget;
  readonly presets?: FrozenPlayerPresets;
  readonly memory?: RoomAiMemory;
  readonly onSpeechOutcome?: (actor: string, opportunity: string, outcome: RoomSpeechOutcome) => void;
  readonly onHumanQuestion?: (id: string, at: number) => void;
  readonly onHumanResponse?: (id: string, at: number) => void;
  readonly onSeatDay?: (memberId: string, day: number) => void;
  readonly roomId: string;
  /** AI accounts only. The application still authorizes every individual command. */
  readonly players: readonly ApplicationActor[];
  readonly player: LlmPlayer | ((memberId: string) => LlmPlayer);
  readonly now?: () => number;
  readonly random?: () => number;
  readonly timing?: PlayerSpeechTiming;
  readonly onFailure?: (message: string) => void;
  readonly onSpeech?: (event: 'opportunities' | 'silent' | 'expired' | 'delivered' | 'delivered-group') => void;
}
interface PlanBase {
  readonly key: string;
  readonly phase: string;
  readonly deadlineAt: number;
}
type Plan = VotePlan | (PlanBase & { readonly kind: 'choice' | 'nomination' | 'ability'; readonly question: PlayerQuestion });
interface VotePlan extends PlanBase {
  readonly kind: 'vote';
  readonly question: Extract<PlayerQuestion, { kind: 'vote' }>;
  readonly voteId: string;
  readonly orderIndex: number;
}
interface VoteAttempt {
  readonly plan: VotePlan;
  readonly evidenceIds: ReadonlySet<string>;
  readonly evidence: readonly VoteEvidence[];
  readonly review: boolean;
  readonly focusEvidenceIds: readonly string[];
}
interface VoteState {
  readonly id: string;
  accepted?: Extract<PlayerDecisionIntent, { kind: 'vote' }>;
  lastAttempt?: VoteAttempt;
  awaitingPauseCheck?: VoteAttempt;
  interruptedAttempt?: VoteAttempt;
  firstNewWitness?: string;
  usedReview: boolean;
}
interface Job {
  readonly plan: Plan;
  readonly controller: AbortController;
  readonly vote?: VoteAttempt;
  result?: PlayerDecisionIntent;
  expiredFallback?: boolean;
}
export interface Seat {
  readonly profile: ApplicationActor;
  snapshot?: SnapshotDto;
  state?: PlayerSpeechState;
  fingerprint?: string;
  revision: number;
  epoch?: string;
  offset: number;
  entries: JournalEntry[];
  readonly chat: Map<string, PlayerChatMessage & { readonly publicJournalHead?: number }>;
  readonly grimoire: Map<string, PlayerObservation>;
  readonly ballots: Map<string, PlayerObservation>;
  readonly completed: Set<string>;
  readonly spoken: Set<string>;
  readonly incoming: ChatEvent[];
  lastPublicTurn: number;
  job?: Job;
  vote?: VoteState;
}
const voteWritesPaused = (game: GameDto | null | undefined) => !!(game?.voting?.writePaused || game?.pendingDeclaration || game?.pendingDeclarationReview);
/** A host-owned controller that learns and acts exclusively through each seat's player API. */
export function createRoomAiPlayers(options: RoomAiPlayersOptions): { tick(): Promise<void>; noteHumanTyping(sender?: string, peer?: string): void; dispose(): void } {
  const now = options.now ?? Date.now;
  const random = options.random ?? Math.random;
  const playerFor = (id: string) => typeof options.player === 'function' ? options.player(id) : options.player;
  const seats = new Map<string, Seat>(options.players.map(profile => [profile.id, { profile, revision: 0, offset: 0, entries: [], chat: new Map(), grimoire: new Map(), ballots: new Map(), completed: new Set(), spoken: new Set(), incoming: [], lastPublicTurn: 0 }]));
  const delivery = createRoomAiDelivery(options, { seats, now, random, playerFor, report, refresh, context, invalidateStaleVote, send });
  let disposed = false;
  let ticking: Promise<void> | undefined;
  let gameId: string | undefined;
  function report(message: string) { try { options.onFailure?.(message); } catch { /* Observers cannot stop a room. */ } }
  async function send(seat: Seat, type: ClientRequest['type'], payload: Record<string, unknown>, operation?: string, canDeliverChat?: (game: SnapshotDto['game']) => boolean) {
    if (disposed) return;
    return options.application.request(seat.profile, clientRequestSchema.parse({ version: PROTOCOL_VERSION, kind: 'request', requestId: operation ?? randomUUID(), type, payload: { roomId: options.roomId, ...payload } }), operation ? { chatOperationId: operation, canDeliverChat } : undefined);
  }
  function abort(seat: Seat) { const job = seat.job; seat.job = undefined; job?.controller.abort(); }
  function resetGame(id: string) {
    gameId = id; delivery.resetGame(id);
    for (const seat of seats.values()) {
      abort(seat); seat.epoch = undefined; seat.offset = 0; seat.entries = [];
      seat.chat.clear(); seat.grimoire.clear(); seat.ballots.clear(); seat.completed.clear(); seat.spoken.clear(); seat.incoming.length = 0;
      seat.state = undefined; seat.fingerprint = undefined; seat.lastPublicTurn = 0;
      seat.vote = undefined;
    }
  }
  function context(seat: Seat) {
    const snapshot = seat.snapshot;
    if (!running(snapshot)) { seat.state = undefined; return; }
    const game = snapshot.game, self = game.self;
    options.onSeatDay?.(seat.profile.id, game.dayNumber);
    const facts: NonNullable<PlayerContext['publicFacts']>[number][] = [];
    const information: PlayerObservation[] = [...seat.grimoire.values()];
    const actions: PlayerObservation[] = [...seat.ballots.values()];
    const chat = [...seat.chat.values()].filter(message => message.gameId === game.id);
    // Each chat receipt records how much of the public journal had already been committed.
    // A missing or out-of-order receipt cannot establish chronology between the two streams.
    const hasOrder = chat.every((message, i) => message.publicJournalHead !== undefined &&
      (i === 0 || message.publicJournalHead >= chat[i - 1]!.publicJournalHead!));
    let publicEntries = 0, precedingChats = 0;
    for (const entry of seat.entries) {
      if (entry.audience.kind === 'truth' || (entry.audience.kind === 'seat' && entry.audience.seat !== self.seat)) continue;
      const row = { id: entry.id, day: entry.day, phase: entry.phase, text: `${journalPhase(entry)}，${renderJournalEntry(entry)}` };
      if (entry.audience.kind === 'public') {
        publicEntries++;
        if (entry.event.type === 'public.claim') {
          const claimantSeat = entry.event.seat;
          const speaker = snapshot.room.members.find(member => member.seat === claimantSeat);
          const claim = entry.event.claim;
          const body = claim.type === 'statement' || claim.type === 'custom' ? claim.text : undefined;
          if (hasOrder) {
            while (precedingChats < chat.length && chat[precedingChats]!.publicJournalHead! < publicEntries) precedingChats++;
          }
          facts.push({ ...row, claimantSeat, ...(body === undefined ? {} : { statementBody: body, ...(hasOrder ? { observedChatCount: precedingChats } : {}) }),
            ...(speaker ? { speakerId: speaker.accountId } : {}), interpretation: 'unverified-player-claim' });
        } else facts.push(row);
      }
      else {
        if (entry.event.type === 'choice.made' || entry.event.type === 'choice.passed') actions.push({ ...row, playerId: seat.profile.id });
        else {
          const event = entry.event;
          const bluffs = event.type === 'information.received' && event.recipientSeat === self.seat && event.actualMessage.type === 'demonBluffs'
            ? event.actualMessage.bluffs : undefined;
          information.push({ ...row, playerId: seat.profile.id, ...(bluffs ? { bluffRoleIds: bluffs } : {}) });
        }
      }
    }
    if (game.phase === 'day') facts.push({ id: 'current-day', day: game.dayNumber, phase: game.phase, text: publicDaySummary(game) });
    const resources = knownSeatResources(game, self);
    if (resources) information.push({ id: 'own-resources', day: game.dayNumber, phase: game.phase, playerId: seat.profile.id, text: resources });
    for (const action of game.actions) {
      if (action.actorSeat !== self.seat || !['submitted', 'completed', 'received'].includes(action.state)
        || (!action.targets.length && !action.roleTargets.length)) continue;
      actions.push({ id: `action:${action.id}`, playerId: seat.profile.id, day: action.night - 1, phase: 'night', text: committedAction(action) });
    }
    const input: PlayerContext = { gameId: game.id, playerId: seat.profile.id, seat: self.seat, day: game.dayNumber, phase: game.phase,
      ...(game.dayStage ? { stage: game.dayStage } : {}), self: { role: self.role, alignment: self.alignment },
      scriptRoles: playerScriptRoles(snapshot, self.role),
      players: game.players.flatMap(player => {
        const member = snapshot.room.members.find(member => member.seat === player.seat);
        return member ? [{ id: member.accountId, seat: player.seat, name: member.displayName, alive: player.alive }] : [];
      }),
      publicFacts: facts, information, actions, chat: chat.map(({ publicJournalHead: _order, ...message }) => message) };
    const fingerprint = JSON.stringify(input);
    if (fingerprint !== seat.fingerprint) { seat.fingerprint = fingerprint; seat.revision++; }
    if (seat.state?.revision !== String(seat.revision)) {
      seat.state = { context: { ...input, viewpoint: buildSeatViewpoint(input) }, revision: String(seat.revision) };
    }
  }
  async function read(seat: Seat): Promise<SnapshotDto | undefined> {
    if (disposed) return;
    const awaitingAtStart = seat.vote?.awaitingPauseCheck;
    const snapshot = await options.application.snapshot(seat.profile, options.roomId);
    if (disposed) return;
    seat.snapshot = snapshot;
    const state = seat.vote;
    const awaiting = state?.awaitingPauseCheck;
    if (state && awaiting) {
      if (voteWritesPaused(snapshot.game)) rememberInterruptedVote(seat, awaiting);
      // An already pending read may have captured its snapshot before the evidence arrived.
      else if (awaitingAtStart === awaiting) state.awaitingPauseCheck = undefined;
    }
    return snapshot;
  }
  async function refresh(seat: Seat, recheckSnapshot = false) {
    let snapshot = await read(seat);
    for (;;) {
      if (!snapshot?.game || disposed) { abort(seat); seat.state = undefined; return; }
      const game = snapshot.game;
      if (seat.epoch !== game.journalEpoch) { seat.epoch = game.journalEpoch; seat.offset = 0; seat.entries = []; }
      const needsJournal = seat.offset < game.journalHead;
      // Offset is the seat stream position, not the global journal seq. A stale epoch restarts that stream.
      while (seat.offset < game.journalHead && !disposed) {
        const page = journalPageSchema.parse(await send(seat, 'session.journal', { afterOffset: seat.offset, epoch: seat.epoch }));
        if (disposed) return;
        if (page.epoch !== seat.epoch) { seat.epoch = page.epoch; seat.offset = 0; seat.entries = []; }
        seat.entries.push(...page.entries); seat.offset += page.entries.length;
        if (!page.hasMore || !page.entries.length) break;
      }
      if (!recheckSnapshot || !needsJournal) { context(seat); return; }
      snapshot = await read(seat);
      if (snapshot?.game?.journalEpoch === game.journalEpoch && seat.offset < game.journalHead)
        throw new Error('投票前的座位日志尚未同步');
    }
  }
  function choicePlan(snapshot: SnapshotDto): Plan | undefined {
    if (!running(snapshot)) return;
    const game = snapshot.game;
    const decision = game.decisions.find(decision => decision.kind === 'choose' && decision.canAnswer && !decision.delegated && decision.ownerSeat === game.self.seat);
    if (!decision) return;
    const base = { id: decision.id, prompt: decision.prompt };
    let question: PlayerQuestion;
    if (decision.type === 'choosePlayer') question = { ...base, kind: 'choosePlayers', candidates: decision.candidates, min: decision.min, max: decision.max };
    else if (decision.type === 'chooseRole') question = { ...base, kind: 'chooseRole', candidates: decision.roles };
    else if (decision.type === 'chooseAlignment') question = { ...base, kind: 'chooseAlignment', candidates: ['good', 'evil'] };
    else return;
    return { kind: 'choice', key: `choice:${decision.id}`, phase: phaseKey(game), question, deadlineAt: decision.deadline ?? now() + 30_000 };
  }
  function votePlan(snapshot: SnapshotDto): VotePlan | undefined {
    if (!running(snapshot)) return;
    const game = snapshot.game, voting = game.voting, self = game.self;
    if (!voting || game.phase !== 'day' || game.dayStage !== 'vote' || voteWritesPaused(game)) return;
    const index = voting.order.indexOf(self.seat), own = game.players.find(player => player.seat === self.seat);
    if (index < voting.cursor || index < 0 || !own) return;
    const deadlineAt = voting.deadline + (index - voting.cursor) * (snapshot.setup.times?.vote ?? 5) * 1000;
    if (now() >= deadlineAt) return;
    const deadVoteAvailable = own.deadVoteAvailable === true;
    const canRaise = (own.alive || deadVoteAvailable) && game.butlerVote?.unlocked !== false;
    // A locked Butler may abstain early and reconsider once its own authorized gate changes.
    const key = `vote:${voting.id}:${canRaise ? 'unlocked' : 'locked'}`;
    return { kind: 'vote', key, phase: phaseKey(game), deadlineAt, voteId: voting.id, orderIndex: index,
      question: { id: key, kind: 'vote', prompt: '根据已知线索决定是否赞成处决。亡者举手必须确认使用死亡票。', nominator: voting.nominator, nominee: voting.nominee,
        canRaise, isDead: !own.alive, deadVoteAvailable } };
  }
  function nominationPlan(snapshot: SnapshotDto): Plan | undefined {
    if (!running(snapshot)) return;
    const game = snapshot.game, self = game.self;
    if (!optionalWindow(game) || game.dayStage !== 'nominations' || game.executionResolved || game.executedToday || !game.players.find(player => player.seat === self.seat)?.alive || game.nominations.some(nomination => nomination.nominator === self.seat)) return;
    const candidates = game.players.filter(player => !game.nominations.some(nomination => nomination.nominee === player.seat)).map(player => player.seat);
    if (!candidates.length) return;
    const key = `nominate:${game.dayNumber}:${game.nominations.length}`;
    return { kind: 'nomination', key, phase: phaseKey(game), deadlineAt: game.phaseDeadline ?? now() + 10_000, question: { id: key, kind: 'nominate', prompt: '可以提名一名尚未被提名的玩家，也可以跳过本次提名机会。', candidates } };
  }
  /** 今天刚死：夜死看黎明公告，白天死（处决、猎手）看当天公开的死亡公告。 */
  function diedToday(seat: Seat, seatNumber: number): boolean {
    const game = seat.snapshot?.game;
    if (!game) return false;
    if (game.dawn?.day === game.dayNumber && game.dawn.deaths.includes(seatNumber)) return true;
    return seat.entries.some(entry => entry.day === game.dayNumber
      && entry.event.type === 'life.announced' && entry.event.seat === seatNumber && !entry.event.alive);
  }
  function abilityPlan(seat: Seat): Plan | undefined {
    const snapshot = seat.snapshot;
    if (!running(snapshot)) return;
    const game = snapshot.game, self = game.self;
    if (!optionalWindow(game)) return;
    const alive = game.players.find(player => player.seat === self.seat)?.alive === true;
    if (self.role === 'slayer') {
      if (!['chat', 'nominations'].includes(game.dayStage ?? '') || self.remaining !== 1 || !alive || self.usedDeclarationsToday?.includes('slayer')) return;
      const key = `slayer:${game.dayNumber}`;
      return { kind: 'ability', key, phase: phaseKey(game), deadlineAt: game.phaseDeadline ?? now() + 30_000, question: { id: key, kind: 'ability', allowSkip: true, prompt: '是否公开发动猎手能力？可以选择目标，或保留能力。', options: game.players.filter(player => player.alive && player.seat !== self.seat).map(player => ({ id: `slayer-${player.seat}`, description: `公开向 ${player.seat} 号玩家射击。` })) } };
    }
    // 死亡后的月之子只在死后的第一个白天公开选择；处决结算后仍可作答。
    if (self.role !== 'moonchild' || alive || !diedToday(seat, self.seat) || self.usedDeclarationsToday?.includes('moonchild') || !['chat', 'nominations', 'execution', 'complete'].includes(game.dayStage ?? '')) return;
    const key = 'moonchild';
    return { kind: 'ability', key, phase: phaseKey(game), deadlineAt: game.phaseDeadline ?? now() + 30_000, question: { id: key, kind: 'ability', allowSkip: true, prompt: '你已死亡。是否公开选择一名存活玩家？若他善良，他会在当晚死亡；也可以跳过本次选择。', options: game.players.filter(player => player.alive).map(player => ({ id: `moonchild-${player.seat}`, description: `公开选择 ${player.seat} 号玩家。` })) } };
  }
  function latestPlan(seat: Seat, kind: Plan['kind']) {
    const snapshot = seat.snapshot;
    if (!snapshot) return;
    return kind === 'choice' ? choicePlan(snapshot) : kind === 'vote' ? votePlan(snapshot) : kind === 'nomination' ? nominationPlan(snapshot) : abilityPlan(seat);
  }
  function samePlan(left: Plan, right: Plan | undefined) {
    return !!right && left.kind === right.kind && left.key === right.key && left.phase === right.phase
      && (left.kind !== 'vote' || (right.kind === 'vote' && left.voteId === right.voteId && left.orderIndex === right.orderIndex))
      && JSON.stringify(left.question) === JSON.stringify(right.question);
  }
  function currentVoteEvidence(seat: Seat, plan: VotePlan) {
    return seat.state ? voteEvidence(seat.state.context, plan.question.nominee, seat.entries, delivery.messageGroups, delivery.isGroupPending) : [];
  }
  function newVoteEvidence(state: VoteState, previous: VoteAttempt, evidence: readonly VoteEvidence[]) {
    const sources = new Set(previous.evidence.map(item => item.sourceKey));
    const fresh = evidence.filter(item => !previous.evidenceIds.has(item.id) && !sources.has(item.sourceKey));
    state.firstNewWitness ??= fresh.find(item => item.kind === 'witness')?.sourceKey;
    return fresh.filter(item => item.kind === 'withdrawal' || item.sourceKey === state.firstNewWitness);
  }
  function invalidateStaleVote(seat: Seat) {
    const attempt = seat.job?.vote, state = seat.vote;
    if (!attempt || state?.id !== attempt.plan.voteId) return;
    if (newVoteEvidence(state, attempt, currentVoteEvidence(seat, attempt.plan)).length) {
      if (voteWritesPaused(seat.snapshot?.game)) rememberInterruptedVote(seat, attempt);
      else if (!attempt.review && state.interruptedAttempt !== attempt) state.awaitingPauseCheck = attempt;
      abort(seat);
    }
  }
  function rememberInterruptedVote(seat: Seat, attempt: VoteAttempt) {
    const state = seat.vote;
    if (!attempt.review && state?.lastAttempt === attempt && state.id === seat.snapshot?.game?.voting?.id) {
      state.interruptedAttempt = attempt;
      state.awaitingPauseCheck = undefined;
    }
  }
  function holdingPausedVote(seat: Seat, job: Job) {
    return !!job.vote && seat.vote?.interruptedAttempt === job.vote && voteWritesPaused(seat.snapshot?.game) && now() < job.plan.deadlineAt;
  }
  function discardInvalidPlan(seat: Seat, job: Job) {
    if (job.vote && voteWritesPaused(seat.snapshot?.game)) rememberInterruptedVote(seat, job.vote);
    abort(seat);
  }
  function voteOffer(seat: Seat, plan: VotePlan): VoteAttempt | undefined {
    const state = seat.vote;
    if (!state || state.id !== plan.voteId) return;
    const previous = state.lastAttempt;
    const review = previous !== undefined && previous !== state.interruptedAttempt && samePlan(previous.plan, plan);
    if (review && state.usedReview) return;
    const evidence = currentVoteEvidence(seat, plan);
    const triggers = review ? newVoteEvidence(state, previous, evidence) : evidence;
    if (review && !triggers.length) return;
    if (evidence.some(item => item.pending)) return;
    const evidenceIds = new Set(seat.state?.context.viewpoint?.evidence.map(item => item.id));
    const defense = evidence.findLast(item => item.kind === 'withdrawal');
    const witness = triggers.find(item => item.sourceKey === state.firstNewWitness) ?? triggers.find(item => item.kind === 'witness');
    const selected = review ? [...triggers, defense] : [defense, witness];
    const focusEvidenceIds = new Set(selected.flatMap(item => item ? [item.id] : []));
    const triggerGroups = new Set([...focusEvidenceIds].map(id => delivery.messageGroups.get(id)).filter(id => id !== undefined));
    if (triggerGroups.size) for (const id of evidenceIds) {
      const group = delivery.messageGroups.get(id);
      if (group !== undefined && triggerGroups.has(group)) focusEvidenceIds.add(id);
    }
    return { plan, evidence, evidenceIds, review, focusEvidenceIds: [...focusEvidenceIds] };
  }
  function fallback(question: PlayerQuestion, input: PlayerContext): PlayerDecisionIntent {
    if (question.kind === 'choosePlayers') {
      const alive = new Set(input.players.filter(player => player.alive).map(player => player.seat));
      const candidates = [...question.candidates].sort((left, right) => {
        const rank = (seat: number) => (input.self.role === 'imp' && seat === input.seat ? 2 : alive.has(seat) ? 0 : 1);
        return rank(left) - rank(right);
      });
      return { kind: 'choosePlayers', seats: candidates.slice(0, question.min) };
    }
    if (question.kind === 'chooseRole' && question.candidates.length) return { kind: 'chooseRole', roleId: question.candidates[0]! };
    if (question.kind === 'chooseAlignment') return { kind: 'chooseAlignment', alignment: question.candidates[0] ?? 'good' };
    if (question.kind === 'vote') return { kind: 'vote', raised: false, useDeadVote: false };
    return { kind: 'skip' };
  }
  function validIntent(intent: PlayerDecisionIntent, question: PlayerQuestion): boolean {
    if (!intent || typeof intent !== 'object') return false;
    if (intent.kind === 'skip') return question.kind === 'nominate' || ('allowSkip' in question && question.allowSkip === true);
    if (question.kind === 'choosePlayers' && intent.kind === 'choosePlayers') return Array.isArray(intent.seats) && new Set(intent.seats).size === intent.seats.length && intent.seats.length >= question.min && intent.seats.length <= question.max && intent.seats.every(seat => question.candidates.includes(seat));
    if (question.kind === 'chooseRole' && intent.kind === 'chooseRole') return question.candidates.includes(intent.roleId);
    if (question.kind === 'chooseAlignment' && intent.kind === 'chooseAlignment') return question.candidates.includes(intent.alignment);
    if (question.kind === 'nominate' && intent.kind === 'nominate') return question.candidates.includes(intent.targetSeat);
    if (question.kind === 'ability' && intent.kind === 'ability') return question.options.some(option => option.id === intent.optionId);
    if (question.kind === 'vote' && intent.kind === 'vote') return typeof intent.raised === 'boolean' && typeof intent.useDeadVote === 'boolean' && (!intent.raised || question.canRaise) && (!intent.useDeadVote || (intent.raised && question.isDead && question.deadVoteAvailable)) && (!intent.raised || !question.isDead || intent.useDeadVote);
    return false;
  }
  function start(seat: Seat, plan: Plan, vote?: VoteAttempt) {
    if (!seat.state || now() >= plan.deadlineAt) return;
    const input = seat.state.context;
    if (vote && seat.vote) {
      seat.vote.lastAttempt = vote;
      seat.vote.awaitingPauseCheck = undefined;
      seat.vote.interruptedAttempt = undefined;
      if (vote.review) seat.vote.usedReview = true;
    }
    const job: Job = { plan, controller: new AbortController(), vote }; seat.job = job;
    const active = () => !disposed && seat.job === job && !job.controller.signal.aborted;
    const failed = () => {
      if (!active()) return;
      if (vote && (vote.review || seat.vote?.accepted)) {
        abort(seat);
        report('AI 玩家投票复核未完成，保留此前投票状态');
        return;
      }
      job.result = fallback(plan.question, input);
      report('AI 玩家决策未完成，已采用合法默认行动');
    };
    try {
      const question = vote?.focusEvidenceIds.length ? { ...vote.plan.question, focusEvidenceIds: vote.focusEvidenceIds } : plan.question;
      void Promise.resolve(playerFor(input.playerId).decide(input, question, { signal: job.controller.signal, deadlineAt: plan.deadlineAt })).then((result: PlayerResult<PlayerDecisionIntent>) => {
        if (!active()) return;
        try {
          if (result.gameId !== input.gameId || result.playerId !== seat.profile.id || result.requestId !== plan.question.id || !validIntent(result.intent, plan.question)) { failed(); return; }
          job.result = result.intent;
        } catch { failed(); }
      }, failed);
    } catch { failed(); }
  }
  async function commit(seat: Seat) {
    const job = seat.job;
    if (!job?.result) return;
    if (job.vote) await refresh(seat, true);
    else await read(seat);
    if (disposed || seat.job !== job) return;
    invalidateStaleVote(seat);
    if (seat.job !== job || holdingPausedVote(seat, job)) return;
    if (!samePlan(job.plan, latestPlan(seat, job.plan.kind))) { discardInvalidPlan(seat, job); return; }
    if (!job.expiredFallback && now() >= job.plan.deadlineAt) { discardInvalidPlan(seat, job); return; }
    const intent = job.result;
    let retryAfterPause = false;
    try {
      if (intent.kind === 'choosePlayers') await send(seat, 'decision.answer', { decisionId: job.plan.question.id, answer: [...intent.seats] });
      else if (intent.kind === 'chooseRole') await send(seat, 'decision.answer', { decisionId: job.plan.question.id, answer: intent.roleId });
      else if (intent.kind === 'chooseAlignment') await send(seat, 'decision.answer', { decisionId: job.plan.question.id, answer: intent.alignment });
      else if (intent.kind === 'vote' && job.plan.question.kind === 'vote') {
        const game = seat.snapshot!.game!, voteId = game.voting!.id;
        const state = seat.vote!;
        const accepted = state.accepted;
        const own = game.voting!.ballots.find(ballot => ballot.seat === game.self?.seat);
        if (accepted?.raised === intent.raised && accepted.useDeadVote === intent.useDeadVote
          && own?.raised === intent.raised && own.useDeadVote === intent.useDeadVote) return;
        await send(seat, 'vote.set', { voteId, raised: intent.raised, useDeadVote: intent.useDeadVote });
        state.accepted = intent;
        if (!disposed && gameId === game.id) seat.ballots.set(voteId, { id: `vote:${voteId}`, playerId: seat.profile.id,
          day: game.dayNumber, phase: 'day', text: `第${game.dayNumber}天，对${job.plan.question.nominee}号的提名已提交${intent.raised ? '举手' : '放手'}。` });
      }
      else if (intent.kind === 'nominate') await send(seat, 'game.command', { command: { type: 'nominate', nominee: intent.targetSeat } });
      else if (intent.kind === 'ability') {
        const type = intent.optionId.startsWith('moonchild-') ? 'moonchild' : 'slayer';
        const target = Number(intent.optionId.slice(intent.optionId.indexOf('-') + 1));
        await send(seat, 'game.command', { command: { type: 'publicClaim', claim: { type, target, intentId: randomUUID() } } });
      }
      if (!job.vote) seat.completed.add(job.plan.key);
    } catch (error) {
      if (job.vote && !job.vote.review && error instanceof RoomError && error.code === 'game-busy') {
        // A declaration may pause the engine before its review is visible to this seat.
        rememberInterruptedVote(seat, job.vote);
        retryAfterPause = true;
      } else if (job.vote?.review) report('AI 玩家投票复核结果未被当前对局接受，保留此前投票状态');
      else report('AI 玩家行动未被当前对局接受');
    }
    finally {
      if (!retryAfterPause) {
        if (job.vote && seat.vote?.interruptedAttempt === job.vote) seat.vote.interruptedAttempt = undefined;
        if (job.vote && seat.vote?.awaitingPauseCheck === job.vote) seat.vote.awaitingPauseCheck = undefined;
        if (seat.job === job) abort(seat);
      }
    }
  }
  async function grimoire(seat: Seat) {
    let snapshot = seat.snapshot;
    if (!running(snapshot)) return;
    let grant = snapshot.game.grimoire;
    if (!grant?.id || grant.actorSeat !== snapshot.game.self.seat || grant.state === 'awaiting') return;
    // Opening and finishing are capabilities; refresh immediately before exercising either.
    snapshot = await read(seat);
    if (!running(snapshot) || snapshot.game.grimoire?.id !== grant.id) return;
    grant = snapshot.game.grimoire;
    if (grant.state === 'ready') {
      await send(seat, 'grimoire.open', { grantId: grant.id });
      snapshot = await read(seat);
      if (!running(snapshot) || snapshot.game.grimoire?.id !== grant.id) return;
      grant = snapshot.game.grimoire;
    }
    if (grant?.state !== 'viewing' || !grant.players) return;
    seat.grimoire.set(grant.id!, { id: `grimoire:${grant.id}`, playerId: seat.profile.id, day: snapshot.game.dayNumber, phase: snapshot.game.phase,
      text: JSON.stringify({ type: 'grimoire.displayed', players: grant.players }) });
    context(seat);
    await send(seat, 'grimoire.finish', { grantId: grant.id });
  }
  async function run() {
    if (disposed) return;
    // Detect a new game using an authorized player snapshot before resetting game-scoped memory.
    let observedId: string | undefined;
    for (const candidate of seats.values()) {
      try { observedId = (await read(candidate))?.game?.id; } catch { /* Another seat can drive this tick. */ }
      if (observedId) break;
    }
    if (!observedId || (options.presets && observedId !== options.presets.gameId)) return;
    if (observedId !== gameId) resetGame(observedId);
    if (disposed) return;
    await Promise.all([...seats.values()].map(async seat => { try { await refresh(seat); } catch { abort(seat); seat.state = undefined; report('AI 玩家认知暂不可用'); } }));
    if (disposed) return;
    delivery.drain();
    let nominationCommitted = false;
    for (const seat of seats.values()) {
      if (!running(seat.snapshot)) { abort(seat); continue; }
      const voteId = seat.snapshot.game.voting?.id;
      if (seat.vote?.id !== voteId) seat.vote = voteId === undefined ? undefined : { id: voteId, usedReview: false };
      invalidateStaleVote(seat);
      const job = seat.job;
      const held = job && holdingPausedVote(seat, job);
      if (job && !held && !samePlan(job.plan, latestPlan(seat, job.plan.kind))) discardInvalidPlan(seat, job);
      else if (job && !held && now() >= job.plan.deadlineAt && !job.expiredFallback) {
        if (job.plan.kind === 'choice' && seat.state) {
          job.controller.abort(); job.result = fallback(job.plan.question, seat.state.context); job.expiredFallback = true;
          report('AI 玩家决策超时，已采用合法默认行动');
        } else discardInvalidPlan(seat, job);
      }
      try { await grimoire(seat); if (seat.job?.plan.kind === 'nomination' && seat.job.result) nominationCommitted = true; if (!held) await commit(seat); }
      catch { report('AI 玩家行动暂不可用'); }
    }
    let nominationActive = nominationCommitted || [...seats.values()].some(seat => seat.job?.plan.kind === 'nomination');
    for (const seat of seats.values()) {
      if (!running(seat.snapshot) || !seat.state) continue;
      if (!seat.job) {
        let plan = choicePlan(seat.snapshot) ?? votePlan(seat.snapshot) ?? abilityPlan(seat);
        if (plan?.kind === 'vote') {
          const offer = voteOffer(seat, plan);
          const state = seat.vote;
          if (!offer && !state?.awaitingPauseCheck) continue;
          if (offer && !offer.review && !state?.interruptedAttempt && !state?.awaitingPauseCheck) { start(seat, plan, offer); continue; }
          try {
            await refresh(seat, true);
            if (disposed || !seat.snapshot) continue;
            const current = votePlan(seat.snapshot);
            if (!current || !samePlan(plan, current)) continue;
            const fresh = voteOffer(seat, current);
            if (fresh) start(seat, current, fresh);
          } catch { report('AI 玩家投票复核暂不可用'); }
          continue;
        }
        if (plan && seat.completed.has(plan.key)) plan = undefined;
        if (!plan && !nominationActive) { plan = nominationPlan(seat.snapshot); if (plan && seat.completed.has(plan.key)) plan = undefined; }
        if (plan && !seat.completed.has(plan.key)) { start(seat, plan); if (plan.kind === 'nomination') nominationActive = true; }
      }
    }
    await delivery.tick();
  }
  return {
    noteHumanTyping: delivery.noteHumanTyping,
    tick() {
      if (disposed) return Promise.resolve();
      if (ticking) return ticking;
      ticking = run().finally(() => { ticking = undefined; }); return ticking;
    },
    dispose() {
      if (disposed) return;
      disposed = true; delivery.dispose(); options.memory?.dispose();
      for (const seat of seats.values()) { abort(seat); seat.state = undefined; seat.incoming.length = 0; }
    },
  };
}
