import { journalRoleName } from '@ticktale/characters/journal-text';
import type { AuthorizedSeatEvent, AuthorizedSeatHistory, SeatBinding } from '@ticktale/communication';
import type {
  ActiveCourtView, BoardSeatFacts, DayCourtOutcome, DayCourtRound, DayCourtView, DeathRecord,
  FormalRecognition, PlayerActionRecord, PlayerChatSpeaker, PlayerDayStage, PlayerInformation,
  PlayerPhase, PrivateChatEntry, PublicChatEntry, PublicLedger, PublicLedgerDay, SelfAnchor,
  YesterdayNominationSummary,
} from '@ticktale/llm/player';
import type { GameDto, JournalPageDto } from '@ticktale/protocol';
import { acceptedRoleActionText, acceptedVoteText, ownPublicAction, personalReceipt, seatName as targetLabel, summarizePublicClaim } from './room-ai-player-reference.js';

export type { AuthorizedSeatEvent, SeatBinding } from '@ticktale/communication';

type JournalEntry = JournalPageDto['entries'][number];

export interface SeatFacts {
  readonly revision: string;
  readonly day: number;
  readonly phase: PlayerPhase;
  readonly dayStage?: PlayerDayStage;
  readonly dayPolicy?: GameDto['self'] extends infer S ? S extends { dayPolicy?: infer P } ? P : never : never;
  readonly butlerVote?: { readonly master: number | null; readonly unlocked: boolean };
  readonly self: SelfAnchor;
  readonly board: readonly BoardSeatFacts[];
  readonly dayCourt?: DayCourtView;
  readonly publicLedger: PublicLedger;
  readonly publicChat: readonly PublicChatEntry[];
  readonly currentCourtSpeeches?: readonly PublicChatEntry[];
  readonly privateChat: readonly PrivateChatEntry[];
  readonly information: readonly PlayerInformation[];
  readonly actions: readonly PlayerActionRecord[];
}

interface StoredNominationEvent {
  readonly day: number;
  readonly publishOrder: number;
  readonly nominator: number;
  readonly nominee: number;
  readonly votes?: number;
  readonly threshold?: number;
  readonly yesVoters?: readonly number[];
  readonly outcome?: DayCourtOutcome;
}

interface ProjectedEvent {
  readonly publishOrder: number;
  readonly ownDeathDay?: number;
  readonly information?: PlayerInformation;
  readonly action?: PlayerActionRecord;
  readonly publicChat?: PublicChatEntry;
  readonly privateChat?: PrivateChatEntry;
  readonly publicJournal?: JournalEntry;
  readonly madnessConstraint?: { readonly text: string; readonly untilDawn: number };
}

function projectSpeaker(speaker: PlayerChatSpeaker): PlayerChatSpeaker {
  return typeof speaker === 'number' ? speaker : { kind: speaker.kind, id: speaker.id, name: speaker.name };
}

function extractMadnessConstraint(entry: JournalEntry, seat: number): ProjectedEvent['madnessConstraint'] {
  if (entry.event.type !== 'information.received' || entry.event.recipientSeat !== seat) return undefined;
  const msg = entry.event.actualMessage;
  if (msg.type === 'madness') {
    return { text: `你必须疯狂地证明自己是${journalRoleName(msg.role)}，违背可能被处决。`, untilDawn: msg.untilDawn };
  }
  return undefined;
}

