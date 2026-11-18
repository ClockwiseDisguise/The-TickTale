import type { PlayerDecisionIntent, PlayerQuestion } from './types.js';
import { boolean, integer, keys, member, object, text, unique } from './validation.js';

export function prepareQuestion(question: PlayerQuestion): PlayerQuestion {
  const base = { id: text(question.id, 200), prompt: text(question.prompt) };
  const optional = 'allowSkip' in question && question.allowSkip !== undefined ? { allowSkip: boolean(question.allowSkip) } : {};
  switch (question.kind) {
    case 'choosePlayers': {
      const candidates = unique(question.candidates).map(seat => integer(seat));
      const min = integer(question.min, 0), max = integer(question.max, 0);
      if (min > max || max > candidates.length) throw new Error('选择数与候选范围不一致');
      return { ...base, ...optional, kind: question.kind, candidates, min, max };
    }
    case 'chooseRole': {
      const candidates = unique(question.candidates).map(id => text(id, 100));
      if (!candidates.length && !optional.allowSkip) throw new Error('强制选择需要候选角色');
      return { ...base, ...optional, kind: question.kind, candidates };
    }
    case 'chooseAlignment': {
      const candidates = unique(question.candidates).map(value => member(value, ['good', 'evil'] as const));
      if (!candidates.length && !optional.allowSkip) throw new Error('强制选择需要候选阵营');
      return { ...base, ...optional, kind: question.kind, candidates };
    }
    case 'nominate': return { ...base, kind: question.kind, candidates: unique(question.candidates).map(seat => integer(seat)) };
    case 'vote': return { ...base, kind: question.kind, nominator: integer(question.nominator), nominee: integer(question.nominee),
      canRaise: boolean(question.canRaise), isDead: boolean(question.isDead), deadVoteAvailable: boolean(question.deadVoteAvailable),
      ...(question.focusEvidenceIds === undefined ? {} : { focusEvidenceIds: unique(question.focusEvidenceIds).map(id => text(id, Infinity)) }) };
    case 'ability': {
      const options = question.options.map(option => ({ id: text(option.id, 200), description: text(option.description) }));
      unique(options.map(option => option.id));
      if (!options.length && !optional.allowSkip) throw new Error('强制行动需要可用选项');
      return { ...base, ...optional, kind: question.kind, options };
    }
    case 'confirm': return { ...base, kind: question.kind };
    default: throw new Error('未知玩家问题');
  }
}

export function parseDecision(answer: unknown, question: PlayerQuestion): PlayerDecisionIntent {
  const row = object(answer);
  if (row.kind === 'skip' && (question.kind === 'nominate' || ('allowSkip' in question && question.allowSkip))) {
    keys(row, ['kind']); return { kind: 'skip' };
  }
  if (row.kind !== question.kind) throw new Error('答案种类与问题不匹配');
  switch (question.kind) {
    case 'choosePlayers': {
      keys(row, ['kind', 'seats']);
      if (!Array.isArray(row.seats)) throw new Error('需要座位数组');
      const seats = unique(row.seats).map(seat => member(seat, question.candidates));
      if (seats.length < question.min || seats.length > question.max) throw new Error('目标数量不符合约束');
      return { kind: 'choosePlayers', seats };
    }
    case 'chooseRole': keys(row, ['kind', 'roleId']); return { kind: 'chooseRole', roleId: member(row.roleId, question.candidates) };
    case 'chooseAlignment': keys(row, ['kind', 'alignment']); return { kind: 'chooseAlignment', alignment: member(row.alignment, question.candidates) };
    case 'nominate': keys(row, ['kind', 'targetSeat']); return { kind: 'nominate', targetSeat: member(row.targetSeat, question.candidates) };
    case 'vote': {
      keys(row, ['kind', 'raised', 'useDeadVote']);
      const raised = boolean(row.raised), useDeadVote = boolean(row.useDeadVote);
      if ((raised && !question.canRaise) || (useDeadVote && (!raised || !question.isDead || !question.deadVoteAvailable))
        || (raised && question.isDead && !useDeadVote)) throw new Error('举手或死亡票不符合当前资格');
      return { kind: 'vote', raised, useDeadVote };
    }
    case 'ability': keys(row, ['kind', 'optionId']); return { kind: 'ability', optionId: member(row.optionId, question.options.map(option => option.id)) };
    case 'confirm': keys(row, ['kind']); return { kind: 'confirm' };
  }
}

function decisionShape(question: Exclude<PlayerQuestion, { kind: 'vote' }>) {
  switch (question.kind) {
    case 'choosePlayers': return { kind: question.kind, seats: 'task.candidates 中不重复的整数数组，长度在 task.min 和 task.max 之间' };
    case 'chooseRole': return question.candidates.length ? { kind: question.kind, roleId: 'task.candidates 中的角色 ID 字符串' } : undefined;
    case 'chooseAlignment': return question.candidates.length ? { kind: question.kind, alignment: 'task.candidates 中的阵营字符串' } : undefined;
    case 'nominate': return question.candidates.length ? { kind: question.kind, targetSeat: 'task.candidates 中的整数座位号' } : undefined;
    case 'ability': return question.options.length ? { kind: question.kind, optionId: 'task.options 中的 id 字符串' } : undefined;
    case 'confirm': return { kind: question.kind };
  }
}

export function decisionContract(question: PlayerQuestion) {
  if (question.kind === 'vote') {
    const lower = { kind: 'vote', raised: false, useDeadVote: false };
    const raise = { kind: 'vote', raised: true, useDeadVote: question.isDead };
    return { alternatives: question.canRaise && (!question.isDead || question.deadVoteAvailable) ? [raise, lower] : [lower] };
  }
  const shape = decisionShape(question);
  const alternatives: unknown[] = shape === undefined ? [] : [shape];
  if (question.kind === 'nominate' || ('allowSkip' in question && question.allowSkip === true)) alternatives.push({ kind: 'skip' });
  return { alternatives };
}
