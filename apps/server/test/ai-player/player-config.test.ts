import { expect, it } from 'vitest';
import { createOfficialRegistry } from '@ticktale/characters';
import { KNOWLEDGE_VERSION, readFull } from '@ticktale/content/knowledge/full';
import timing from '../../src/application/ai-player/config/timing.json' with { type: 'json' };
import { loadRoomPlayerContent, playerPublicRoleCards, roomPlayerBundle } from '../../src/application/ai-player/runtime/player-content.js';
import { parsePlayerTiming, playerTiming, resolveRoomPlayerTiming, startupPlayerTiming, type PlayerTimingOverrides } from '../../src/application/ai-player/runtime/player-timing.js';

const balancedSpeechDelaysMs = {
  opening: [1400, 2800], proactive: [1500, 3000], reply: [1000, 2000],
  prosecute: [1000, 2000], defense: [1000, 2000],
};

it('defaults omitted nomination and vote policy fields and preserves explicit room overrides', () => {
  const legacy = { ...timing } as Record<string, unknown>;
  for (const key of ['nominationMaxAsksPerRound', 'nominationFallbackWindowMs', 'voteShortCircuitEarlyDeadVote', 'voteEarlyDeadVoteMinAlive', 'actionTurnDeadlineMs']) delete legacy[key];
  expect(parsePlayerTiming(legacy)).toMatchObject({
    nominationMaxAsksPerRound: 3, nominationFallbackWindowMs: 25000,
    prosecuteMaxMs: 11_000, defenseReserveMs: 14_000, defenseSpeculativeDelayMs: 4_000, courtSpeechMinRemainingMs: 4_500,
    votePrefetchLeadMs: 9_000, votePrefetchSeats: 3,
    voteShortCircuitEarlyDeadVote: true, voteEarlyDeadVoteMinAlive: 7, actionTurnDeadlineMs: 30000,
  });
  const overrides = { nominationMaxAsksPerRound: 1, nominationFallbackWindowMs: 0,
    voteShortCircuitEarlyDeadVote: false, voteEarlyDeadVoteMinAlive: 3, actionTurnDeadlineMs: 45000 };
  expect(startupPlayerTiming(overrides)).toMatchObject(overrides);
  expect(resolveRoomPlayerTiming(playerTiming, { preset: 'brisk' }, 8, overrides)).toMatchObject(overrides);
});

it.each([
  ['nominationMaxAsksPerRound', 0], ['nominationMaxAsksPerRound', 1.5],
  ['nominationFallbackWindowMs', -1], ['nominationFallbackWindowMs', null],
  ['prosecuteMaxMs', 0], ['defenseReserveMs', -1], ['defenseSpeculativeDelayMs', 1.5],
  ['courtSpeechMinRemainingMs', 0], ['votePrefetchLeadMs', -1], ['votePrefetchSeats', 21],
  ['voteShortCircuitEarlyDeadVote', 'true'], ['voteShortCircuitEarlyDeadVote', null],
  ['voteEarlyDeadVoteMinAlive', 0], ['voteEarlyDeadVoteMinAlive', Infinity],
  ['actionTurnDeadlineMs', 0], ['actionTurnDeadlineMs', 1.5],
] as const)('rejects invalid nomination/vote policy %s=%s', (field, value) => {
  expect(() => parsePlayerTiming({ ...timing, [field]: value })).toThrow(new RegExp(`timing\\.json.*${field}`));
});

it('defaults omitted speech pacing fields and preserves explicit host overrides', () => {
  const legacy = { ...timing } as Record<string, unknown>;
  const defaults = { directStartDelayMs: 25_000, directOpenGapMs: 15_000, directMaxConcurrent: 1,
    wakeStaleMs: 40_000, laterDayOpeningSeats: 3, openingSeatLimit: 4, silenceWatchdogMs: 11_000 };
  for (const field of Object.keys(defaults)) delete legacy[field];
  expect(parsePlayerTiming(legacy)).toMatchObject(defaults);

  const overrides = { directStartDelayMs: 0, directOpenGapMs: 100, directMaxConcurrent: 0,
    wakeStaleMs: 30_000, laterDayOpeningSeats: 0 };
  expect(startupPlayerTiming(overrides)).toMatchObject(overrides);
  expect(resolveRoomPlayerTiming(playerTiming, { preset: 'brisk' }, 8, overrides)).toMatchObject(overrides);
  expect(startupPlayerTiming({ optionalConcurrentRequests: 0 })).toMatchObject({
    directMaxConcurrent: 1, optionalConcurrentRequests: 0,
  });
});

