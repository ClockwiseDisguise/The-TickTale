import { expect, it } from 'vitest';
import { createOfficialRegistry } from '@ticktale/characters';
import { KNOWLEDGE_VERSION, readFull } from '@ticktale/content/knowledge/full';
import timing from '../../src/application/ai-player/config/timing.json' with { type: 'json' };
import { loadRoomPlayerContent, playerPublicRoleCards, roomPlayerBundle } from '../../src/application/ai-player/runtime/player-content.js';
import { parsePlayerTiming, playerTiming } from '../../src/application/ai-player/runtime/player-timing.js';

it('validates and freezes current numeric time and quota settings', () => {
  expect(playerTiming).toEqual(timing);
  expect(playerTiming.publicGapMs).toEqual([1200, 2500]);
  expect(playerTiming.optionalRequestsPerDay).toBe(30);
  expect(playerTiming.directRequestsPerConversation).toBe(2);
  expect(Object.isFrozen(playerTiming)).toBe(true);
  expect(Object.isFrozen(playerTiming.publicGapMs)).toBe(true);
});

it('rejects content, strategy fields and invalid timing or quotas with file-specific errors', () => {
  for (const [field, value] of [
    ['instructions', '发言提示'], ['shareEarly', .5], ['publicGapMs', [10, 1]], ['humanPauseMs', '2000'],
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
