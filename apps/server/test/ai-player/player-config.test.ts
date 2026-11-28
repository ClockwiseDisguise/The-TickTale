import { expect, it } from 'vitest';
import { createOfficialRegistry } from '@ticktale/characters';
import { KNOWLEDGE_VERSION, readFull } from '@ticktale/content/knowledge/full';
import timing from '../../src/application/ai-player/config/timing.json' with { type: 'json' };
import { loadRoomPlayerContent, playerPublicRoleCards, roomPlayerBundle } from '../../src/application/ai-player/runtime/player-content.js';
import { parsePlayerTiming, playerTiming } from '../../src/application/ai-player/runtime/player-timing.js';
import { speechDelaysMs } from '../../src/application/ai-player/runtime/speech-timing.js';

it('validates and freezes current numeric time and quota settings', () => {
  expect(playerTiming).toEqual(timing);
  expect(playerTiming.publicGapMs).toEqual([2600, 4500]);
  expect(playerTiming.openingGapMs).toEqual([1800, 3000]);
  expect(playerTiming.ambientGapMs).toEqual([6500, 11000]);
  expect(playerTiming.ambientTurnsPerDay).toBe(18);
  expect(speechDelaysMs).toEqual({
    opening: [1500, 3200], proactive: [1800, 3800], reply: [900, 2000],
    prosecute: [1000, 2200], defense: [1000, 2200],
  });
  expect(playerTiming.bubbleGapMs).toEqual([1300, 2200]);
  expect(playerTiming.bubbleCharMs).toBe(45);
  expect(playerTiming.bubbleMaxDelayMs).toBe(4200);
  expect(playerTiming.optionalTurnDeadlineMs).toBe(60000);
  expect(playerTiming.optionalRequestsPerDay).toBe(50);
  expect(playerTiming.optionalTokensPerDay).toBe(1000000);
  expect(playerTiming.directConversationsPerDay).toBe(3);
  expect(playerTiming.directRequestsPerConversation).toBe(2);
  expect(Object.isFrozen(playerTiming)).toBe(true);
  expect(Object.isFrozen(playerTiming.publicGapMs)).toBe(true);
});

it('rejects content, strategy fields and invalid timing or quotas with file-specific errors', () => {
  for (const [field, value] of [
    ['instructions', '发言提示'], ['shareEarly', .5], ['publicGapMs', [10, 1]], ['humanPauseMs', '2000'],
    ['openingGapMs', [3000, 1000]], ['publicCooldownMs', [16000, 26000]], ['bubbleGapMs', [2200, 1300]], ['bubbleCharMs', -1], ['bubbleMaxDelayMs', 1.5],
    ['optionalRequestsPerDay', 1.5], ['optionalConcurrentRequests', 7],
  ] as const) expect(() => parsePlayerTiming({ ...timing, [field]: value })).toThrow(new RegExp(`timing\\.json.*${field}`));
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
});