it.each([
  ['directStartDelayMs', -1], ['directOpenGapMs', 1.5], ['directMaxConcurrent', -1],
  ['wakeStaleMs', 0], ['laterDayOpeningSeats', null], ['openingSeatLimit', 5], ['silenceWatchdogMs', 0],
] as const)('rejects invalid speech pacing field %s=%s', (field, value) => {
  expect(() => parsePlayerTiming({ ...timing, [field]: value })).toThrow(`invalid integer for ${field}`);
});

it('ships and freezes the balanced timing defaults used in release fingerprints', () => {
  expect(playerTiming).toEqual(timing);
  expect(playerTiming).toMatchObject({
    publicGapMs: [2500, 4500], openingGapMs: [1800, 3200], ambientGapMs: [4500, 7500],
    breatheGapMs: [4000, 6000], breatheChainLimit: 4, retryAmbientGapMs: [2000, 3500],
    bubbleGapMs: [1200, 2000], bubbleCharMs: 40, bubbleMaxDelayMs: 3800,
    openingTransitionGapMs: [2500, 4000], receiptUnknownTimeoutMs: 30000,
    optionalTurnDeadlineMs: 60000, humanPauseMs: 1200,
    speechDelaysMs: balancedSpeechDelaysMs,
  });
  expect(Object.isFrozen(playerTiming)).toBe(true);
  expect(Object.isFrozen(playerTiming.publicGapMs)).toBe(true);
  expect(Object.isFrozen(playerTiming.speechDelaysMs)).toBe(true);
  expect(Object.values(playerTiming.speechDelaysMs).every(Object.isFrozen)).toBe(true);
});

it('rejects content, strategy fields and invalid timing or quotas with file-specific errors', () => {
  for (const [field, value] of [
    ['instructions', '发言提示'], ['shareEarly', .5], ['publicGapMs', [10, 1]], ['humanPauseMs', '2000'],
    ['openingGapMs', [3000, 1000]], ['publicCooldownMs', [16000, 26000]], ['bubbleGapMs', [2200, 1300]], ['bubbleCharMs', -1], ['bubbleMaxDelayMs', 1.5],
    ['optionalRequestsPerDay', 1.5], ['optionalConcurrentRequests', 7], ['breatheGapMs', [-1, 0]],
    ['breatheChainLimit', 0], ['retryAmbientGapMs', [3500, 2000]],
    ['openingTransitionGapMs', [2500, Infinity]], ['receiptUnknownTimeoutMs', 0],
  ] as const) expect(() => parsePlayerTiming({ ...timing, [field]: value })).toThrow(new RegExp(`timing\\.json.*${field}`));
});

it('requires one valid delay for every speech trigger and rejects extra triggers', () => {
  const { defense: _defense, ...missingDefense } = balancedSpeechDelaysMs;
  for (const [value, field] of [
    [missingDefense, 'defense'], [{ ...balancedSpeechDelaysMs, whisper: [0, 0] }, 'whisper'],
    [{ ...balancedSpeechDelaysMs, opening: [2000, 1000] }, 'opening'],
    [{ ...balancedSpeechDelaysMs, proactive: [1.5, 2000] }, 'proactive'],
  ] as const) {
    expect(() => parsePlayerTiming({ ...timing, speechDelaysMs: value })).toThrow(new RegExp(`timing\\.json.*speechDelaysMs.*${field}`));
  }
  expect(() => parsePlayerTiming({ ...timing, speechDelaysMs: [] })).toThrow(/timing\.json.*speechDelaysMs/);
});

it('ignores a deprecated typing pause even when supplied by the host', () => {
  const { typingPauseMs: _typingPauseMs, ...withoutTypingPause } = playerTiming;
  expect(parsePlayerTiming(withoutTypingPause).typingPauseMs).toBe(0);
  expect(resolveRoomPlayerTiming(playerTiming, { preset: 'balanced' }, 6, { typingPauseMs: 5000 }).typingPauseMs).toBe(0);
});

