import timing from '../config/timing.json' with { type: 'json' };

const fields = [
  'bubbleGapMs', 'bubbleCharMs', 'bubbleMaxDelayMs', 'publicGapMs', 'publicCooldownMs', 'directCooldownMs', 'ambientGapMs', 'humanPauseMs', 'typingPauseMs', 'optionalTurnDeadlineMs',
  'ambientTurnsPerDay', 'directConversationsPerDay', 'directRequestsPerConversation', 'maxConcurrentRequests',
  'optionalConcurrentRequests', 'optionalRequestsPerDay', 'optionalTokensPerDay',
] as const;

export function parsePlayerTiming(value: unknown) {
  const path = 'config/timing.json';
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error(path + ' must be a JSON object');
  const raw = value as Record<string, unknown>;
  for (const field of Object.keys(raw)) {
    if (!fields.some(key => key === field)) throw Error(path + ' has unknown field ' + field);
  }
  for (const field of fields) if (!Object.hasOwn(raw, field)) throw Error(path + ' is missing field ' + field);

  function integer(value: unknown, field: string, min = 0, max = Number.MAX_SAFE_INTEGER) {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
      throw Error(path + ' has an invalid integer for ' + field);
    }
    return value;
  }
  function range(field: string, max: number) {
    const values = raw[field];
    if (!Array.isArray(values) || values.length !== 2) throw Error(path + ' has an invalid range for ' + field);
    const start = integer(values[0], field, 0, max);
    const end = integer(values[1], field, start, max);
    return Object.freeze([start, end] as const);
  }
  const maxConcurrentRequests = integer(raw.maxConcurrentRequests, 'maxConcurrentRequests', 1);
  return Object.freeze({
    bubbleGapMs: range('bubbleGapMs', 120000),
    bubbleCharMs: integer(raw.bubbleCharMs, 'bubbleCharMs'),
    bubbleMaxDelayMs: integer(raw.bubbleMaxDelayMs, 'bubbleMaxDelayMs'),
    publicGapMs: range('publicGapMs', 120000),
    publicCooldownMs: range('publicCooldownMs', 300000),
    directCooldownMs: range('directCooldownMs', 120000),
    ambientGapMs: range('ambientGapMs', 600000),
    humanPauseMs: integer(raw.humanPauseMs, 'humanPauseMs', 0, 30000),
    typingPauseMs: integer(raw.typingPauseMs, 'typingPauseMs'),
    optionalTurnDeadlineMs: integer(raw.optionalTurnDeadlineMs, 'optionalTurnDeadlineMs', 1),
    ambientTurnsPerDay: integer(raw.ambientTurnsPerDay, 'ambientTurnsPerDay'),
    directConversationsPerDay: integer(raw.directConversationsPerDay, 'directConversationsPerDay'),
    directRequestsPerConversation: integer(raw.directRequestsPerConversation, 'directRequestsPerConversation'),
    maxConcurrentRequests,
    optionalConcurrentRequests: integer(raw.optionalConcurrentRequests, 'optionalConcurrentRequests', 0, maxConcurrentRequests),
    optionalRequestsPerDay: integer(raw.optionalRequestsPerDay, 'optionalRequestsPerDay'),
    optionalTokensPerDay: integer(raw.optionalTokensPerDay, 'optionalTokensPerDay'),
  });
}

export const playerTiming = parsePlayerTiming(timing);
export type PlayerTiming = typeof playerTiming;
