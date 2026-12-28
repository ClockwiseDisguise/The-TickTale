import {
  bluffExitMethods, bluffReasons, bluffStages, disclosureModes, seatLeans, strategyStances, voteIntents,
  type ActiveCourtView, type BoardSeatFacts, type DayCourtOutcome, type DayCourtRound, type DayCourtView,
  type DeathRecord, type FormalRecognition, type PlayerActionRecord, type PlayerBluff, type PlayerChatSpeaker,
  type PlayerContext, type PlayerInformation, type PlayerState, type PlayerTask, type PrivateChatEntry,
  type PublicChatEntry, type PublicLedger, type PublicLedgerDay, type SelfAnchor, type SubjectiveSeatNote,
  type YesterdayNominationSummary,
} from './types.js';
import { array, boolean, integer, member, text, unique } from './validation.js';
import { STORYTELLER_SEAT, validPlayerCountRange } from '@ticktale/core';

const phases = ['setup', 'night', 'day'] as const;
const dayStages = ['chat', 'nominations', 'accepting', 'debate', 'vote', 'execution', 'complete'] as const;
const deathCauses = ['night', 'execution', 'ability'] as const;
const courtOutcomes: readonly DayCourtOutcome[] = ['on_block', 'tied', 'failed', 'invalidated', 'immediate_execution'];
const executionVias = ['vote', 'virgin', 'ability'] as const;
const nominationTarget = (value: unknown) => integer(value, STORYTELLER_SEAT);

function snapshotSeats(seats: readonly number[]): number[] {
  const result = array(seats, seat => integer(seat));
  unique(result);
  return result;
}

function snapshotDeath(death: DeathRecord): DeathRecord {
  return {
    day: integer(death.day, 0),
    phase: member(death.phase, ['night', 'day'] as const),
    cause: member(death.cause, deathCauses),
  };
}

function snapshotRecognition(recognition: FormalRecognition): FormalRecognition {
  return 'demons' in recognition ? {
    audience: member(recognition.audience, ['demon', 'minions'] as const),
    demons: snapshotSeats(recognition.demons),
    minions: snapshotSeats(recognition.minions),
  } : {
    demon: integer(recognition.demon),
    minions: snapshotSeats(recognition.minions),
  };
}

function snapshotSelf(self: SelfAnchor, board: readonly BoardSeatFacts[]): SelfAnchor {
  const seat = integer(self.seat);
  if (!board.some(row => row.seat === seat)) throw new Error('玩家和座位不匹配');
  return {
    seat,
    name: text(self.name),
    role: self.role === null ? null : text(self.role),
    ...(self.roleName === undefined ? {} : { roleName: self.roleName === null ? null : text(self.roleName) }),
    alignment: member(self.alignment, ['good', 'evil', null] as const),
    alive: boolean(self.alive),
    deadVoteAvailable: boolean(self.deadVoteAvailable),
    ...(self.diedOn === undefined ? {} : { diedOn: snapshotDeath(self.diedOn) }),
    ...(self.recognition === undefined ? {} : { recognition: snapshotRecognition(self.recognition) }),
    ...(self.madnessConstraint === undefined ? {} : { madnessConstraint: text(self.madnessConstraint) }),
    ...(self.remaining === undefined ? {} : { remaining: member(self.remaining, [0, 1] as const) }),
  };
}

function snapshotBoardSeat(row: BoardSeatFacts): BoardSeatFacts {
  return {
    seat: integer(row.seat),
    name: text(row.name),
    ...(row.isSelf ? { isSelf: true as const } : {}),
    alive: boolean(row.alive),
    deadVoteUsed: boolean(row.deadVoteUsed),
    ...(row.diedOn === undefined ? {} : { diedOn: snapshotDeath(row.diedOn) }),
    ...(row.revivedOnDay === undefined ? {} : { revivedOnDay: integer(row.revivedOnDay, 0) }),
    nominatedToday: boolean(row.nominatedToday),
    wasNominatedToday: boolean(row.wasNominatedToday),
    ...(row.publicFlags === undefined ? {} : { publicFlags: array(row.publicFlags, text) }),
  };
}

function snapshotRound(round: DayCourtRound): DayCourtRound {
  return {
    index: integer(round.index, 1),
    nominator: integer(round.nominator),
    nominee: nominationTarget(round.nominee),
    // A settlement hook may count a raised hand as a negative vote.
    votes: integer(round.votes, Number.MIN_SAFE_INTEGER),
    threshold: integer(round.threshold, 0),
    ...(round.yesVoters === undefined ? {} : { yesVoters: snapshotSeats(round.yesVoters) }),
    outcome: member(round.outcome, courtOutcomes),
  };
}

