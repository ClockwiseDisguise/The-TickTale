import { maxSpeechBubbles, maxSpeechCodePoints, parseSpeechAnswer, visibleSpeechPattern } from './chat.js';
import { allowsDecisionSkip, canRaiseVote, parseDecisionAnswer, roleChoices } from './decision.js';
import { parseStatePatch } from './state.js';
import {
  bluffExitMethods, bluffReasons, bluffStages, confidenceLabels, disclosureModes, linkKinds, moodIntensities, moodKinds,
  type PlayerActionAnswer, type PlayerActionTask, type PlayerState, type PlayerTask, type SpeechAnswer,
  type StateScope, strategyStances, suspicionLabels, type TurnOutput,
} from './types.js';
import { keys, object } from './validation.js';

export function parseTurnOutput(
  value: unknown, task: PlayerTask, state: PlayerState, scope: StateScope,
): TurnOutput<SpeechAnswer | PlayerActionAnswer> {
  const row = object(value);
  keys(row, ['update', 'answer']);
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
const confidenceSchema = { $ref: '#/$defs/confidence' } as const;
const seatSchema = { $ref: '#/$defs/seat' } as const;
const seatKeySchema = { $ref: '#/$defs/seatKey' } as const;
const roleIdSchema = { $ref: '#/$defs/roleId' } as const;
const nullSchema = { type: 'null' } as const;

function patchSchema(state: PlayerState, roleIds: readonly string[]) {
  const seatMap = (entry: JsonSchema) => ({
    type: 'object', propertyNames: seatKeySchema, additionalProperties: entry,
  });
  const candidate = shape({ role: roleIdSchema, sure: confidenceSchema }, ['role', 'sure']);
  const candidates = {
    type: 'array',
    items: candidate,
    maxItems: roleIds.length,
  };
  const hypothesis = shape({ candidates, note: stringSchema });
  const link = shape({
    a: seatSchema, b: seatSchema, kind: choice(linkKinds), strength: confidenceSchema,
  }, ['a', 'b', 'kind', 'strength']);
  const memory = shape({
    ownInfoTrust: confidenceSchema, suspicion: seatMap(choice(suspicionLabels)),
    realRole: seatMap(hypothesis), links: { type: 'array', items: link },
  });

  const priorRole = state.strategy.bluff?.roleId;
  const exit = { when: stringSchema, line: stringSchema, how: choice(bluffExitMethods) };
  const bluffFields = {
    why: choice(bluffReasons), stage: choice(bluffStages), reading: stringSchema,
  };
  const replacementRole = priorRole === undefined ? roleIdSchema : { ...roleIdSchema, not: { const: priorRole } };
  const replacement = roleIds.some(role => role !== priorRole) ? shape({
    roleId: replacementRole, ...bluffFields, exit: shape(exit, ['when', 'line']),
  }, ['roleId', 'why', 'stage', 'exit']) : false;
  const sameRole = priorRole === undefined ? false : shape({
    roleId: roleIds.includes(priorRole) ? { const: priorRole } : false, ...bluffFields, exit: shape(exit),
  });

  const strategy = shape({
    bluff: alternatives(nullSchema, sameRole, replacement), stance: choice(strategyStances),
    disclose: choice(disclosureModes), push: alternatives(nullSchema, shape({ target: seatSchema }, ['target'])), note: stringSchema,
  });
  const persona = shape({ mood: shape({ kind: choice(moodKinds), intensity: choice(moodIntensities) }) });
  return shape({ memory, strategy, persona });
}

function actionShape(kind: PlayerActionAnswer['kind'], fields: Properties = {}): JsonSchema {
  const properties: Properties = { kind: { const: kind }, ...fields };
  return shape(properties, Object.keys(properties));
}

function actionSchema(task: PlayerActionTask): JsonSchema {
  switch (task.kind) {
    case 'choosePlayers':
      return actionShape(task.kind, {
        seats: { type: 'array', items: choice(task.candidates), minItems: task.min, maxItems: task.max, uniqueItems: true },
      });
    case 'chooseRole':
      return actionShape(task.kind, { roleId: choice(roleChoices(task)) });
    case 'chooseAlignment':
      return actionShape(task.kind, { alignment: choice(task.candidates) });
    case 'nominate':
      return alternatives(
        task.candidates.length > 0 && actionShape(task.kind, { targetSeat: choice(task.candidates) }),
        allowsDecisionSkip(task) && actionShape('skip'),
      );
    case 'vote': {
      const lowered = actionShape(task.kind, { raised: { const: false }, useDeadVote: { const: false } });
      return alternatives(
        canRaiseVote(task) && actionShape(task.kind, { raised: { const: true }, useDeadVote: { const: task.isDead } }),
        lowered,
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
      confidence: choice(confidenceLabels), seat: choice(scope.seats),
      seatKey: choice(scope.seats.map(String)), roleId: choice(roleIds),
    },
    ...shape({ update: patchSchema(state, roleIds), answer }, ['update', 'answer']),
  };
}
