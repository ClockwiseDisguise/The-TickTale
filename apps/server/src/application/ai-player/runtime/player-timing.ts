import type { PlayerSpeechTrigger } from '@ticktale/llm/player';
import { DEFAULT_AI_SPEECH_CONFIG, type AiSpeechConfig, type AiSpeechGapRange, type AiSpeechPreset } from '@ticktale/room';
import timing from '../config/timing.json' with { type: 'json' };

type TimeRange = readonly [number, number];
type SpeechDelays = Readonly<Record<PlayerSpeechTrigger, TimeRange>>;

const path = 'config/timing.json';
const fields = [
  'bubbleGapMs', 'bubbleCharMs', 'bubbleMaxDelayMs', 'publicGapMs', 'openingGapMs', 'openingTransitionGapMs',
  'directCooldownMs', 'ambientGapMs', 'breatheGapMs', 'breatheChainLimit', 'retryAmbientGapMs', 'speechDelaysMs',
  'humanPauseMs', 'receiptUnknownTimeoutMs', 'optionalTurnDeadlineMs',
  'ambientTurnsPerDay', 'directConversationsPerDay', 'directRequestsPerConversation', 'maxConcurrentRequests',
  'optionalConcurrentRequests', 'optionalRequestsPerDay', 'optionalTokensPerDay',
] as const;
const optionalFields = [
  'typingPauseMs', 'nominationMaxAsksPerRound', 'nominationFallbackWindowMs',
  'prosecuteMaxMs', 'defenseReserveMs', 'defenseSpeculativeDelayMs', 'courtSpeechMinRemainingMs',
  'votePrefetchLeadMs', 'votePrefetchSeats',
  'voteShortCircuitEarlyDeadVote', 'voteEarlyDeadVoteMinAlive', 'actionTurnDeadlineMs',
  'directStartDelayMs', 'directOpenGapMs', 'directMaxConcurrent', 'wakeStaleMs', 'laterDayOpeningSeats',
  'openingSeatLimit', 'silenceWatchdogMs',
] as const;
const speechTriggers = ['opening', 'proactive', 'reply', 'prosecute', 'defense'] as const satisfies readonly PlayerSpeechTrigger[];

function exactObject(value: unknown, location: string, requiredFields: readonly string[], optionalFields: readonly string[] = []) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error(location + ' must be a JSON object');
  const raw = value as Record<string, unknown>;
  for (const field of Object.keys(raw)) {
    if (!requiredFields.includes(field) && !optionalFields.includes(field)) throw Error(location + ' has unknown field ' + field);
  }
  for (const field of requiredFields) if (!Object.hasOwn(raw, field)) throw Error(location + ' is missing field ' + field);
  return raw;
}

function integer(value: unknown, field: string, min = 0, max = Number.MAX_SAFE_INTEGER) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    throw Error(path + ' has an invalid integer for ' + field);
  }
  return value;
}

function range(values: unknown, field: string, max = 120000): TimeRange {
  if (!Array.isArray(values) || values.length !== 2) throw Error(path + ' has an invalid range for ' + field);
  const start = integer(values[0], field, 0, max);
  const end = integer(values[1], field, start, max);
  return Object.freeze([start, end] as const);
}

function parseSpeechDelays(value: unknown): SpeechDelays {
  const raw = exactObject(value, path + '.speechDelaysMs', speechTriggers);
  return Object.freeze({
    opening: range(raw.opening, 'speechDelaysMs.opening'),
    proactive: range(raw.proactive, 'speechDelaysMs.proactive'),
    reply: range(raw.reply, 'speechDelaysMs.reply'),
    prosecute: range(raw.prosecute, 'speechDelaysMs.prosecute'),
    defense: range(raw.defense, 'speechDelaysMs.defense'),
  });
}

function parsePresetTiming(raw: Record<string, unknown>) {
  return Object.freeze({
    bubbleGapMs: range(raw.bubbleGapMs, 'bubbleGapMs'),
    bubbleCharMs: integer(raw.bubbleCharMs, 'bubbleCharMs'),
    bubbleMaxDelayMs: integer(raw.bubbleMaxDelayMs, 'bubbleMaxDelayMs'),
    publicGapMs: range(raw.publicGapMs, 'publicGapMs'),
    openingGapMs: range(raw.openingGapMs, 'openingGapMs'),
    ambientGapMs: range(raw.ambientGapMs, 'ambientGapMs', 600000),
    breatheGapMs: range(raw.breatheGapMs, 'breatheGapMs'),
    breatheChainLimit: integer(raw.breatheChainLimit, 'breatheChainLimit', 1),
    retryAmbientGapMs: range(raw.retryAmbientGapMs, 'retryAmbientGapMs'),
    speechDelaysMs: parseSpeechDelays(raw.speechDelaysMs),
  });
}