it.each([
  ['brisk', {
    publicGapMs: [1800, 3200], openingGapMs: [1200, 2200], ambientGapMs: [3000, 5000],
    breatheGapMs: [4000, 5000], breatheChainLimit: 4, retryAmbientGapMs: [1500, 2500],
    bubbleGapMs: [900, 1500], bubbleCharMs: 30, bubbleMaxDelayMs: 2800, ambientTurnsPerDay: 36,
    speechDelaysMs: {
      opening: [1000, 2000], proactive: [1000, 2200], reply: [700, 1500],
      prosecute: [700, 1500], defense: [700, 1500],
    },
  }],
  ['relaxed', {
    publicGapMs: [3500, 6000], openingGapMs: [2500, 4500], ambientGapMs: [6500, 10500],
    breatheGapMs: [5000, 6000], breatheChainLimit: 3, retryAmbientGapMs: [2500, 4500],
    bubbleGapMs: [1500, 2500], bubbleCharMs: 45, bubbleMaxDelayMs: 4500, ambientTurnsPerDay: 25,
    speechDelaysMs: {
      opening: [1800, 3600], proactive: [2000, 4000], reply: [1300, 2500],
      prosecute: [1300, 2500], defense: [1300, 2500],
    },
  }],
] as const)('uses the %s preset rhythm and discussion multiplier', (preset, expected) => {
  expect(resolveRoomPlayerTiming(playerTiming, { preset }, 6)).toMatchObject(expected);
});

it.each([
  [1, { ambientTurnsPerDay: 24, laterDayOpeningSeats: 3, optionalRequestsPerDay: 120, optionalTokensPerDay: 3000000,
    optionalConcurrentRequests: 2, maxConcurrentRequests: 6 }],
  [6, { ambientTurnsPerDay: 30, laterDayOpeningSeats: 3, optionalRequestsPerDay: 150, optionalTokensPerDay: 3000000,
    optionalConcurrentRequests: 2, maxConcurrentRequests: 6 }],
  [10, { ambientTurnsPerDay: 50, laterDayOpeningSeats: 4, optionalRequestsPerDay: 250, optionalTokensPerDay: 5000000,
    optionalConcurrentRequests: 4, maxConcurrentRequests: 10 }],
  [20, { ambientTurnsPerDay: 100, laterDayOpeningSeats: 4, optionalRequestsPerDay: 500, optionalTokensPerDay: 10000000,
    optionalConcurrentRequests: 4, maxConcurrentRequests: 12 }],
])('scales balanced public quotas for %i seated AI players while keeping the whisper limits', (aiCount, expected) => {
  expect(resolveRoomPlayerTiming(playerTiming, undefined, aiCount)).toMatchObject({
    publicGapMs: [2500, 4500], directConversationsPerDay: 5, directRequestsPerConversation: 2, ...expected,
  });
});

it('uses the base whisper quotas unless the host explicitly overrides them', () => {
  const quotas = { directConversationsPerDay: 2, directRequestsPerConversation: 4 };
  const base = startupPlayerTiming(quotas);
  expect(resolveRoomPlayerTiming(base, { preset: 'relaxed' }, 10)).toMatchObject(quotas);
  expect(resolveRoomPlayerTiming(base, { preset: 'brisk' }, 10, { directConversationsPerDay: 0 })).toMatchObject({
    ...quotas, directConversationsPerDay: 0,
  });
});

it('preserves at least 20 ambient turns for a small relaxed room', () => {
  expect(resolveRoomPlayerTiming(playerTiming, { preset: 'relaxed' }, 1).ambientTurnsPerDay).toBe(20);
});

it('converts custom second ranges to integer milliseconds within the room limits', () => {
  const result = resolveRoomPlayerTiming(playerTiming, {
    preset: 'brisk', publicGap: { minSeconds: 0.1, maxSeconds: 100 }, ambientGap: { minSeconds: 0.1, maxSeconds: 100 },
  }, 6);
  expect(result.publicGapMs).toEqual([500, 30000]);
  expect(result.ambientGapMs).toEqual([1000, 60000]);
  expect(resolveRoomPlayerTiming(playerTiming, {
    preset: 'relaxed', publicGap: { minSeconds: 1.2346, maxSeconds: 4.5674 },
  }, 6).publicGapMs).toEqual([1235, 4567]);
});

it('rejects reversed and non-finite custom times before clamping', () => {
  for (const publicGap of [{ minSeconds: 50, maxSeconds: 40 }, { minSeconds: 1, maxSeconds: Infinity }]) {
    expect(() => resolveRoomPlayerTiming(playerTiming, { preset: 'balanced', publicGap }, 1)).toThrow(/publicGapMs/);
  }
});