function projectEvent(event: AuthorizedSeatEvent, seat: number): ProjectedEvent | undefined {
  const publishOrder = event.publishOrder;
  if (event.kind === 'chat') {
    const { id, day, phase, from, to } = event;
    const text = event.entry.body;
    if (event.channel === 'evil' || to !== undefined) {
      return {
        publishOrder,
        privateChat: {
          id, day, phase,
          channel: event.channel === 'evil' ? 'evil' : 'direct',
          from: projectSpeaker(from),
          ...(to === undefined ? {} : { to: projectSpeaker(to) }),
          text,
        },
      };
    }
    return {
      publishOrder,
      publicChat: { id, day, phase, from: projectSpeaker(from), text },
    };
  }
  if (event.kind === 'vote') {
    return { publishOrder, action: { id: event.id, day: event.day, phase: 'day', text: acceptedVoteText(event) } };
  }
  if (event.kind === 'role-action') {
    return { publishOrder, action: { id: event.id, day: event.night - 1, phase: 'night', text: acceptedRoleActionText(event) } };
  }
  const { entry } = event;
  const { id, day, phase, audience } = entry;
  if (audience.kind === 'truth' || (audience.kind === 'seat' && audience.seat !== seat)) return undefined;

  if (audience.kind === 'public') {
    const ownAction = ownPublicAction(entry, seat);
    return {
      publishOrder,
      ...(entry.event.type === 'life.announced' && !entry.event.alive && entry.event.seat === seat ? { ownDeathDay: day } : {}),
      publicJournal: entry,
      ...(ownAction === undefined ? {} : { action: { id, day, phase, text: ownAction } }),
    };
  }

  // Private seat-only journal events (personal received info & choices)
  const text = personalReceipt(entry.event, seat);
  if (text === undefined) return undefined;
  const record = { id, day, phase, text };
  switch (entry.event.type) {
    case 'choice.made': return {
      publishOrder,
      action: {
        ...record,
        ...(entry.event.chooserSeat === seat && entry.event.choiceKind === 'player' && 'seats' in entry.event.selection
          ? { targetSeats: [...entry.event.selection.seats], abilityRole: entry.event.displayRole } : {}),
      },
    };
    case 'choice.passed': return { publishOrder, action: record };
    case 'group-choice.resolved': return { publishOrder, action: record };
    case 'information.received': return {
      publishOrder,
      madnessConstraint: extractMadnessConstraint(entry, seat),
      information: {
        ...record,
        ...(entry.event.recipientSeat === seat && entry.event.actualMessage.type === 'teamRecognition' ? {
          recognition: {
            audience: entry.event.actualMessage.audience,
            demons: entry.event.actualMessage.demons.map(player => player.seat),
            minions: entry.event.actualMessage.minions.map(player => player.seat),
          },
        } : {}),
        ...(entry.event.recipientSeat === seat && entry.event.actualMessage.type === 'evilRecognition' ? {
          recognition: {
            demon: entry.event.actualMessage.demon.seat,
            minions: entry.event.actualMessage.minions.map(player => player.seat),
          },
        } : {}),
        ...(entry.event.recipientSeat === seat && entry.event.actualMessage.type === 'roleInPlay'
          && entry.event.displayRole?.toLowerCase() !== 'alchemist'
          ? { roleInPlay: entry.event.actualMessage.role } : {}),
      },
    };
    case 'grimoire.display':
      return {
        publishOrder,
        action: record,
        ...(entry.event.state === 'opened' && event.grimoire
          ? { information: { ...record, text: JSON.stringify({ type: 'grimoire.displayed', players: event.grimoire }) } } : {}),
      };
    default: return undefined;
  }
}

