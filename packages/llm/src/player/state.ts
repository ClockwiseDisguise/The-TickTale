import {
  bluffExitMethods, bluffReasons, bluffStages, disclosureModes, seatLeans, strategyStances, voteIntents,
  type PersonaSelection, type PlayerBluff, type PlayerState, type PlayerStatePatch, type StateScope,
  type SubjectiveSeatNote,
} from './types.js';
import { integer, keys, member, object, optional, text } from './validation.js';

type BluffPatch = NonNullable<NonNullable<PlayerStatePatch['strategy']>['bluff']>;

const MAX_THESIS_CHARS = 240;
const MAX_SEAT_NOTE_CHARS = 80;

function trimChars(value: string, maxChars: number): string {
  const points = [...value];
  return points.length <= maxChars ? value : points.slice(-maxChars).join('');
}

export function createInitialPlayerState(_otherSeats: readonly number[], persona: PersonaSelection): PlayerState {
  return {
    memory: { thesis: '', reads: {} },
    strategy: { bluff: null, stance: 'watch', disclose: 'others-only', push: null, whisperIntent: null, note: '' },
    persona: { cardId: persona.cardId },
  };
}

function parseReads(value: unknown, scope: StateScope): Readonly<Record<string, SubjectiveSeatNote | null>> {
  const row = object(value);
  const validSeats = new Set(scope.seats.map(String));
  const selfSeatKey = scope.selfSeat === undefined ? undefined : String(scope.selfSeat);
  const result: Record<string, SubjectiveSeatNote | null> = {};
  for (const [seatKey, entry] of Object.entries(row)) {
    if (!validSeats.has(seatKey)) throw new Error(`update.memory.reads 含无效座号 ${seatKey}`);
    if (selfSeatKey !== undefined && seatKey === selfSeatKey) {
      throw new Error(`update.memory.reads 不可记录自身座号 ${seatKey}`);
    }
    if (entry === null) {
      result[seatKey] = null;
      continue;
    }
    const item = object(entry);
    keys(item, ['claim', 'info', 'lean', 'vote', 'note'], `update.memory.reads.${seatKey}`);
    result[seatKey] = {
      ...optional(item, 'claim', text),
      ...optional(item, 'info', text),
      ...optional(item, 'lean', lean => member(lean, seatLeans)),
      ...optional(item, 'vote', vote => member(vote, voteIntents)),
      ...optional(item, 'note', note => trimChars(text(note), MAX_SEAT_NOTE_CHARS)),
    };
  }
  return result;
}

function parseMemory(value: unknown, scope: StateScope): NonNullable<PlayerStatePatch['memory']> {
  const row = object(value);
  keys(row, ['thesis', 'reads'], 'update.memory');
  return {
    ...optional(row, 'thesis', value => trimChars(text(value), MAX_THESIS_CHARS)),
    ...optional(row, 'reads', reads => parseReads(reads, scope)),
  };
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
  keys(row, ['bluff', 'stance', 'disclose', 'push', 'whisperIntent', 'note'], 'update.strategy');
  // Stamp new intentions at generation time. Subsequent state-store validation preserves that stamp.
  const recordedDay = (intent: Record<string, unknown>) => scope.day === undefined
    ? optional(intent, 'day', day => integer(day, 0)) : { day: integer(scope.day, 0) };
  return {
    ...optional(row, 'bluff', value => parseBluff(value, before.strategy.bluff, scope)),
    ...optional(row, 'stance', stance => member(stance, strategyStances)),
    ...optional(row, 'disclose', disclose => member(disclose, disclosureModes)),
    ...optional(row, 'push', value => {
      if (value === null) return null;
      const push = object(value);
      keys(push, ['target', 'day', 'reason'], 'update.strategy.push');
      return {
        target: member(push.target, scope.seats),
        ...recordedDay(push),
        ...optional(push, 'reason', text),
      };
    }),
    ...optional(row, 'whisperIntent', value => {
      if (value === null) return null;
      const intent = object(value);
      keys(intent, ['target', 'topic', 'day'], 'update.strategy.whisperIntent');
      const target = member(intent.target, scope.seats);
      if (scope.selfSeat !== undefined && target === scope.selfSeat) {
        throw new Error('update.strategy.whisperIntent.target 不可为自身座号');
      }
      const topic = text(intent.topic).trim();
      if (!topic) throw new Error('update.strategy.whisperIntent.topic 不可为空');
      return { target, topic: trimChars(topic, MAX_SEAT_NOTE_CHARS), ...recordedDay(intent) };
    }),
    ...optional(row, 'note', text),
  };
}

/** Validate and copy the model's requested labels without interpreting their meaning. */
export function parseStatePatch(value: unknown, before: PlayerState, scope: StateScope): PlayerStatePatch {
  const row = object(value);
  keys(row, ['memory', 'strategy'], 'update');
  return {
    ...optional(row, 'memory', value => parseMemory(value, scope)),
    ...optional(row, 'strategy', value => parseStrategy(value, before, scope)),
  };
}

function mergeReads(
  before: Readonly<Record<string, SubjectiveSeatNote>>,
  patch: Readonly<Record<string, SubjectiveSeatNote | null>> | undefined,
): Readonly<Record<string, SubjectiveSeatNote>> {
  if (patch === undefined) return before;
  const next: Record<string, SubjectiveSeatNote> = { ...before };
  for (const [seatKey, entry] of Object.entries(patch)) {
    if (entry === null) {
      delete next[seatKey];
      continue;
    }
    next[seatKey] = { ...(next[seatKey] ?? {}), ...entry };
  }
  return next;
}

function mergeMemory(before: PlayerState['memory'], patch: NonNullable<PlayerStatePatch['memory']>): PlayerState['memory'] {
  return {
    thesis: patch.thesis ?? before.thesis,
    reads: mergeReads(before.reads, patch.reads),
  };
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
  const { memory, strategy } = parseStatePatch(patch, before, scope);
  return {
    memory: memory === undefined ? before.memory : mergeMemory(before.memory, memory),
    strategy: strategy === undefined ? before.strategy : {
      ...before.strategy, ...strategy, bluff: mergeBluff(before.strategy.bluff, strategy.bluff),
    },
    persona: { cardId: before.persona.cardId },
  };
}