it('prioritizes host overrides after presets, dynamic budgets and custom gaps', () => {
  const base = parsePlayerTiming({ ...playerTiming, humanPauseMs: 3000, publicGapMs: [10, 20], ambientTurnsPerDay: 1 });
  const result = resolveRoomPlayerTiming(base, {
    preset: 'brisk', publicGap: { minSeconds: 4, maxSeconds: 7 },
  }, 10, {
    publicGapMs: [0, 0], optionalRequestsPerDay: 2, speechDelaysMs: { opening: [0, 0] },
  });
  expect(result).toMatchObject({
    humanPauseMs: 3000, publicGapMs: [0, 0], ambientTurnsPerDay: 60, optionalRequestsPerDay: 2,
    speechDelaysMs: { opening: [0, 0], proactive: [1000, 2200], reply: [700, 1500] },
  });
  const invalid = { maxConcurrentRequests: 2, optionalConcurrentRequests: 3 };
  expect(() => resolveRoomPlayerTiming(base, { preset: 'brisk' }, 10, invalid)).toThrow(/optionalConcurrentRequests/);
  expect(() => startupPlayerTiming(invalid)).toThrow(/optionalConcurrentRequests/);
});

it.each([1, 2])('fits inherited and room-derived optional capacity inside a total-only cap of %i', cap => {
  const overrides = { maxConcurrentRequests: cap };
  const base = startupPlayerTiming(overrides);
  expect(base).toMatchObject({ maxConcurrentRequests: cap, optionalConcurrentRequests: cap });
  for (const count of [7, 10]) {
    expect(resolveRoomPlayerTiming(base, undefined, count, overrides)).toMatchObject({
      maxConcurrentRequests: cap, optionalConcurrentRequests: cap,
    });
  }
});

it('copies and freezes nested room timings without changing other rooms or the base', () => {
  const publicGapMs: [number, number] = [200, 500];
  const reply: [number, number] = [40, 80];
  const overrides = { publicGapMs, speechDelaysMs: { reply } };
  const first = resolveRoomPlayerTiming(playerTiming, { preset: 'relaxed' }, 6, overrides);
  const second = resolveRoomPlayerTiming(playerTiming, { preset: 'relaxed' }, 6);
  publicGapMs[0] = 100;
  reply[0] = 10;
  expect(first.publicGapMs).toEqual([200, 500]);
  expect(first.speechDelaysMs.reply).toEqual([40, 80]);
  expect(Object.isFrozen(first)).toBe(true);
  expect(Object.isFrozen(first.breatheGapMs)).toBe(true);
  expect(Object.isFrozen(first.speechDelaysMs)).toBe(true);
  expect(Object.isFrozen(first.speechDelaysMs.reply)).toBe(true);
  expect(second.publicGapMs).toEqual([3500, 6000]);
  expect(second.speechDelaysMs.reply).toEqual([1300, 2500]);
  expect(playerTiming.publicGapMs).toEqual([2500, 4500]);
  expect(playerTiming.speechDelaysMs.reply).toEqual([1000, 2000]);
});

it('binds registered player cards and the published full rules source into the effective bundle', async () => {
  const content = await loadRoomPlayerContent(createOfficialRegistry().all().map(role => role.id));
  expect(content.rulesSource.version).toBe(KNOWLEDGE_VERSION);
  const roleId = 'scarlet-woman';
  const [role] = playerPublicRoleCards([roleId]);
  const full = await readFull(content.rulesSource.version, roleId, 'ability');
  expect(role).toMatchObject({ id: roleId, name: '红唇女郎' });
  expect(full?.source).toMatchObject({ origin: 'wiki-original', revisionId: expect.any(Number) });
  expect(full?.paragraphRefs[0]).toMatch(/^Scarletwoman\.ability\./);
  expect(content.strategies.cards[roleId]).toBeTruthy();
  const stamped = roomPlayerBundle(content, playerTiming);
  expect(stamped).toMatchObject({ rulesDigest: content.rulesSource.digest, contentDigest: content.strategies.digest });
  const differentTiming = parsePlayerTiming({ ...playerTiming, humanPauseMs: playerTiming.humanPauseMs + 1 });
  expect(roomPlayerBundle(content, differentTiming).playerBundleSha256).not.toBe(stamped.playerBundleSha256);
  const differentDecisions = parsePlayerTiming({ ...playerTiming, nominationMaxAsksPerRound: 1 });
  expect(roomPlayerBundle(content, differentDecisions).playerBundleSha256).not.toBe(stamped.playerBundleSha256);
});

it.each([{ value: null }, { value: [] }])('rejects a malformed host trigger map at startup ($value)', ({ value }) => {
  expect(() => startupPlayerTiming({ speechDelaysMs: value } as unknown as PlayerTimingOverrides)).toThrow(/speechDelaysMs/);
});