function buildWorldProjection(
  history: AuthorizedSeatHistory,
  orderedEvents: readonly ProjectedEvent[],
  seat: number,
  revision: string,
): SeatFacts {
  const { game, names } = history;
  if (!game) throw new Error('Seat game snapshot is unavailable');
  const own = game.players.find(player => player.seat === seat);
  if (!own) throw new Error('Seat is missing from game players');

  const bySeat = new Map(names.map(({ seat: s, name }) => [s, name]));
  const seatName = (s: number) => bySeat.get(s) ?? `${s}号`;
  const currentDay = game.dayNumber;

  const information: PlayerInformation[] = [];
  const actions: PlayerActionRecord[] = [];
  const publicChat: PublicChatEntry[] = [];
  const privateChat: PrivateChatEntry[] = [];

  // Objective state accumulators derived strictly from structured public journal events
  const seatDeath = new Map<number, DeathRecord>();
  const seatRevivedDay = new Map<number, number>();
  const deadVoteUsedSeats = new Set<number>();
  const seatFlags = new Map<number, string[]>();
  const addFlag = (s: number, flag: string) => {
    const list = seatFlags.get(s) ?? [];
    if (!list.includes(flag)) list.push(flag);
    seatFlags.set(s, list);
  };

  interface DayBucket {
    nightDeaths: number[];
    revivals: number[];
    executed?: { seat: number; died: boolean; via?: 'vote' | 'virgin' | 'ability' };
    publicEvents: string[];
  }
  const dayBuckets = new Map<number, DayBucket>();
  const bucketOf = (d: number): DayBucket => {
    let bucket = dayBuckets.get(d);
    if (!bucket) { bucket = { nightDeaths: [], revivals: [], publicEvents: [] }; dayBuckets.set(d, bucket); }
    return bucket;
  };

  const settledRoundsByDay = new Map<number, StoredNominationEvent[]>();
  const pendingCastByDayNominee = new Map<string, readonly number[]>();
  let latestNominationOrder = -1;
  let openNomination: { day: number; nominator: number; nominee: number } | undefined;
  let activeMadness = game.self.role === 'mutant' ? '身为畸形秀演员，疯狂地证明自己是外来者可能被处决。' : undefined;
  let lastRecognition: FormalRecognition | undefined;

  for (const ev of orderedEvents) {
    if (ev.information) {
      information.push(ev.information);
      if (ev.information.recognition) lastRecognition = ev.information.recognition;
    }
    if (ev.action) actions.push(ev.action);
    if (ev.publicChat) publicChat.push(ev.publicChat);
    if (ev.privateChat) privateChat.push(ev.privateChat);
    if (ev.madnessConstraint && currentDay < ev.madnessConstraint.untilDawn) activeMadness = ev.madnessConstraint.text;

    const entry = ev.publicJournal;
    if (!entry) continue;
    const e = entry.event;
    const d = entry.day;
    switch (e.type) {
      case 'nomination.made': {
        openNomination = { day: d, nominator: e.nominator, nominee: e.nominee };
        if (d < currentDay && !seatDeath.has(e.nominee)) addFlag(e.nominee, 'nominated_before');
        if (d === currentDay) latestNominationOrder = Math.max(latestNominationOrder, ev.publishOrder);
        break;
      }
      case 'vote.handsShown':
      case 'vote.cast': {
        openNomination = undefined;
        const yes: number[] = [];
        for (const cast of e.casts) {
          if (cast.inFavor) yes.push(cast.voter);
          if ('deadVoteConsumed' in cast && cast.deadVoteConsumed) deadVoteUsedSeats.add(cast.voter);
        }
        pendingCastByDayNominee.set(`${d}:${e.nominee}`, yes);
        break;
      }
      case 'vote.completed': {
        openNomination = undefined;
        if (d >= currentDay - 1) bucketOf(d).publicEvents.push(`${e.nominator}号提名${targetLabel(e.nominee)}，计票结果保密`);
        break;
      }
      case 'vote.settled': {
        openNomination = undefined;
        const castKey = `${d}:${e.nominee}`;
        const yesVoters = game.tallyConcealed && d === currentDay ? undefined : pendingCastByDayNominee.get(castKey);
        pendingCastByDayNominee.delete(castKey);
        const outcome: DayCourtOutcome = e.invalidated ? 'invalidated'
          : e.tied ? 'tied'
            : e.result === 'passed' ? 'on_block' : 'failed';
        const list = settledRoundsByDay.get(d) ?? [];
        list.push({
          day: d,
          publishOrder: ev.publishOrder,
          nominator: e.nominator,
          nominee: e.nominee,
          votes: e.votes,
          threshold: e.threshold,
          ...(yesVoters !== undefined ? { yesVoters } : {}),
          outcome,
        });
        settledRoundsByDay.set(d, list);
        break;
      }
      case 'execution.resolved': {
        const bucket = bucketOf(d);
        // A public execution without a ballot can follow a nomination. Its actual source is private.
        if (openNomination?.day === d && openNomination.nominator === e.seat) {
          const rounds = settledRoundsByDay.get(d) ?? [];
          rounds.push({ ...openNomination, publishOrder: ev.publishOrder, votes: 0, threshold: 0, outcome: 'immediate_execution' });
          settledRoundsByDay.set(d, rounds);
          addFlag(openNomination.nominee, 'immediate_execution_on_nomination');
          bucket.executed = { seat: e.seat, died: e.died, via: 'ability' };
        } else {
          bucket.executed = { seat: e.seat, died: e.died, via: 'vote' };
        }
        openNomination = undefined;
        if (e.died) seatDeath.set(e.seat, { day: d, phase: 'day', cause: 'execution' });
        break;
      }
      case 'life.announced': {
        if (!e.alive) {
          // The engine advances to day before publishing the dawn life announcements.
          const isNight = e.atDawn === true || entry.phase === 'night';
          const existing = seatDeath.get(e.seat);
          if (!existing || existing.day !== d) {
            seatDeath.set(e.seat, { day: d, phase: isNight ? 'night' : 'day', cause: isNight ? 'night' : 'ability' });
            if (isNight) {
              const bucket = bucketOf(d);
              if (!bucket.nightDeaths.includes(e.seat)) bucket.nightDeaths.push(e.seat);
            } else {
              bucketOf(d).publicEvents.push(`${e.seat}号白天死亡`);
            }
          }
        } else {
          seatDeath.delete(e.seat);
          deadVoteUsedSeats.delete(e.seat);
          seatFlags.delete(e.seat);
          seatRevivedDay.set(e.seat, d);
          const bucket = bucketOf(d);
          if (!bucket.revivals.includes(e.seat)) bucket.revivals.push(e.seat);
        }
        break;
      }
      case 'ability.announced':
        bucketOf(d).publicEvents.push(e.text);
        break;
      case 'declaration.resolved': {
        const summary = e.died
          ? `${seatName(e.actor)}公开能力结算：${seatName(e.target)}死亡`
          : `${seatName(e.actor)}公开能力结算：无事发生`;
        bucketOf(d).publicEvents.push(summary);
        if (e.died) seatDeath.set(e.target, { day: d, phase: 'day', cause: 'ability' });
        break;
      }
      case 'public.claim': {
        const claimSummary = summarizePublicClaim(e.seat, e.claim, seatName);
        if (claimSummary) {
          bucketOf(d).publicEvents.push(claimSummary.eventText);
          if (claimSummary.flag && (claimSummary.flag !== 'claimed_goblin' || d === currentDay)) addFlag(e.seat, claimSummary.flag);
        }
        break;
      }
      default:
        break;
    }
  }

  // Build board (canonical per-seat objective state)
  const nominations = game.nominations ?? [];
  const nominatedTodaySet = new Set(nominations.map(n => n.nominator));
  const wasNominatedTodaySet = new Set(nominations.map(n => n.nominee));
  for (const round of settledRoundsByDay.get(currentDay) ?? []) {
    nominatedTodaySet.add(round.nominator);
    wasNominatedTodaySet.add(round.nominee);
  }
  if (game.pendingNomination) {
    nominatedTodaySet.add(game.pendingNomination.nominator);
    wasNominatedTodaySet.add(game.pendingNomination.nominee);
  }
  if (game.voting) {
    nominatedTodaySet.add(game.voting.nominator);
    wasNominatedTodaySet.add(game.voting.nominee);
  }

  const board: BoardSeatFacts[] = game.players.map(player => {
    const diedOn = player.alive ? undefined : seatDeath.get(player.seat);
    const revivedOnDay = player.alive ? seatRevivedDay.get(player.seat) : undefined;
    const flags = seatFlags.get(player.seat);
    return {
      seat: player.seat,
      name: seatName(player.seat),
      ...(player.seat === seat ? { isSelf: true as const } : {}),
      alive: player.alive,
      deadVoteUsed: player.deadVoteAvailable === undefined ? deadVoteUsedSeats.has(player.seat) : !player.deadVoteAvailable,
      ...(diedOn !== undefined ? { diedOn } : {}),
      ...(revivedOnDay !== undefined ? { revivedOnDay } : {}),
      nominatedToday: nominatedTodaySet.has(player.seat),
      wasNominatedToday: wasNominatedTodaySet.has(player.seat),
      ...(flags?.length ? { publicFlags: flags } : {}),
    };
  });

  // Build SelfAnchor
  const ownRole = game.self.role;
  const selfAnchor: SelfAnchor = {
    seat,
    name: seatName(seat),
    role: ownRole,
    roleName: ownRole ? journalRoleName(ownRole) : null,
    alignment: game.self.alignment,
    alive: own.alive,
    deadVoteAvailable: own.deadVoteAvailable ?? own.alive,
    ...(!own.alive && seatDeath.has(seat) ? { diedOn: seatDeath.get(seat)! } : {}),
    ...(lastRecognition !== undefined ? { recognition: lastRecognition } : {}),
    ...(activeMadness !== undefined ? { madnessConstraint: activeMadness } : {}),
    ...(game.self.remaining === 0 || game.self.remaining === 1 ? { remaining: game.self.remaining } : {}),
  };

  // Build tie-safe DayCourtView whenever in day phase
  let dayCourt: DayCourtView | undefined;
  let currentCourtSpeeches: PublicChatEntry[] | undefined;
  if (game.phase === 'day') {
    const aliveCount = game.players.filter(p => p.alive).length;
    const voteThreshold = game.voting?.threshold ?? Math.ceil(aliveCount / 2);
    const settledToday = settledRoundsByDay.get(currentDay) ?? [];

    // Reconcile rounds from settled journal events (richer: has tied/yesVoters) + fallback to game.nominations
    const rounds: DayCourtRound[] = [];
    let highestQualifiedVotes: number | null = null;
    if (settledToday.length >= nominations.length && settledToday.length > 0) {
      settledToday.forEach((row, idx) => {
        const votes = row.votes ?? 0;
        const threshold = row.threshold ?? voteThreshold;
        const outcome = row.outcome ?? 'failed';
        if (outcome === 'on_block' || outcome === 'tied') {
          if (votes >= threshold) {
            highestQualifiedVotes = highestQualifiedVotes === null ? votes : Math.max(highestQualifiedVotes, votes);
          }
        }
        rounds.push({
          index: idx + 1,
          nominator: row.nominator,
          nominee: row.nominee,
          votes,
          threshold,
          ...(row.yesVoters !== undefined ? { yesVoters: row.yesVoters } : {}),
          outcome,
        });
      });
    } else {
      nominations.forEach((nom, idx) => {
        // A concealed result is unknown, never a zero-vote failure.
        if (nom.tallyConcealed && nom.votes === undefined) return;
        const settledMatch = settledToday[idx];
        const votes = 'votes' in nom && typeof nom.votes === 'number' ? nom.votes : (settledMatch?.votes ?? 0);
        const threshold = settledMatch?.threshold ?? voteThreshold;
        const isPassed = 'result' in nom && nom.result === 'passed';
        // Detect tie even if journal event hasn't arrived yet: votes >= threshold and equal to prior highest
        const isTie = settledMatch?.outcome === 'tied'
          || (!isPassed && highestQualifiedVotes !== null && votes >= threshold && votes === highestQualifiedVotes);
        const outcome: DayCourtOutcome = settledMatch?.outcome
          ?? (isPassed ? 'on_block' : isTie ? 'tied' : 'failed');
        if ((outcome === 'on_block' || outcome === 'tied') && votes >= threshold) {
          highestQualifiedVotes = highestQualifiedVotes === null ? votes : Math.max(highestQualifiedVotes, votes);
        }
        rounds.push({
          index: idx + 1,
          nominator: nom.nominator,
          nominee: nom.nominee,
          votes,
          threshold,
          ...(settledMatch?.yesVoters !== undefined && !game.tallyConcealed ? { yesVoters: settledMatch.yesVoters } : {}),
          outcome,
        });
      });
    }

    const onBlock = game.pendingExecution ?? null;
    const highestVotesToBeat = highestQualifiedVotes;
    const votesNeededToLead = highestVotesToBeat !== null ? highestVotesToBeat + 1 : voteThreshold;
    const executedToday = dayBuckets.get(currentDay)?.executed?.seat ?? null;

    let active: ActiveCourtView | undefined;
    if (game.voting) {
      const v = game.voting;
      const myOrderIndex = v.order ? v.order.indexOf(seat) : -1;
      const confirmedYesVotes = v.ballots.reduce(
        (sum, ballot) => sum + (ballot.counted && ballot.raised ? (ballot.votes ?? 1) : 0),
        0,
      );
      const yesVotersSoFar = v.ballots.filter(b => b.counted && b.raised).map(b => b.seat);
      const remainingVotersAfterMe = v.order && myOrderIndex >= 0
        ? Math.max(0, v.order.length - 1 - myOrderIndex)
        : undefined;
      active = {
        mode: 'vote',
        nominator: v.nominator,
        nominee: v.nominee,
        ...(v.visibility ? { visibility: v.visibility } : {}),
        ...(v.order ? { order: v.order } : {}),
        ...(v.cursor !== undefined ? { cursor: v.cursor } : {}),
        ...(myOrderIndex >= 0 ? { myOrderIndex } : {}),
        ...(v.visibility !== 'blind' ? { confirmedYesVotes } : {}),
        ...(remainingVotersAfterMe !== undefined ? { remainingVotersAfterMe } : {}),
        ...(v.visibility !== 'blind' && yesVotersSoFar.length ? { yesVotersSoFar } : {}),
      };
    } else if (game.pendingNomination) {
      active = {
        mode: 'debate',
        nominator: game.pendingNomination.nominator,
        nominee: game.pendingNomination.nominee,
      };
    }

    if (active) {
      const courtParticipants = new Set<number>([active.nominator, active.nominee]);
      const speeches = orderedEvents
        .filter(ev => ev.publicChat && ev.publicChat.day === currentDay
          && ev.publishOrder > latestNominationOrder
          && typeof ev.publicChat.from === 'number' && courtParticipants.has(ev.publicChat.from))
        .map(ev => ev.publicChat!)
        .slice(-4);
      if (speeches.length) currentCourtSpeeches = speeches;
    }

    dayCourt = {
      day: currentDay,
      stage: game.dayStage ?? 'chat',
      aliveCount,
      voteThreshold,
      onBlock,
      highestVotesToBeat,
      votesNeededToLead,
      executedToday,
      ...(game.tallyConcealed ? { tallyConcealed: true as const } : {}),
      ...(active !== undefined ? { active } : {}),
      rounds,
    };
  }

  // Build tiered PublicLedger: yesterday compact 1-line nominations + per-day major outcomes
  const yesterdayRounds = currentDay >= 2 ? (settledRoundsByDay.get(currentDay - 1) ?? []) : [];
  const yesterdayNominations: YesterdayNominationSummary[] = yesterdayRounds.map(row => ({
    nominator: row.nominator,
    nominee: row.nominee,
    votes: row.votes ?? 0,
    ...(row.yesVoters !== undefined ? { yesVoters: row.yesVoters } : {}),
    outcome: row.outcome ?? 'failed',
  }));

  const days: PublicLedgerDay[] = [...dayBuckets.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([d, bucket]) => ({
      day: d,
      nightDeaths: bucket.nightDeaths,
      ...(bucket.revivals.length ? { revivals: bucket.revivals } : {}),
      ...(bucket.executed ? { executed: bucket.executed } : {}),
      ...(bucket.publicEvents.length ? { publicEvents: bucket.publicEvents } : {}),
    }));

  const publicLedger: PublicLedger = {
    ...(yesterdayNominations.length ? { yesterdayNominations } : {}),
    days,
  };

  return {
    revision,
    day: currentDay,
    phase: game.phase,
    ...(game.dayStage !== undefined ? { dayStage: game.dayStage } : {}),
    ...(game.self.dayPolicy ? { dayPolicy: { ...game.self.dayPolicy } } : {}),
    ...(game.butlerVote ? { butlerVote: { master: game.butlerVote.master, unlocked: game.butlerVote.unlocked } } : {}),
    self: selfAnchor,
    board,
    ...(dayCourt !== undefined ? { dayCourt } : {}),
    publicLedger,
    publicChat,
    ...(currentCourtSpeeches !== undefined ? { currentCourtSpeeches } : {}),
    privateChat,
    information,
    actions,
  };
}