function snapshotActiveCourt(active: ActiveCourtView): ActiveCourtView {
  return {
    mode: member(active.mode, ['debate', 'vote'] as const),
    nominator: integer(active.nominator),
    nominee: nominationTarget(active.nominee),
    ...(active.visibility === undefined ? {} : { visibility: member(active.visibility, ['blind', 'public'] as const) }),
    ...(active.order === undefined ? {} : { order: snapshotSeats(active.order) }),
    ...(active.cursor === undefined ? {} : { cursor: integer(active.cursor, 0) }),
    ...(active.myOrderIndex === undefined ? {} : { myOrderIndex: integer(active.myOrderIndex, 0) }),
    ...(active.confirmedYesVotes === undefined ? {} : { confirmedYesVotes: integer(active.confirmedYesVotes, 0) }),
    ...(active.remainingVotersAfterMe === undefined ? {} : { remainingVotersAfterMe: integer(active.remainingVotersAfterMe, 0) }),
    ...(active.yesVotersSoFar === undefined ? {} : { yesVotersSoFar: snapshotSeats(active.yesVotersSoFar) }),
  };
}

function snapshotDayCourt(court: DayCourtView): DayCourtView {
  return {
    day: integer(court.day, 0),
    stage: member(court.stage, dayStages),
    aliveCount: integer(court.aliveCount, 0),
    voteThreshold: integer(court.voteThreshold, 0),
    onBlock: court.onBlock === null ? null : nominationTarget(court.onBlock),
    highestVotesToBeat: court.highestVotesToBeat === null ? null : integer(court.highestVotesToBeat, 0),
    votesNeededToLead: integer(court.votesNeededToLead, 0),
    executedToday: court.executedToday === null ? null : nominationTarget(court.executedToday),
    ...(court.tallyConcealed ? { tallyConcealed: true as const } : {}),
    ...(court.active === undefined ? {} : { active: snapshotActiveCourt(court.active) }),
    rounds: court.rounds.map(snapshotRound),
  };
}

function snapshotYesterdayNomination(row: YesterdayNominationSummary): YesterdayNominationSummary {
  return {
    nominator: integer(row.nominator),
    nominee: nominationTarget(row.nominee),
    votes: integer(row.votes, Number.MIN_SAFE_INTEGER),
    ...(row.yesVoters === undefined ? {} : { yesVoters: snapshotSeats(row.yesVoters) }),
    outcome: member(row.outcome, courtOutcomes),
  };
}

function snapshotLedgerDay(row: PublicLedgerDay): PublicLedgerDay {
  return {
    day: integer(row.day, 0),
    nightDeaths: snapshotSeats(row.nightDeaths),
    ...(row.revivals === undefined ? {} : { revivals: snapshotSeats(row.revivals) }),
    ...(row.executed === undefined ? {} : {
      executed: {
        seat: nominationTarget(row.executed.seat),
        died: boolean(row.executed.died),
        ...(row.executed.via === undefined ? {} : { via: member(row.executed.via, executionVias) }),
      },
    }),
    ...(row.publicEvents === undefined ? {} : { publicEvents: array(row.publicEvents, text) }),
  };
}

function snapshotPublicLedger(ledger: PublicLedger): PublicLedger {
  return {
    ...(ledger.yesterdayNominations === undefined ? {} : {
      yesterdayNominations: ledger.yesterdayNominations.map(snapshotYesterdayNomination),
    }),
    days: ledger.days.map(snapshotLedgerDay),
  };
}

function snapshotRecord(row: PlayerInformation): PlayerInformation {
  return { id: text(row.id), day: integer(row.day, 0), phase: member(row.phase, phases), text: text(row.text) };
}

function snapshotInformation(row: PlayerInformation): PlayerInformation {
  return {
    ...snapshotRecord(row),
    ...(row.roleInPlay === undefined ? {} : { roleInPlay: text(row.roleInPlay) }),
    ...(row.recognition === undefined ? {} : { recognition: snapshotRecognition(row.recognition) }),
  };
}

function snapshotAction(row: PlayerActionRecord): PlayerActionRecord {
  return {
    ...snapshotRecord(row),
    ...(row.targetSeats === undefined ? {} : { targetSeats: snapshotSeats(row.targetSeats) }),
    ...(row.abilityRole === undefined ? {} : { abilityRole: text(row.abilityRole) }),
  };
}

function snapshotSpeaker(speaker: PlayerChatSpeaker): PlayerChatSpeaker {
  if (typeof speaker === 'number') return integer(speaker);
  return { kind: member(speaker.kind, ['storyteller', 'spectator'] as const), id: text(speaker.id), name: text(speaker.name) };
}

