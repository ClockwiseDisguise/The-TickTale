import {
  bluffExitMethods, bluffReasons, bluffStages, disclosureModes, moodIntensities, moodKinds, seatLeans, strategyStances, voteIntents,
  type PlayerActionRecord, type PlayerBluff, type PlayerChatSpeaker, type PlayerContext, type PlayerInformation, type PlayerLogEntry, type PlayerSelf, type PlayerState,
  type PlayerTask, type SeatBoardEntry,
} from './types.js';
import { array, boolean, integer, member, text, unique } from './validation.js';
import { validPlayerCountRange } from '@ticktale/core';

const phases = ['setup', 'night', 'day'] as const;
const dayStages = ['chat', 'nominations', 'accepting', 'debate', 'vote', 'execution', 'complete'] as const;

function snapshotSelf(self: PlayerSelf): PlayerSelf {
  const { pendingNomination, voting, butlerVote } = self;
  const seat = integer(self.seat);
  const table = self.table.map(row => ({ seat: integer(row.seat), name: text(row.name), alive: boolean(row.alive) }));
  unique(table.map(row => row.seat));
  if (!table.some(row => row.seat === seat)) throw new Error('玩家和座位不匹配');
  return {
    seat, name: text(self.name), role: self.role === null ? null : text(self.role),
    alignment: member(self.alignment, ['good', 'evil', null] as const), alive: boolean(self.alive),
    day: integer(self.day, 0), phase: member(self.phase, phases),
    ...(self.dayStage === undefined ? {} : { dayStage: member(self.dayStage, dayStages) }),
    table,
    ...(self.tallyConcealed ? {tallyConcealed: true} : {}),
    ...(self.dayPolicy ? {dayPolicy: {
      allowWhileDead: boolean(self.dayPolicy.allowWhileDead), consumeDeadVote: boolean(self.dayPolicy.consumeDeadVote),
      maxVotesPerNomination: integer(self.dayPolicy.maxVotesPerNomination, 0), maxNominationsPerDay: integer(self.dayPolicy.maxNominationsPerDay, 0),
      ...(self.dayPolicy.maxNominationsPerGame === undefined ? {} : {maxNominationsPerGame: integer(self.dayPolicy.maxNominationsPerGame, 0)}),
    }} : {}),
    ...(pendingNomination === undefined ? {} : { pendingNomination: {
      nominator: integer(pendingNomination.nominator), nominee: integer(pendingNomination.nominee),
    } }),
    ...(voting === undefined ? {} : { voting: {
      nominator: integer(voting.nominator), nominee: integer(voting.nominee),
      ...(voting.visibility === undefined ? {} : {visibility: member(voting.visibility, ['public', 'blind'] as const)}),
      ...(voting.threshold === undefined ? {} : { threshold: integer(voting.threshold, 0) }),
      ...(voting.pendingExecution === undefined ? {} : { pendingExecution: voting.pendingExecution === null ? null : integer(voting.pendingExecution) }),
      ...(voting.highestVotes === undefined ? {} : { highestVotes: voting.highestVotes === null ? null : integer(voting.highestVotes, 0) }),
      ...(voting.votesToLead === undefined ? {} : { votesToLead: integer(voting.votesToLead, 0) }),
      ...(voting.order === undefined ? {} : { order: snapshotSeats(voting.order) }),
      ...(voting.cursor === undefined ? {} : { cursor: integer(voting.cursor, 0) }),
      ...(voting.myOrderIndex === undefined ? {} : { myOrderIndex: integer(voting.myOrderIndex, 0) }),
      ...(voting.confirmedYesVotes === undefined ? {} : { confirmedYesVotes: integer(voting.confirmedYesVotes, 0) }),
      ...(voting.remainingVotersAfterMe === undefined ? {} : { remainingVotersAfterMe: integer(voting.remainingVotersAfterMe, 0) }),
      ...(voting.ballots === undefined ? {} : { ballots: voting.ballots.map(ballot => ({
        seat: integer(ballot.seat), raised: boolean(ballot.raised),
        ...(ballot.votes === undefined ? {} : {votes: integer(ballot.votes, 0)}),
        ...(ballot.counted === undefined ? {} : { counted: boolean(ballot.counted) }),
      })) }),
    } }),
    ...(butlerVote === undefined ? {} : { butlerVote: {
      master: butlerVote.master === null ? null : integer(butlerVote.master), unlocked: boolean(butlerVote.unlocked),
    } }),
    ...(self.deadVoteAvailable === undefined ? {} : { deadVoteAvailable: boolean(self.deadVoteAvailable) }),
    ...(self.remaining === undefined ? {} : { remaining: member(self.remaining, [0, 1] as const) }),
  };
}

