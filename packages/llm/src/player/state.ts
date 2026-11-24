import {
  bluffExitMethods, bluffReasons, bluffStages, disclosureModes, linkKinds, moodIntensities, moodKinds,
  type PersonaText, type PlayerBluff, type PlayerLink, type PlayerRoleCandidate, type PlayerRoleHypothesis,
  type PlayerState, type PlayerStatePatch, type StateScope, strategyStances, suspicionLabels,
} from './types.js';
import { array, finite, integer, keys, member, object, optional, text, unique } from './validation.js';

type BluffPatch = NonNullable<NonNullable<PlayerStatePatch['strategy']>['bluff']>;

export function createInitialPlayerState(otherSeats: readonly number[], persona: PersonaText): PlayerState {
  return {
    memory: {
      ownInfoTrust: 0.5,
      suspicion: Object.fromEntries(otherSeats.map(seat => [seat, '中立'])),
      realRole: Object.fromEntries(otherSeats.map(seat => [seat, { candidates: [], note: '' }])),
      links: [],
    },
    strategy: { bluff: null, stance: 'watch', disclose: 'others-only', push: null, note: '' },
    persona: { habit: persona.habit, example: persona.example, mood: { kind: 'calm', intensity: 1 } },
  };
}

function seatMap<T>(value: unknown, scope: StateScope, parse: (entry: unknown) => T): Partial<Record<number, T>> {
  const row = object(value);
  const output: Partial<Record<number, T>> = {};
  for (const key of Reflect.ownKeys(row)) {
    if (typeof key !== 'string' || String(Number(key)) !== key) throw new Error('座位键不符合格式');
    const seat = member(Number(key), scope.seats);
    output[seat] = parse(row[key]);
  }
  return output;
}

function parseHypothesis(value: unknown, scope: StateScope): Partial<PlayerRoleHypothesis> {
  const row = object(value);
  keys(row, ['note', 'candidates']);
  return {
    ...optional(row, 'note', text),
    ...optional(row, 'candidates', value => {
      const entries = array(value, item => {
        const candidate = object(item);
        keys(candidate, ['role', 'sure']);
        return { role: member(candidate.role, scope.roleIds), sure: finite(candidate.sure) };
      });
      unique(entries.map(candidate => candidate.role));
      return entries;
    }),
  };
}

function parseLink(value: unknown, scope: StateScope): PlayerLink {
  const row = object(value);
  keys(row, ['a', 'b', 'kind', 'strength']);
  return {
    a: member(row.a, scope.seats),
    b: member(row.b, scope.seats),
    kind: member(row.kind, linkKinds),
    strength: finite(row.strength),
  };
}

function parseMemory(value: unknown, scope: StateScope): NonNullable<PlayerStatePatch['memory']> {
  const row = object(value);
  keys(row, ['ownInfoTrust', 'suspicion', 'realRole', 'links']);
  return {
    ...optional(row, 'ownInfoTrust', finite),
    ...optional(row, 'suspicion', value => seatMap(value, scope, label => member(label, suspicionLabels))),
    ...optional(row, 'realRole', value => seatMap(value, scope, entry => parseHypothesis(entry, scope))),
    ...optional(row, 'links', value => array(value, link => parseLink(link, scope))),
  };
}

function sameBluffRole(before: PlayerBluff | null, patch: BluffPatch): before is PlayerBluff {
  return before !== null && (patch.roleId === undefined || patch.roleId === before.roleId);
}

function requireCompleteBluff(patch: BluffPatch): asserts patch is PlayerBluff {
  if (patch.roleId === undefined || patch.why === undefined || patch.stage === undefined
    || patch.exit?.when === undefined || patch.exit.line === undefined) {
    throw new Error('新假跳需提供 roleId、why、stage、exit.when 和 exit.line');
  }
}

function parseBluff(value: unknown, before: PlayerBluff | null, scope: StateScope): BluffPatch | null {
  if (value === null) return null;
  const row = object(value);
  keys(row, ['roleId', 'why', 'stage', 'reading', 'claimedAt', 'exit']);
  const patch = {
    ...optional(row, 'roleId', role => member(role, scope.roleIds)),
    ...optional(row, 'why', why => member(why, bluffReasons)),
    ...optional(row, 'stage', stage => member(stage, bluffStages)),
    ...optional(row, 'reading', text),
    ...optional(row, 'claimedAt', value => {
      const claim = object(value);
      keys(claim, ['day', 'msgId']);
      return { day: integer(claim.day, 0), msgId: text(claim.msgId) };
    }),
    ...optional(row, 'exit', value => {
      const exit = object(value);
      keys(exit, ['when', 'line', 'how']);
      return {
        ...optional(exit, 'when', text), ...optional(exit, 'line', text),
        ...optional(exit, 'how', method => member(method, bluffExitMethods)),
      };
    }),
  };

  if (!sameBluffRole(before, patch)) requireCompleteBluff(patch);
  return patch;
}