export function parsePlayerTiming(value: unknown) {
  const raw = exactObject(value, path, fields, optionalFields);
  const option = (field: typeof optionalFields[number], fallback: number | boolean) => Object.hasOwn(raw, field) ? raw[field] : fallback;
  const earlyDeadVote = option('voteShortCircuitEarlyDeadVote', true);
  if (typeof earlyDeadVote !== 'boolean') throw Error(path + ' has an invalid boolean for voteShortCircuitEarlyDeadVote');
  if (Object.hasOwn(raw, 'typingPauseMs')) integer(raw.typingPauseMs, 'typingPauseMs');
  const maxConcurrentRequests = integer(raw.maxConcurrentRequests, 'maxConcurrentRequests', 1);
  return Object.freeze({
    ...parsePresetTiming(raw),
    openingTransitionGapMs: range(raw.openingTransitionGapMs, 'openingTransitionGapMs'),
    directCooldownMs: range(raw.directCooldownMs, 'directCooldownMs'),
    humanPauseMs: integer(raw.humanPauseMs, 'humanPauseMs', 0, 30000),
    /** @deprecated Accepted as legacy input. Typing no longer pauses speech. */
    typingPauseMs: 0 as number,
    receiptUnknownTimeoutMs: integer(raw.receiptUnknownTimeoutMs, 'receiptUnknownTimeoutMs', 1),
    optionalTurnDeadlineMs: integer(raw.optionalTurnDeadlineMs, 'optionalTurnDeadlineMs', 1),
    ambientTurnsPerDay: integer(raw.ambientTurnsPerDay, 'ambientTurnsPerDay'),
    directConversationsPerDay: integer(raw.directConversationsPerDay, 'directConversationsPerDay'),
    directRequestsPerConversation: integer(raw.directRequestsPerConversation, 'directRequestsPerConversation'),
    directStartDelayMs: integer(option('directStartDelayMs', 25_000), 'directStartDelayMs'),
    directOpenGapMs: integer(option('directOpenGapMs', 15_000), 'directOpenGapMs'),
    directMaxConcurrent: integer(option('directMaxConcurrent', 1), 'directMaxConcurrent'),
    wakeStaleMs: integer(option('wakeStaleMs', 40_000), 'wakeStaleMs', 1),
    laterDayOpeningSeats: integer(option('laterDayOpeningSeats', 3), 'laterDayOpeningSeats'),
    openingSeatLimit: integer(option('openingSeatLimit', 4), 'openingSeatLimit', 1, 4),
    silenceWatchdogMs: integer(option('silenceWatchdogMs', 11_000), 'silenceWatchdogMs', 1),
    maxConcurrentRequests,
    optionalConcurrentRequests: integer(raw.optionalConcurrentRequests, 'optionalConcurrentRequests', 0, maxConcurrentRequests),
    optionalRequestsPerDay: integer(raw.optionalRequestsPerDay, 'optionalRequestsPerDay'),
    optionalTokensPerDay: integer(raw.optionalTokensPerDay, 'optionalTokensPerDay'),
    nominationMaxAsksPerRound: integer(option('nominationMaxAsksPerRound', 3), 'nominationMaxAsksPerRound', 1),
    nominationFallbackWindowMs: integer(option('nominationFallbackWindowMs', 25_000), 'nominationFallbackWindowMs'),
    prosecuteMaxMs: integer(option('prosecuteMaxMs', 11_000), 'prosecuteMaxMs', 1),
    defenseReserveMs: integer(option('defenseReserveMs', 14_000), 'defenseReserveMs'),
    defenseSpeculativeDelayMs: integer(option('defenseSpeculativeDelayMs', 4_000), 'defenseSpeculativeDelayMs'),
    courtSpeechMinRemainingMs: integer(option('courtSpeechMinRemainingMs', 4_500), 'courtSpeechMinRemainingMs', 1),
    votePrefetchLeadMs: integer(option('votePrefetchLeadMs', 9_000), 'votePrefetchLeadMs'),
    votePrefetchSeats: integer(option('votePrefetchSeats', 3), 'votePrefetchSeats', 0, 20),
    voteShortCircuitEarlyDeadVote: earlyDeadVote,
    voteEarlyDeadVoteMinAlive: integer(option('voteEarlyDeadVoteMinAlive', 7), 'voteEarlyDeadVoteMinAlive', 1),
    actionTurnDeadlineMs: integer(option('actionTurnDeadlineMs', 30000), 'actionTurnDeadlineMs', 1),
  });
}

export const playerTiming = parsePlayerTiming(timing);
export type PlayerTiming = typeof playerTiming;
export type PlayerTimingOverrides = Partial<Omit<PlayerTiming, 'speechDelaysMs'>> & {
  readonly speechDelaysMs?: Partial<SpeechDelays>;
};