export function createSeatFactsStore(binding: SeatBinding) {
  let latestHistory: AuthorizedSeatHistory | undefined;
  let stateKey: string | undefined;
  let stateVersion = 0;
  let initialized = false;
  let disposed = false;
  let dirty = true;
  let head: number | undefined;
  let forceRead = false;
  let deathDay: number | undefined;
  let lastPublic: { order: number; id: string } | undefined;
  let unsubscribe: (() => void) | undefined;
  let inFlight: Promise<void> | undefined;
  const events = new Map<string, ProjectedEvent>();

  function accept(event: AuthorizedSeatEvent): void {
    if (disposed) return;
    const id = event.kind === 'journal' ? event.entry.id : event.id;
    if (events.has(id)) return;
    const projected = projectEvent(event, binding.seat);
    if (!projected) return;
    events.set(id, structuredClone(projected));
    if (projected.ownDeathDay !== undefined) deathDay = Math.max(deathDay ?? -Infinity, projected.ownDeathDay);
    if ((projected.publicChat || projected.publicJournal) && (!lastPublic || event.publishOrder > lastPublic.order)) {
      lastPublic = { order: event.publishOrder, id };
    }
  }

  function readHistory(): Promise<void> {
    if (inFlight) return inFlight;
    if (disposed || !dirty) return Promise.resolve();
    const drain = async () => {
      try {
        while (!disposed && dirty) {
          dirty = false;
          const knownHead = forceRead ? undefined : head;
          forceRead = false;
          const history = await binding.read(knownHead);
          if (disposed) return;
          if (history.game && history.game.self && history.game.self.seat !== binding.seat) {
            throw new Error('Seat history is bound to a different seat');
          }
          latestHistory = history;
          const nextKey = history.game ? JSON.stringify({ game: history.game, names: history.names }) : undefined;
          if (nextKey !== stateKey) { stateKey = nextKey; stateVersion++; }
          for (const event of history.events) accept(event);
          head = history.head;
          initialized = true;
        }
      } catch (error) {
        if (disposed) return;
        initialized = false;
        forceRead = true;
        dirty = true;
        await Promise.resolve();
        throw error;
      } finally {
        inFlight = undefined;
      }
    };
    inFlight = drain();
    return inFlight;
  }

  function bind(): void {
    unsubscribe ??= binding.subscribe(event => {
      if (event) { accept(event); return; }
      dirty = true;
      void readHistory().catch(() => { /* The next notification or explicit refresh retries. */ });
    });
  }

  async function poll(): Promise<void> {
    if (disposed) throw new Error('Seat facts store is disposed');
    bind();
    dirty = true;
    await readHistory();
  }

  function revision(): string {
    if (!initialized || !latestHistory?.game || disposed) throw new Error('Seat facts are unavailable');
    return `${stateVersion}:${events.size}`;
  }

  return {
    initialize(): Promise<void> {
      if (disposed) return Promise.reject(new Error('Seat facts store is disposed'));
      bind();
      return readHistory();
    },
    poll,
    refresh() { forceRead = true; return poll(); },
    revision,
    publicCursor: () => lastPublic?.id,
    diedToday: (expectedDay = latestHistory?.game?.dayNumber) => expectedDay !== undefined && deathDay === expectedDay,
    read(): SeatFacts {
      if (!initialized || !latestHistory?.game || disposed) throw new Error('Seat facts are unavailable');
      const ordered = [...events.values()].sort((a, b) => a.publishOrder - b.publishOrder);
      return structuredClone(buildWorldProjection(latestHistory, ordered, binding.seat, revision()));
    },
    accept,
    dispose(): void {
      if (disposed) return;
      disposed = true;
      unsubscribe?.();
      events.clear();
      latestHistory = undefined;
    },
  };
}
