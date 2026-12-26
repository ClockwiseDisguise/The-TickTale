import { allowsPlayerCount } from '@ticktale/core';
import { nominationMotives, type PlayerActionAnswer, type PlayerActionTask } from './types.js';
import { keys, member, object } from './validation.js';

type VoteTask = Extract<PlayerActionTask, { kind: 'vote' }>;
type RoleTask = Extract<PlayerActionTask, { kind: 'chooseRole' }>;

const skipCorrection = '，可输出 {"kind":"skip"}';

// Only fixed field paths, checked seat numbers and host-provided choices are included.
export class DecisionCandidateError extends Error {
  constructor(field: string, candidates: readonly (number | string | null)[], alternative: string) {
    super(`${field} 不合法，允许值为 ${JSON.stringify(candidates)}${alternative}`);
  }
}

function decisionCandidate<T extends string | number | null>(
  value: unknown, candidates: readonly T[], field: string, alternative = '',
): T {
  const selected = candidates.find(candidate => candidate === value);
  if (selected === undefined) throw new DecisionCandidateError(field, candidates, alternative);
  return selected;
}

function seatField(field: string, value: unknown): string {
  return typeof value === 'number' && Number.isSafeInteger(value) ? `${field} ${value}` : field;
}

export function allowsDecisionSkip(task: PlayerActionTask): boolean {
  return task.kind === 'nominate' || task.kind === 'teamGuess' || (task.kind === 'ability' && task.allowSkip === true);
}

export function canRaiseVote(task: VoteTask): boolean {
  return task.canRaise && (task.maxVotes ?? 1) > 0 && (!task.isDead || task.deadVoteAvailable || task.consumeDeadVote === false);
}

export function roleChoices(task: RoleTask): readonly (string | null)[] {
  return task.allowSkip === true ? [...task.candidates, null] : task.candidates;
}

export function parseDecisionAnswer(value: unknown, task: PlayerActionTask): PlayerActionAnswer {
  const answer = object(value);
  const canSkip = allowsDecisionSkip(task);
  if (answer.kind === 'skip' && canSkip) {
    keys(answer, ['kind']);
    return { kind: 'skip' };
  }
  if (answer.kind !== task.kind) {
    throw new Error(`kind 必须是 "${task.kind}"${canSkip ? ' 或 "skip"' : ''}`);
  }

  switch (task.kind) {
    case 'teamGuess': {
      keys(answer, ['kind', 'guesses']);
      if (!Array.isArray(answer.guesses) || answer.guesses.length < 1 || answer.guesses.length > task.candidates.length) {
        throw new Error(`guesses 必须包含 1..${task.candidates.length} 个类型猜测`);
      }
      const seen = new Set<number>();
      const guesses = Array.from(answer.guesses, (value, index) => {
        const guess = object(value);
        keys(guess, ['target', 'team']);
        const target = decisionCandidate(guess.target, task.candidates, seatField(`guesses[${index}].target`, guess.target), skipCorrection);
        if (seen.has(target)) throw new Error(`guesses 中的座位 ${target} 重复，请选择不同座位`);
        seen.add(target);
        const team = decisionCandidate(guess.team, ['minion', 'demon'] as const, `guesses[${index}].team`);
        return { target, team };
      });
      return { kind: task.kind, guesses };
    }
    case 'choosePlayers': {
      keys(answer, ['kind', 'seats']);
      if (!Array.isArray(answer.seats)) throw new Error('seats 必须是候选座位数组');
      const seats = Array.from(answer.seats, (seat, index) => decisionCandidate(seat, task.candidates, seatField(`seats[${index}]`, seat)));
      const seen = new Set<number>();
      for (const seat of seats) {
        if (seen.has(seat)) throw new Error(`seats 中的座位 ${seat} 重复，请选择不同座位`);
        seen.add(seat);
      }
      if (!allowsPlayerCount(task, seats.length)) {
        const allowedCounts = task.allowedCounts ? JSON.stringify(task.allowedCounts) : `从 ${task.min} 到 ${task.max}`;
        throw new Error(`seats 有 ${seats.length} 个座位，允许数量为 ${allowedCounts}`);
      }
      const missing = task.requiredSeats?.filter(seat => !seen.has(seat));
      if (missing?.length) throw new Error(`还须选中${missing.join('号、')}号`);
      return { kind: 'choosePlayers', seats };
    }
    case 'chooseRole':
      keys(answer, ['kind', 'roleId']);
      return { kind: 'chooseRole', roleId: decisionCandidate(answer.roleId, roleChoices(task), 'roleId') };
    case 'chooseAlignment':
      keys(answer, ['kind', 'alignment']);
      return { kind: 'chooseAlignment', alignment: decisionCandidate(answer.alignment, task.candidates, 'alignment') };
    case 'nominate': {
      keys(answer, ['kind', 'targetSeat', 'motive']);
      const targetSeat = decisionCandidate(answer.targetSeat, task.candidates, seatField('targetSeat', answer.targetSeat), skipCorrection);
      const motive = answer.motive === undefined ? undefined : member(answer.motive, nominationMotives);
      return { kind: 'nominate', targetSeat, ...(motive === undefined ? {} : { motive }) };
    }
    case 'vote': {
      keys(answer, ['kind', 'raised', 'useDeadVote', 'votes']);
      const votes = answer.votes;
      if (votes !== undefined && (typeof votes !== 'number' || !Number.isSafeInteger(votes) || votes < 0 || votes > (task.maxVotes ?? 1))) {
        throw new Error(`votes 必须是 0 到 ${task.maxVotes ?? 1} 之间的整数`);
      }
      const raised = votes === undefined || answer.raised !== undefined ? answer.raised : votes > 0;
      const useDeadVote = votes !== undefined && answer.useDeadVote === undefined ? false : answer.useDeadVote;
      if (typeof raised !== 'boolean') throw new Error('raised 必须是布尔值');
      if (typeof useDeadVote !== 'boolean') throw new Error('useDeadVote 必须是布尔值');
      const canRaise = canRaiseVote(task);
      const needsConsent = task.isDead && task.consumeDeadVote !== false;
      if ((raised && !canRaise) || useDeadVote !== (raised && needsConsent) || (votes !== undefined && raised !== (votes > 0))) {
        const lowered = 'raised=false、useDeadVote=false';
        const allowed = canRaise ? `${lowered} 或 raised=true、useDeadVote=${needsConsent}` : lowered;
        throw new Error(`raised=${raised}、useDeadVote=${useDeadVote} 不符合资格，允许 ${allowed}`);
      }
      return { kind: 'vote', raised, useDeadVote, ...(votes === undefined ? {} : {votes}) };
    }
    case 'ability': {
      keys(answer, ['kind', 'optionId']);
      const optionId = decisionCandidate(answer.optionId, task.options.map(option => option.id), 'optionId', canSkip ? skipCorrection : '');
      return { kind: 'ability', optionId };
    }
    case 'confirm':
      keys(answer, ['kind']);
      return { kind: 'confirm' };
  }
}