function parseStrategy(value: unknown, before: PlayerState, scope: StateScope): NonNullable<PlayerStatePatch['strategy']> {
  const row = object(value);
  keys(row, ['bluff', 'stance', 'disclose', 'push', 'note']);
  return {
    ...optional(row, 'bluff', value => parseBluff(value, before.strategy.bluff, scope)),
    ...optional(row, 'stance', stance => member(stance, strategyStances)),
    ...optional(row, 'disclose', disclose => member(disclose, disclosureModes)),
    ...optional(row, 'push', value => {
      if (value === null) return null;
      const push = object(value);
      keys(push, ['target']);
      return { target: member(push.target, scope.seats) };
    }),
    ...optional(row, 'note', text),
  };
}

function parsePersona(value: unknown): NonNullable<PlayerStatePatch['persona']> {
  const row = object(value);
  keys(row, ['habit', 'example', 'mood']);
  return {
    ...optional(row, 'habit', text),
    ...optional(row, 'example', text),
    ...optional(row, 'mood', value => {
      const mood = object(value);
      keys(mood, ['kind', 'intensity']);
      return {
        ...optional(mood, 'kind', kind => member(kind, moodKinds)),
        ...optional(mood, 'intensity', intensity => member(intensity, moodIntensities)),
      };
    }),
  };
}

/** Validate and copy the model's requests. Weight limits are applied when the host commits the draft. */
export function parseStatePatch(value: unknown, before: PlayerState, scope: StateScope): PlayerStatePatch {
  const row = object(value);
  keys(row, ['memory', 'strategy', 'persona']);
  return {
    ...optional(row, 'memory', value => parseMemory(value, scope)),
    ...optional(row, 'strategy', value => parseStrategy(value, before, scope)),
    ...optional(row, 'persona', parsePersona),
  };
}

function clamp(value: number, lower = 0, upper = 1): number {
  return Math.min(upper, Math.max(lower, value));
}

const sureStep = 0.15;

function normalizeCandidates(
  before: readonly PlayerRoleCandidate[], requested: readonly PlayerRoleCandidate[],
): readonly PlayerRoleCandidate[] {
  const previous = new Map(before.map(candidate => [candidate.role, candidate.sure]));
  const requests = new Map(requested.map(candidate => [candidate.role, candidate.sure]));
  const roles = new Set([...previous.keys(), ...requests.keys()]);
  const weights = Array.from(roles, role => {
    const prior = previous.get(role) ?? 0;
    const lower = Math.max(0, prior - sureStep);
    const upper = Math.min(1, prior + sureStep);
    return { role, lower, sure: clamp(requests.get(role) ?? 0, lower, upper) };
  });

  const total = weights.reduce((sum, weight) => sum + weight.sure, 0);
  if (total > 1) {
    const lowerTotal = weights.reduce((sum, weight) => sum + weight.lower, 0);
    const adjustableTotal = weights.reduce((sum, weight) => sum + (weight.sure - weight.lower), 0);
    const scale = (1 - lowerTotal) / adjustableTotal;
    for (const weight of weights) {
      weight.sure = Math.min(weight.sure, weight.lower + (weight.sure - weight.lower) * scale);
    }
  }

  weights.sort((a, b) => b.sure - a.sure);
  // Floating-point addition after sorting can round the sum above 1.
  // Correct only adjustable mass so each candidate still meets its lower bound.
  let sortedTotal = weights.reduce((sum, weight) => sum + weight.sure, 0);
  while (sortedTotal > 1) {
    const adjustable = weights.findLast(weight => weight.sure > weight.lower);
    if (!adjustable) break;
    adjustable.sure = Math.max(adjustable.lower, adjustable.sure - (sortedTotal - 1) - Number.EPSILON);
    weights.sort((a, b) => b.sure - a.sure);
    sortedTotal = weights.reduce((sum, weight) => sum + weight.sure, 0);
  }

  return weights.filter(weight => weight.sure > 0).map(({ role, sure }) => ({ role, sure }));
}

function mergeMemory(before: PlayerState['memory'], patch: NonNullable<PlayerStatePatch['memory']>): PlayerState['memory'] {
  const realRole = { ...before.realRole };
  for (const [seat, hypothesis] of Object.entries(patch.realRole ?? {})) {
    if (hypothesis === undefined) continue;
    const seatNumber = Number(seat);
    const prior = before.realRole[seatNumber];
    const candidates = prior?.candidates ?? [];
    realRole[seatNumber] = {
      note: hypothesis.note ?? prior?.note ?? '',
      candidates: hypothesis.candidates === undefined ? candidates : normalizeCandidates(candidates, hypothesis.candidates),
    };
  }

  return {
    ownInfoTrust: patch.ownInfoTrust === undefined ? before.ownInfoTrust : clamp(patch.ownInfoTrust),
    suspicion: { ...before.suspicion, ...patch.suspicion },
    realRole,
    links: patch.links?.map(link => ({ ...link, strength: clamp(link.strength) })) ?? before.links,
  };
}

function mergeBluff(before: PlayerBluff | null, patch: BluffPatch | null | undefined): PlayerBluff | null {
  if (patch === undefined) return before;
  if (patch === null) return null;
  if (sameBluffRole(before, patch)) return { ...before, ...patch, exit: { ...before.exit, ...patch.exit } };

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
