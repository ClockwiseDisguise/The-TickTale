import {
  bluffExitMethods, bluffReasons, bluffStages, disclosureModes, moodIntensities, moodKinds,
  type PersonaSelection, type PlayerBluff, type PlayerState, type PlayerStatePatch, type StateScope, strategyStances,
} from './types.js';
import { keys, member, object, optional, text } from './validation.js';

type BluffPatch = NonNullable<NonNullable<PlayerStatePatch['strategy']>['bluff']>;

export function createInitialPlayerState(_otherSeats: readonly number[], persona: PersonaSelection): PlayerState {
  return {
    memory: { notebook: '' },
    strategy: { bluff: null, stance: 'watch', disclose: 'others-only', push: null, note: '' },
    persona: { cardId: persona.cardId, mood: { kind: 'calm', intensity: 1 } },
  };
}

function parseMemory(value: unknown): NonNullable<PlayerStatePatch['memory']> {
  const row = object(value);
  keys(row, ['notebook'], 'update.memory');
  return { ...optional(row, 'notebook', text) };
}

function sameBluffRole(before: PlayerBluff | null, patch: BluffPatch): before is PlayerBluff {
  return before !== null && (patch.roleId === undefined || patch.roleId === before.roleId);
}

function requireCompleteBluff(patch: BluffPatch): asserts patch is PlayerBluff {
  if (patch.roleId === undefined || patch.why === undefined || patch.stage === undefined) {
    throw new Error('新假跳需提供 roleId、why、stage');
  }
}

function parseBluff(value: unknown, before: PlayerBluff | null, scope: StateScope): BluffPatch | null {
  if (value === null) return null;
  const row = object(value);
  keys(row, ['roleId', 'why', 'stage', 'reading', 'exit'], 'update.strategy.bluff');
  const patch = {
    ...optional(row, 'roleId', role => member(role, scope.roleIds)),
    ...optional(row, 'why', why => member(why, bluffReasons)),
    ...optional(row, 'stage', stage => member(stage, bluffStages)),
    ...(row.reading === null ? {} : optional(row, 'reading', text)),
    ...(row.exit === null ? {} : optional(row, 'exit', value => {
      const exit = object(value);
      keys(exit, ['when', 'line', 'how'], 'update.strategy.bluff.exit');
      return {
        ...optional(exit, 'when', text), ...optional(exit, 'line', text),
        ...optional(exit, 'how', method => member(method, bluffExitMethods)),
      };
    })),
  };

  if (!sameBluffRole(before, patch)) requireCompleteBluff(patch);
  return patch;
}

function parseStrategy(value: unknown, before: PlayerState, scope: StateScope): NonNullable<PlayerStatePatch['strategy']> {
  const row = object(value);
  keys(row, ['bluff', 'stance', 'disclose', 'push', 'note'], 'update.strategy');
  return {
    ...optional(row, 'bluff', value => parseBluff(value, before.strategy.bluff, scope)),
    ...optional(row, 'stance', stance => member(stance, strategyStances)),
    ...optional(row, 'disclose', disclose => member(disclose, disclosureModes)),
    ...optional(row, 'push', value => {
      if (value === null) return null;
      const push = object(value);
      keys(push, ['target'], 'update.strategy.push');
      return { target: member(push.target, scope.seats) };
    }),
    ...optional(row, 'note', text),
  };
}

function parsePersona(value: unknown): NonNullable<PlayerStatePatch['persona']> {
  const row = object(value);
  keys(row, ['mood'], 'update.persona');
  return {
    ...optional(row, 'mood', value => {
      const mood = object(value);
      keys(mood, ['kind', 'intensity'], 'update.persona.mood');
      return {
        ...optional(mood, 'kind', kind => member(kind, moodKinds)),
        ...optional(mood, 'intensity', intensity => member(intensity, moodIntensities)),
      };
    }),
  };
}

/** Validate and copy the model's requested labels without interpreting their meaning. */
export function parseStatePatch(value: unknown, before: PlayerState, scope: StateScope): PlayerStatePatch {
  const row = object(value);
  keys(row, ['memory', 'strategy', 'persona'], 'update');
  return {
    ...optional(row, 'memory', parseMemory),
    ...optional(row, 'strategy', value => parseStrategy(value, before, scope)),
    ...optional(row, 'persona', parsePersona),
  };
}

function mergeMemory(before: PlayerState['memory'], patch: NonNullable<PlayerStatePatch['memory']>): PlayerState['memory'] {
  return { notebook: patch.notebook ?? before.notebook };
}

function mergeBluff(before: PlayerBluff | null, patch: BluffPatch | null | undefined): PlayerBluff | null {
  if (patch === undefined) return before;
  if (patch === null) return null;
  if (sameBluffRole(before, patch)) return {
    ...before, ...patch,
    ...(patch.exit === undefined ? {} : { exit: { ...before.exit, ...patch.exit } }),
  };

  requireCompleteBluff(patch);
  return patch;
}

export function applyStatePatch(before: PlayerState, patch: PlayerStatePatch, scope: StateScope): PlayerState {
  const { memory, strategy, persona } = parseStatePatch(patch, before, scope);
  return {
    memory: memory === undefined ? before.memory : mergeMemory(before.memory, memory),
    strategy: strategy === undefined ? before.strategy : {
      ...before.strategy, ...strategy, bluff: mergeBluff(before.strategy.bluff, strategy.bluff),
    },
    persona: persona === undefined ? before.persona : {
      ...before.persona, ...persona, mood: { ...before.persona.mood, ...persona.mood },
    },
  };
}
