import { maxSpeechBubbles, maxSpeechCodePoints, parseSpeechAnswer, visibleSpeechPattern } from './chat.js';
import { allowsDecisionSkip, canRaiseVote, parseDecisionAnswer, roleChoices } from './decision.js';
import { parseStatePatch } from './state.js';
import {
  bluffExitMethods, bluffReasons, bluffStages, disclosureModes, nominationMotives, seatLeans, voteIntents,
  type PlayerActionAnswer, type PlayerActionTask, type PlayerState, type PlayerTask, type SpeechAnswer,
  type StateScope, strategyStances, type TurnOutput,
} from './types.js';
import { keys, object } from './validation.js';

export const turnContractOutline = [
  '只输出 {"update":{…},"answer":{…}}，两键必填，所有对象禁止额外键。update 各项可省略，无变化用 {}。',
  `座位号取自 board，角色 ID 取自 scriptRolesIndex 冒号前。contract.allowMemory 为 true 时才可写 memory:{thesis?:第一人称简短主线推理,reads?:{"他席座号":{claim?:字符串,info?:字符串,lean?:${seatLeans.join('|')},vote?:${voteIntents.join('|')},note?:短评}|null}}（reads 禁止写自身座号，按座号与字段增量合并）。`,
  `strategy 可含 stance（${strategyStances.join('|')}）、disclose（${disclosureModes.join('|')}）、push（null 或 {target:座位号,day?:天,reason?:短因}）、whisperIntent（null 或 {target:他席座号,topic:私聊目的,day?:天}）、note（字符串）、bluff。`,
  `bluff 为 null 或对象。新建或更换伪装必填 roleId、why（${bluffReasons.join('|')}）、stage（${bluffStages.join('|')}）；延续 contract.priorBluffRole 可局部更新。`,
  `bluff 可选 reading（字符串或 null）、exit（null 或对象，可含 when、line 字符串及 how：${bluffExitMethods.join('|')}）。`,
  'answer 选用 contract.answer.oneOf 中的一种形状。单值字段列出候选数组时只取其中一项。say、mentions、seats、guesses 返回数组。',
  `say 每条为非空单行 NFC 可见字符串，最多 ${maxSpeechCodePoints} 个 Unicode 码点，无首尾空白、控制字符或不可见格式字符。`,
].join('\n');

export function parseTurnOutput(
  value: unknown, task: PlayerTask, state: PlayerState, scope: StateScope,
): TurnOutput<SpeechAnswer | PlayerActionAnswer> {
  const row = object(value);
  keys(row, ['update', 'answer']);
  if (task.kind !== 'speech' && Object.hasOwn(object(row.update), 'memory')) {
    throw new Error('行动任务不可更新 memory');
  }
  return {
    update: parseStatePatch(row.update, state, scope),
    answer: task.kind === 'speech' ? parseSpeechAnswer(row.answer, {
      maxBubbles: scope.maxBubbles, mentionSeats: task.channel === 'public' ? scope.seats : undefined,
    }) : parseDecisionAnswer(row.answer, task),
  };
}

type JsonValue = string | number | boolean | null | readonly JsonValue[] | { readonly [key: string]: JsonValue };
type JsonSchema = boolean | { readonly [keyword: string]: JsonValue };
type Properties = Readonly<Record<string, JsonSchema>>;

function shape<P extends Properties>(properties: P, required: readonly (keyof P & string)[] = []) {
  return {
    type: 'object', properties, additionalProperties: false,
    ...(required.length > 0 ? { required } : {}),
  } as const;
}

function choice(values: readonly (string | number | null)[]): JsonSchema {
  return values.length === 0 ? false : { enum: [...new Set(values)] };
}

function alternatives(...variants: readonly JsonSchema[]): JsonSchema {
  const allowed = variants.filter(variant => variant !== false);
  if (allowed.length === 0) return false;
  return allowed.length === 1 ? allowed[0]! : { oneOf: allowed };
}

const stringSchema = { type: 'string' } as const;
const intSchema = { type: 'integer', minimum: 0 } as const;
const seatSchema = { $ref: '#/$defs/seat' } as const;
const roleIdSchema = { $ref: '#/$defs/roleId' } as const;
const nullSchema = { type: 'null' } as const;