function snapshotPublicChat(row: PublicChatEntry): PublicChatEntry {
  return {
    id: text(row.id),
    day: integer(row.day, 0),
    phase: member(row.phase, phases),
    from: snapshotSpeaker(row.from),
    text: text(row.text),
  };
}

function snapshotPrivateChat(row: PrivateChatEntry): PrivateChatEntry {
  return {
    id: text(row.id),
    day: integer(row.day, 0),
    phase: member(row.phase, phases),
    channel: member(row.channel, ['direct', 'evil'] as const),
    from: snapshotSpeaker(row.from),
    ...(row.to === undefined ? {} : { to: snapshotSpeaker(row.to) }),
    text: text(row.text),
  };
}

function snapshotBluff(bluff: PlayerBluff): PlayerBluff {
  const { exit } = bluff;
  return {
    roleId: text(bluff.roleId), why: member(bluff.why, bluffReasons), stage: member(bluff.stage, bluffStages),
    ...(bluff.reading === undefined ? {} : { reading: text(bluff.reading) }),
    ...(exit === undefined ? {} : { exit: {
      ...(exit.when === undefined ? {} : { when: text(exit.when) }),
      ...(exit.line === undefined ? {} : { line: text(exit.line) }),
      ...(exit.how === undefined ? {} : { how: member(exit.how, bluffExitMethods) }),
    } }),
  };
}

function snapshotReads(reads: Readonly<Record<string, SubjectiveSeatNote>>): Readonly<Record<string, SubjectiveSeatNote>> {
  const copy: Record<string, SubjectiveSeatNote> = {};
  for (const [seatKey, entry] of Object.entries(reads)) {
    copy[seatKey] = {
      ...(entry.claim === undefined ? {} : { claim: text(entry.claim) }),
      ...(entry.info === undefined ? {} : { info: text(entry.info) }),
      ...(entry.lean === undefined ? {} : { lean: member(entry.lean, seatLeans) }),
      ...(entry.vote === undefined ? {} : { vote: member(entry.vote, voteIntents) }),
      ...(entry.note === undefined ? {} : { note: text(entry.note) }),
    };
  }
  return copy;
}

function snapshotState({ memory, strategy, persona }: PlayerState): PlayerState {
  return {
    memory: { thesis: text(memory.thesis), reads: snapshotReads(memory.reads) },
    strategy: {
      bluff: strategy.bluff === null ? null : snapshotBluff(strategy.bluff),
      stance: member(strategy.stance, strategyStances),
      disclose: member(strategy.disclose, disclosureModes),
      push: strategy.push === null ? null : {
        target: integer(strategy.push.target),
        ...(strategy.push.day === undefined ? {} : { day: integer(strategy.push.day, 0) }),
        ...(strategy.push.reason === undefined ? {} : { reason: text(strategy.push.reason) }),
      },
      whisperIntent: strategy.whisperIntent === null ? null : {
        target: integer(strategy.whisperIntent.target),
        topic: text(strategy.whisperIntent.topic),
        ...(strategy.whisperIntent.day === undefined ? {} : { day: integer(strategy.whisperIntent.day, 0) }),
      },
      note: text(strategy.note),
    },
    persona: { cardId: text(persona.cardId) },
  };
}

/** Copy the authorized context blocks without modifying accepted state, text, or history order. */
export function snapshotPlayerContext(input: PlayerContext): PlayerContext {
  const board = input.board.map(snapshotBoardSeat);
  unique(board.map(row => row.seat));
  return {
    day: integer(input.day, 0),
    phase: member(input.phase, phases),
    ...(input.dayStage === undefined ? {} : { dayStage: member(input.dayStage, dayStages) }),
    ...(input.dayPolicy ? {
      dayPolicy: {
        allowWhileDead: boolean(input.dayPolicy.allowWhileDead),
        consumeDeadVote: boolean(input.dayPolicy.consumeDeadVote),
        maxVotesPerNomination: integer(input.dayPolicy.maxVotesPerNomination, 0),
        maxNominationsPerDay: integer(input.dayPolicy.maxNominationsPerDay, 0),
        ...(input.dayPolicy.maxNominationsPerGame === undefined ? {} : {
          maxNominationsPerGame: integer(input.dayPolicy.maxNominationsPerGame, 0),
        }),
      },
    } : {}),
    ...(input.butlerVote === undefined ? {} : {
      butlerVote: {
        master: input.butlerVote.master === null ? null : integer(input.butlerVote.master),
        unlocked: boolean(input.butlerVote.unlocked),
      },
    }),
    self: snapshotSelf(input.self, board),
    board,
    ...(input.dayCourt === undefined ? {} : { dayCourt: snapshotDayCourt(input.dayCourt) }),
    publicLedger: snapshotPublicLedger(input.publicLedger),
    publicChat: input.publicChat.map(snapshotPublicChat),
    ...(input.currentCourtSpeeches === undefined ? {} : {
      currentCourtSpeeches: input.currentCourtSpeeches.map(snapshotPublicChat),
    }),
    privateChat: input.privateChat.map(snapshotPrivateChat),
    information: input.information.map(snapshotInformation),
    actions: input.actions.map(snapshotAction),
    ...snapshotState(input),
  };
}