function snapshotRecord(row: PlayerInformation): PlayerInformation {
  return { id: text(row.id), day: integer(row.day, 0), phase: member(row.phase, phases), text: text(row.text) };
}

function snapshotSeats(seats: readonly number[]): number[] {
  const result = array(seats, seat => integer(seat));
  unique(result);
  return result;
}

function snapshotInformation(row: PlayerInformation): PlayerInformation {
  const recognition = row.recognition;
  return { ...snapshotRecord(row),
    ...(row.roleInPlay === undefined ? {} : { roleInPlay: text(row.roleInPlay) }),
    ...(recognition === undefined ? {} : { recognition: 'demons' in recognition ? {
      audience: member(recognition.audience, ['demon', 'minions'] as const),
      demons: snapshotSeats(recognition.demons), minions: snapshotSeats(recognition.minions),
    } : { demon: integer(recognition.demon), minions: snapshotSeats(recognition.minions) } }),
  };
}

function snapshotAction(row: PlayerActionRecord): PlayerActionRecord {
  return { ...snapshotRecord(row),
    ...(row.targetSeats === undefined ? {} : { targetSeats: snapshotSeats(row.targetSeats) }),
    ...(row.abilityRole === undefined ? {} : { abilityRole: text(row.abilityRole) }),
  };
}

function snapshotSpeaker(speaker: PlayerChatSpeaker): PlayerChatSpeaker {
  if (typeof speaker === 'number') return integer(speaker);
  return { kind: member(speaker.kind, ['storyteller', 'spectator'] as const), id: text(speaker.id), name: text(speaker.name) };
}

function snapshotLog(row: PlayerLogEntry): PlayerLogEntry {
  const record = snapshotRecord(row);
  if (row.kind === 'chat') {
    return { ...record, kind: 'chat', from: snapshotSpeaker(row.from),
      ...(row.channel === undefined ? {} : { channel: member(row.channel, ['evil'] as const) }),
      ...(row.to === undefined ? {} : { to: snapshotSpeaker(row.to) }) };
  }
  return { ...record, kind: member(row.kind, ['public', 'death'] as const) };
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

function snapshotBoard(board: Readonly<Record<string, SeatBoardEntry>> | undefined): Readonly<Record<string, SeatBoardEntry>> | undefined {
  if (board === undefined) return undefined;
  const copy: Record<string, SeatBoardEntry> = {};
  for (const [seatKey, entry] of Object.entries(board)) {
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
  const board = snapshotBoard(memory.board);
  return {
    memory: { notebook: text(memory.notebook), ...(board === undefined ? {} : { board }) },
    strategy: {
      bluff: strategy.bluff === null ? null : snapshotBluff(strategy.bluff),
      stance: member(strategy.stance, strategyStances), disclose: member(strategy.disclose, disclosureModes),
      push: strategy.push === null ? null : { target: integer(strategy.push.target) }, note: text(strategy.note),
    },
    persona: { cardId: text(persona.cardId), mood: {
      kind: member(persona.mood.kind, moodKinds), intensity: member(persona.mood.intensity, moodIntensities),
    } },
  };
}

/** Copy the seven authorized blocks without modifying accepted state, text, or history order. */
export function snapshotPlayerContext(input: PlayerContext): PlayerContext {
  return {
    self: snapshotSelf(input.self),
    information: input.information.map(snapshotInformation),
    actions: input.actions.map(snapshotAction),
    log: input.log.map(snapshotLog),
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
      if (task.channel === 'direct') return { ...instruction, kind: task.kind, channel: 'direct', trigger, to: snapshotSpeaker(task.to) };
      return { ...instruction, kind: task.kind, channel: member(task.channel, ['public', 'evil'] as const), trigger };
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
      return { ...instruction, kind: task.kind, candidates: array(task.candidates, seat => integer(seat)) };
    case 'teamGuess':
      return { ...instruction, kind: task.kind, candidates: snapshotSeats(task.candidates), allowSkip: member(task.allowSkip, [true] as const) };
    case 'vote':
      return { ...instruction, kind: task.kind, nominator: integer(task.nominator), nominee: integer(task.nominee),
        ...(task.maxVotes === undefined ? {} : {maxVotes: integer(task.maxVotes, 0)}),
        ...(task.consumeDeadVote === undefined ? {} : {consumeDeadVote: boolean(task.consumeDeadVote)}),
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