function patchSchema(state: PlayerState, roleIds: readonly string[], scope: StateScope, allowMemory: boolean) {
  const priorRole = state.strategy.bluff?.roleId;
  const peers = scope.seats.filter(seat => seat !== scope.selfSeat);
  const bluffFields = {
    why: choice(bluffReasons), stage: choice(bluffStages), reading: alternatives(nullSchema, stringSchema),
    exit: alternatives(nullSchema, shape({ when: stringSchema, line: stringSchema, how: choice(bluffExitMethods) })),
  };
  const replacementRole = priorRole === undefined ? roleIdSchema : { ...roleIdSchema, not: { const: priorRole } };
  const replacement = roleIds.some(role => role !== priorRole) ? shape({
    roleId: replacementRole, ...bluffFields,
  }, ['roleId', 'why', 'stage']) : false;
  const sameRole = priorRole === undefined ? false : shape({
    roleId: roleIds.includes(priorRole) ? { const: priorRole } : false, ...bluffFields,
  });

  const strategy = shape({
    bluff: alternatives(nullSchema, sameRole, replacement),
    stance: choice(strategyStances),
    disclose: choice(disclosureModes),
    push: alternatives(nullSchema, shape({ target: seatSchema, day: intSchema, reason: stringSchema }, ['target'])),
    whisperIntent: alternatives(nullSchema, shape({
      target: choice(peers), topic: { ...stringSchema, pattern: '\\S' }, day: intSchema,
    }, ['target', 'topic'])),
    note: stringSchema,
  });
  const readEntry = alternatives(nullSchema, shape({
    claim: stringSchema, info: stringSchema, lean: choice(seatLeans), vote: choice(voteIntents), note: stringSchema,
  }));
  const readsSchema = { type: 'object', propertyNames: choice(peers.map(String)), additionalProperties: readEntry } as const;
  return shape({ ...(allowMemory ? { memory: shape({ thesis: stringSchema, reads: readsSchema }) } : {}), strategy });
}

function actionShape(kind: PlayerActionAnswer['kind'], fields: Properties = {}, requiredFields?: readonly string[]): JsonSchema {
  const properties: Properties = { kind: { const: kind }, ...fields };
  return shape(properties, requiredFields ?? Object.keys(properties));
}

function actionSchema(task: PlayerActionTask): JsonSchema {
  switch (task.kind) {
    case 'teamGuess':
      return alternatives(task.candidates.length > 0 && actionShape(task.kind, {
        guesses: {
          type: 'array', minItems: 1, maxItems: task.candidates.length, uniqueItems: true,
          items: shape({ target: choice(task.candidates), team: choice(['minion', 'demon']) }, ['target', 'team']),
          allOf: task.candidates.map(target => ({ contains: shape({ target: { const: target }, team: choice(['minion', 'demon']) }, ['target']), minContains: 0, maxContains: 1 })),
        },
      }), actionShape('skip'));
    case 'choosePlayers':
      return actionShape(task.kind, {
        seats: {
          type: 'array', items: choice(task.candidates), minItems: task.min, maxItems: task.max, uniqueItems: true,
          ...(task.requiredSeats?.length && { allOf: task.requiredSeats.map(seat => ({ contains: { const: seat } })) }),
          ...(task.allowedCounts && { anyOf: task.allowedCounts.map(count => ({ minItems: count, maxItems: count })) }),
        },
      });
    case 'chooseRole':
      return actionShape(task.kind, { roleId: choice(roleChoices(task)) });
    case 'chooseAlignment':
      return actionShape(task.kind, { alignment: choice(task.candidates) });
    case 'nominate':
      return alternatives(
        task.candidates.length > 0 && actionShape(task.kind, {
          targetSeat: choice(task.candidates),
          motive: choice(nominationMotives),
        }, ['kind', 'targetSeat']),
        allowsDecisionSkip(task) && actionShape('skip'),
      );
    case 'vote': {
      const needsConsent = task.isDead && task.consumeDeadVote !== false;
      const numeric = (raised: boolean) => shape({
        kind: { const: 'vote' }, raised: { const: raised }, useDeadVote: { const: raised && needsConsent },
        votes: raised ? { type: 'integer', minimum: 1, maximum: task.maxVotes ?? 1 } : { const: 0 },
      }, raised && needsConsent ? ['kind', 'votes', 'useDeadVote'] : ['kind', 'votes']);
      return alternatives(
        canRaiseVote(task) && actionShape(task.kind, { raised: { const: true }, useDeadVote: { const: needsConsent } }),
        actionShape(task.kind, { raised: { const: false }, useDeadVote: { const: false } }),
        task.maxVotes !== undefined && canRaiseVote(task) && numeric(true),
        task.maxVotes !== undefined && numeric(false),
      );
    }
    case 'ability':
      return alternatives(
        task.options.length > 0 && actionShape(task.kind, { optionId: choice(task.options.map(option => option.id)) }),
        allowsDecisionSkip(task) && actionShape('skip'),
      );
    case 'confirm':
      return actionShape(task.kind);
  }
}