/** Detach the formal task from host metadata and caller-owned references. */
export function snapshotPlayerTask(task: PlayerTask): PlayerTask {
  const instruction = task.prompt === undefined ? {} : { prompt: text(task.prompt) };
  const origin = (task.kind === 'choosePlayers' || task.kind === 'chooseRole') && task.grantedByOther !== undefined
    ? { grantedByOther: member(task.grantedByOther, [true] as const) } : {};
  switch (task.kind) {
    case 'speech': {
      const trigger = member(task.trigger, ['opening', 'proactive', 'prosecute', 'defense', 'reply'] as const);
      const speech = { ...instruction, kind: task.kind, trigger,
        ...(task.recentAngles === undefined ? {} : { recentAngles: array(task.recentAngles, text).slice(-2) }) };
      if (task.channel === 'direct') return { ...speech, channel: 'direct', to: snapshotSpeaker(task.to) };
      return { ...speech, channel: member(task.channel, ['public', 'evil'] as const) };
    }
    case 'choosePlayers': {
      const min = integer(task.min, 0);
      const max = integer(task.max, min);
      const allowedCounts = task.allowedCounts === undefined ? undefined : array(task.allowedCounts, count => integer(count, min));
      if (!validPlayerCountRange({ min, max, allowedCounts })) throw new Error('无效的目标数量约束');
      const candidates = array(task.candidates, seat => integer(seat));
      const requiredSeats = task.requiredSeats === undefined ? undefined : array(task.requiredSeats, seat => integer(seat));
      if (requiredSeats && (requiredSeats.length > min || new Set(requiredSeats).size !== requiredSeats.length
        || requiredSeats.some(seat => !candidates.includes(seat)))) throw new Error('必选玩家与可选范围不符');
      return { ...instruction, ...origin, kind: task.kind, candidates, min, max, ...(requiredSeats && { requiredSeats }),
        ...(allowedCounts && { allowedCounts }) };
    }
    case 'chooseRole':
      return { ...instruction, ...origin, kind: task.kind, candidates: array(task.candidates, text),
        ...(task.allowSkip === undefined ? {} : { allowSkip: boolean(task.allowSkip) }) };
    case 'chooseAlignment':
      return { ...instruction, kind: task.kind, candidates: array(task.candidates, alignment => member(alignment, ['good', 'evil'] as const)) };
    case 'nominate':
      return { ...instruction, kind: task.kind, candidates: array(task.candidates, nominationTarget),
        ...(task.riskAlerts === undefined ? {} : { riskAlerts: array(task.riskAlerts, text) }),
        ...(task.nominationFallback === undefined ? {} : { nominationFallback: boolean(task.nominationFallback) }) };
    case 'teamGuess':
      return { ...instruction, kind: task.kind, candidates: snapshotSeats(task.candidates), allowSkip: member(task.allowSkip, [true] as const) };
    case 'vote':
      return { ...instruction, kind: task.kind, nominator: integer(task.nominator), nominee: nominationTarget(task.nominee),
        ...(task.riskAlerts === undefined ? {} : { riskAlerts: array(task.riskAlerts, text) }),
        ...(task.prefetched === undefined ? {} : { prefetched: boolean(task.prefetched) }),
        ...(task.maxVotes === undefined ? {} : { maxVotes: integer(task.maxVotes, 0) }),
        ...(task.consumeDeadVote === undefined ? {} : { consumeDeadVote: boolean(task.consumeDeadVote) }),
        canRaise: boolean(task.canRaise), isDead: boolean(task.isDead), deadVoteAvailable: boolean(task.deadVoteAvailable) };
    case 'ability':
      return { ...instruction, kind: task.kind, options: task.options.map(option => ({ id: text(option.id), description: text(option.description),
        ...(option.targetSeats === undefined ? {} : { targetSeats: snapshotSeats(option.targetSeats) }) })),
        ...(task.allowSkip === undefined ? {} : { allowSkip: boolean(task.allowSkip) }) };
    case 'confirm':
      return { ...instruction, kind: task.kind };
  }
  throw new Error('未知玩家任务');
}