function mergeSpeechDelays(base: SpeechDelays, overrides: PlayerTimingOverrides['speechDelaysMs']) {
  if (overrides === undefined) return base;
  return { ...base, ...exactObject(overrides, path + '.speechDelaysMs', [], speechTriggers) };
}

function defaultOptionalConcurrency(proposed: number, overrides?: PlayerTimingOverrides): number {
  return Math.min(proposed, overrides?.maxConcurrentRequests ?? proposed);
}

/** Effective startup configuration used for release verification and bundle metadata. */
export function startupPlayerTiming(overrides?: PlayerTimingOverrides): PlayerTiming {
  return parsePlayerTiming({
    ...playerTiming,
    optionalConcurrentRequests: defaultOptionalConcurrency(playerTiming.optionalConcurrentRequests, overrides),
    ...overrides,
    speechDelaysMs: mergeSpeechDelays(playerTiming.speechDelaysMs, overrides?.speechDelaysMs),
  });
}

export const AI_SPEECH_PRESETS = Object.freeze({
  brisk: parsePresetTiming({
    publicGapMs: [1800, 3200], openingGapMs: [1200, 2200], ambientGapMs: [3000, 5000],
    breatheGapMs: [4000, 5000], breatheChainLimit: 4, retryAmbientGapMs: [1500, 2500],
    bubbleGapMs: [900, 1500], bubbleCharMs: 30, bubbleMaxDelayMs: 2800,
    speechDelaysMs: {
      opening: [1000, 2000], proactive: [1000, 2200], reply: [700, 1500],
      prosecute: [700, 1500], defense: [700, 1500],
    },
  }),
  balanced: parsePresetTiming(playerTiming),
  relaxed: parsePresetTiming({
    publicGapMs: [3500, 6000], openingGapMs: [2500, 4500], ambientGapMs: [6500, 10500],
    breatheGapMs: [5000, 6000], breatheChainLimit: 3, retryAmbientGapMs: [2500, 4500],
    bubbleGapMs: [1500, 2500], bubbleCharMs: 45, bubbleMaxDelayMs: 4500,
    speechDelaysMs: {
      opening: [1800, 3600], proactive: [2000, 4000], reply: [1300, 2500],
      prosecute: [1300, 2500], defense: [1300, 2500],
    },
  }),
} satisfies Readonly<Record<AiSpeechPreset, ReturnType<typeof parsePresetTiming>>>);

const discussionMultiplier = { brisk: 1.2, balanced: 1, relaxed: 0.85 } as const;

function customGap({ minSeconds, maxSeconds }: AiSpeechGapRange, field: string, min: number, max: number): TimeRange {
  if (!Number.isFinite(minSeconds) || !Number.isFinite(maxSeconds) || minSeconds > maxSeconds) {
    throw new RangeError('Invalid room AI speech range for ' + field);
  }
  const milliseconds = (seconds: number) => Math.min(max, Math.max(min, Math.round(seconds * 1000)));
  return [milliseconds(minSeconds), milliseconds(maxSeconds)];
}

export function resolveRoomPlayerTiming(
  baseTiming: PlayerTiming,
  aiSpeech: AiSpeechConfig = DEFAULT_AI_SPEECH_CONFIG,
  aiCount: number,
  explicitOverrides?: PlayerTimingOverrides,
): PlayerTiming {
  const preset = AI_SPEECH_PRESETS[aiSpeech.preset];
  return parsePlayerTiming({
    ...baseTiming,
    ...preset,
    ambientTurnsPerDay: Math.max(20, Math.floor(Math.max(24, aiCount * 5) * discussionMultiplier[aiSpeech.preset])),
    laterDayOpeningSeats: baseTiming.laterDayOpeningSeats > 0
      ? Math.min(baseTiming.openingSeatLimit, Math.max(baseTiming.laterDayOpeningSeats, Math.ceil(aiCount / 2)))
      : 0,
    optionalRequestsPerDay: Math.max(120, aiCount * 25),
    optionalTokensPerDay: Math.max(3000000, aiCount * 500000),
    optionalConcurrentRequests: defaultOptionalConcurrency(Math.min(4, Math.max(2, Math.ceil(aiCount / 3))), explicitOverrides),
    maxConcurrentRequests: Math.min(12, Math.max(6, aiCount)),
    ...(aiSpeech.publicGap && { publicGapMs: customGap(aiSpeech.publicGap, 'publicGapMs', 500, 30000) }),
    ...(aiSpeech.ambientGap && { ambientGapMs: customGap(aiSpeech.ambientGap, 'ambientGapMs', 1000, 60000) }),
    ...explicitOverrides,
    speechDelaysMs: mergeSpeechDelays(preset.speechDelaysMs, explicitOverrides?.speechDelaysMs),
  });
}