export function buildTurnContract(task: PlayerTask, state: PlayerState, scope: StateScope) {
  const roleIds = [...new Set(scope.roleIds)];
  const answer = task.kind === 'speech' ? alternatives(
    shape({
      say: {
        type: 'array', minItems: 1, maxItems: scope.maxBubbles ?? maxSpeechBubbles,
        items: { ...stringSchema, minLength: 1, maxLength: maxSpeechCodePoints, pattern: visibleSpeechPattern.source },
      },
      ...(task.channel === 'public' && {
        mentions: { type: 'array', minItems: 1, maxItems: 2, uniqueItems: true, items: seatSchema },
      }),
    }, ['say']),
    shape({ silent: { const: true } }, ['silent']),
  ) : actionSchema(task);
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $defs: {
      seat: choice(scope.seats), roleId: choice(roleIds),
    },
    ...shape({ update: patchSchema(state, roleIds, scope, task.kind === 'speech'), answer }, ['update', 'answer']),
  };
}

function turnAnswerChoices(task: PlayerTask, maxBubbles: number) {
  switch (task.kind) {
    case 'speech':
      // Keep the displayed answer shape consistent with the strict array parser, even for one bubble.
      return [{ say: [`1..${maxBubbles} 条短句`],
        ...(task.channel === 'public' && { mentions: ['可选 1..2 个互异在场座位号'] }) }, { silent: true }];
    case 'choosePlayers':
      return [{ kind: task.kind, seats: `从 task.candidates 选互异座位号，数量 ${task.min}..${task.max}`
        + (task.requiredSeats?.length ? `，必须包含 ${JSON.stringify(task.requiredSeats)}` : '')
        + (task.allowedCounts ? `，且限于 ${JSON.stringify(task.allowedCounts)}` : '') }];
    case 'teamGuess':
      return [...(task.candidates.length ? [{ kind: task.kind, guesses: `1..${task.candidates.length} 个 {target: task.candidates 中的互异座位号, team: minion|demon}，一次提交完整名单` }] : []),
        { kind: 'skip' }];
    case 'chooseRole':
      return [{ kind: task.kind, roleId: roleChoices(task) }];
    case 'chooseAlignment':
      return [{ kind: task.kind, alignment: task.candidates }];
    case 'nominate':
      return [...(task.candidates.length ? [{ kind: task.kind, targetSeat: task.candidates, motive: `可选 ${nominationMotives.join('|')}` }] : []),
        ...(allowsDecisionSkip(task) ? [{ kind: 'skip' }] : [])];
    case 'vote':
      return [...(canRaiseVote(task) ? [{ kind: task.kind, raised: true, useDeadVote: task.isDead && task.consumeDeadVote !== false,
        ...(task.maxVotes !== undefined && task.maxVotes > 1 ? { votes: { min: 1, max: task.maxVotes } } : {}) }] : []),
        { kind: task.kind, raised: false, useDeadVote: false }];
    case 'ability':
      return [...(task.options.length ? [{ kind: task.kind, optionId: task.options.map(option => option.id) }] : []),
        ...(allowsDecisionSkip(task) ? [{ kind: 'skip' }] : [])];
    case 'confirm':
      return [{ kind: task.kind }];
  }
}

export function buildDynamicTurnContract(task: PlayerTask, state: PlayerState, maxBubbles = maxSpeechBubbles) {
  return {
    allowMemory: task.kind === 'speech',
    priorBluffRole: state.strategy.bluff?.roleId ?? null,
    answer: { oneOf: turnAnswerChoices(task, maxBubbles) },
  };
}
