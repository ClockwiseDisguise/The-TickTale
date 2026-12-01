import type { PlayerActionAnswer, PlayerActionTask } from './types.js';
import { array, boolean, keys, member, object, unique } from './validation.js';
import { allowsPlayerCount } from '@ticktale/core';

type VoteTask = Extract<PlayerActionTask, { kind: 'vote' }>;
type RoleTask = Extract<PlayerActionTask, { kind: 'chooseRole' }>;

export function allowsDecisionSkip(task: PlayerActionTask): boolean {
  return task.kind === 'nominate' || (task.kind === 'ability' && task.allowSkip === true);
}

export function canRaiseVote(task: VoteTask): boolean {
  return task.canRaise && (!task.isDead || task.deadVoteAvailable);
}

export function roleChoices(task: RoleTask): readonly (string | null)[] {
  return task.allowSkip === true ? [...task.candidates, null] : task.candidates;
}

export function parseDecisionAnswer(value: unknown, task: PlayerActionTask): PlayerActionAnswer {
  const answer = object(value);
  if (answer.kind === 'skip' && allowsDecisionSkip(task)) {
    keys(answer, ['kind']);
    return { kind: 'skip' };
  }
  if (answer.kind !== task.kind) throw new Error('答案种类与任务不匹配');

  switch (task.kind) {
    case 'choosePlayers': {
      keys(answer, ['kind', 'seats']);
      const seats = array(answer.seats, seat => member(seat, task.candidates));
      unique(seats);
      if (!allowsPlayerCount(task, seats.length)) throw new Error('目标数量不符合约束');
      return { kind: 'choosePlayers', seats };
    }
    case 'chooseRole':
      keys(answer, ['kind', 'roleId']);
      return { kind: 'chooseRole', roleId: member(answer.roleId, roleChoices(task)) };
    case 'chooseAlignment':
      keys(answer, ['kind', 'alignment']);
      return { kind: 'chooseAlignment', alignment: member(answer.alignment, task.candidates) };
    case 'nominate':
      keys(answer, ['kind', 'targetSeat']);
      return { kind: 'nominate', targetSeat: member(answer.targetSeat, task.candidates) };
    case 'vote': {
      keys(answer, ['kind', 'raised', 'useDeadVote']);
      const raised = boolean(answer.raised);
      const useDeadVote = boolean(answer.useDeadVote);
      if ((raised && !canRaiseVote(task)) || useDeadVote !== (raised && task.isDead)) {
        throw new Error('举手或死亡票不符合当前资格');
      }
      return { kind: 'vote', raised, useDeadVote };
    }
    case 'ability':
      keys(answer, ['kind', 'optionId']);
      return { kind: 'ability', optionId: member(answer.optionId, task.options.map(option => option.id)) };
    case 'confirm':
      keys(answer, ['kind']);
      return { kind: 'confirm' };
  }
}
